"""Stage complete Socrata snapshots and publish only verified imports."""

import re
import unicodedata
from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from math import isfinite
from uuid import uuid4

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .city_data import CityDataError, fetch_json, rows
from .models import MunicipalImportRun, MunicipalSnapshot
from .municipal_sources import DATASETS

PAGE_SIZE = 1000
RETRY_DELAY = timedelta(hours=1)
GEOMETRY_TYPES = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"}
ADDRESS_FIELDS = ("address", "site_address", "property_address", "parcel_address", "full_address", "location_address", "job_address", "permit_address", "street_address", "address_full")
DATE_FIELDS = ("issue_date", "issued_date", "permit_issue_date", "permit_date", "issueddate", "date_issued", "permit_issued_date", "date_created", "request_date", "created_date", "received_date", "reported_date", "request_created_date")
STREET_SUFFIXES = {"AVE": "AVENUE", "ST": "STREET", "RD": "ROAD", "DR": "DRIVE", "BLVD": "BOULEVARD",
                   "CRES": "CRESCENT", "CRT": "COURT", "PL": "PLACE", "TR": "TRAIL", "CL": "CLOSE"}
DIRECTIONS = {"NW", "NE", "SW", "SE"}
VALUE_FIELDS = ("construction_value", "estimated_construction_value", "project_value", "assessed_value", "total_assessed_value")


def address_key(address):
    value = unicodedata.normalize("NFKC", str(address)).upper()
    terms = re.sub(r"[^\w]+", " ", value, flags=re.UNICODE).split()
    if terms and terms[-1] == "EDMONTON":
        terms.pop()
    if len(terms) >= 3 and any(character.isdigit() for character in terms[0]):
        index = -2 if terms[-1] in DIRECTIONS else -1
        terms[index] = STREET_SUFFIXES.get(terms[index], terms[index])
    return " ".join(terms)


def first(row, names):
    return next((row[name] for name in names if row.get(name) not in (None, "")), "")


def text(value, size):
    return str(value).strip()[:size] if isinstance(value, (str, int, float)) else ""


def point(latitude, longitude):
    try:
        lat, lng = float(latitude), float(longitude)
    except (TypeError, ValueError, OverflowError):
        return None
    if 52 <= lat <= 55 and -116 <= lng <= -111:
        return {"type": "Point", "coordinates": [lng, lat]}
    return None


def coordinates(value):
    if not isinstance(value, (tuple, list)):
        return
    if len(value) >= 2 and all(isinstance(v, (int, float)) for v in value[:2]):
        lng, lat = value[:2]
        if isfinite(lat) and isfinite(lng) and -180 <= lng <= 180 and -90 <= lat <= 90:
            yield lat, lng
        return
    for item in value:
        yield from coordinates(item)


def geometry_for(row, columns):
    for field in columns:
        value = row.get(field)
        if isinstance(value, dict):
            if value.get("type") in GEOMETRY_TYPES and isinstance(value.get("coordinates"), list):
                return {"type": value["type"], "coordinates": value["coordinates"]}
            fallback = point(value.get("latitude"), value.get("longitude"))
            if fallback:
                return fallback
    return point(first(row, ("latitude", "lat", "location_latitude")), first(row, ("longitude", "lon", "lng", "location_longitude")))


def record_for(table, generation, raw, geometry_columns, named_columns):
    row = {**{name: raw[field] for name, field in named_columns.items() if field in raw}, **raw}
    source_id = row.get(":id")
    if not isinstance(source_id, str) or not source_id or len(source_id) > 150:
        raise CityDataError("missing or invalid Socrata system row ID")
    geometry = geometry_for(row, geometry_columns)
    points = list(coordinates(geometry["coordinates"])) if geometry else []
    if points:
        latitudes, longitudes = zip(*points)
        south, north, west, east = min(latitudes), max(latitudes), min(longitudes), max(longitudes)
    else:
        geometry = south = west = north = east = None

    address = text(first(row, ADDRESS_FIELDS), 450)
    if not address:
        number = text(first(row, ("house_number", "street_number", "address_number")), 45)
        street = text(first(row, ("street_name", "street", "address_street")), 350)
        address = f"{number} {street}".strip() if number and street else ""
    normalized_address = address_key(address)
    neighbourhood = text(first(row, ("neighbourhood", "neighbourhood_name", "neighborhood_name", "neighborhood", "descriptive_name")), 200)
    label = text(first(row, ("descriptive_name", "common_name", "project_name", "permit_number", "permit_id", "job_number", "zoning_description", "zone_description", "building_name", "name", "description", "work_description")), 250)
    category = text(first(row, ("zone", "zone_code", "zoning", "zoning_code", "overlay", "overlay_name", "request_type", "service_name", "service_type", "category", "job_category", "permit_type", "mill_class_1")), 150)
    status = text(first(row, ("status", "permit_status", "project_status", "request_status", "development_status")), 100)
    try:
        record_date = date.fromisoformat(str(first(row, DATE_FIELDS))[:10])
    except ValueError:
        record_date = None
    try:
        amount = Decimal(str(first(row, VALUE_FIELDS)).replace(",", ""))
        amount = amount.quantize(Decimal("0.01")) if amount.is_finite() and abs(amount) < Decimal("1e16") else None
    except InvalidOperation:
        amount = None
    return table(
        generation=generation, source_id=source_id, raw=raw, geometry=geometry,
        south=south, west=west, north=north, east=east, address=address,
        address_key=normalized_address[:450], neighbourhood=neighbourhood, label=label,
        status=status, category=category, record_date=record_date, amount=amount,
    )


def metadata_for(identifier):
    metadata = fetch_json(f"/api/views/{identifier}.json")
    if not isinstance(metadata, dict) or not isinstance(metadata.get("columns"), list):
        raise CityDataError("unexpected City dataset schema")
    return metadata


def next_refresh(now, cadence):
    if cadence == "monthly":
        year, month = (now.year + 1, 1) if now.month == 12 else (now.year, now.month + 1)
        return now.replace(year=year, month=month, day=min(now.day, monthrange(year, month)[1]))
    return now + timedelta(days=1 if cadence == "daily" else 7)


def import_dataset(key, force=False):
    dataset = DATASETS[key]
    now = timezone.now()
    state, _ = MunicipalSnapshot.objects.get_or_create(dataset=key)
    claim = MunicipalSnapshot.objects.filter(dataset=key).filter(
        Q(import_token__isnull=True) | Q(import_started_at__lt=now - timedelta(hours=4))
    )
    if not force:
        claim = claim.filter(Q(refresh_at__isnull=True) | Q(refresh_at__lte=now))
    generation = uuid4()
    if not claim.update(import_token=generation, import_started_at=now):
        return None
    state.refresh_from_db()
    lease = MunicipalSnapshot.objects.filter(dataset=key, import_token=generation)
    MunicipalImportRun.objects.filter(dataset=key, status="Running", kind="Import").update(
        status="Failed", finished_at=now, message="The previous importer stopped responding.",
    )
    run = MunicipalImportRun.objects.create(dataset=key)
    copied = mappable = 0
    try:
        published = [item for item in (state.generation, state.previous_generation) if item is not None]
        dataset.table.objects.exclude(generation__in=published).delete()
        metadata = metadata_for(dataset.identifier)
        columns = [
            col["fieldName"] for col in metadata["columns"]
            if isinstance(col, dict) and isinstance(col.get("fieldName"), str)
            and col.get("dataTypeName") in {"location", "point", "multipoint", "line", "linestring", "multiline", "multilinestring", "polygon", "multipolygon"}
        ]
        columns += [field for field in ("geometry", "the_geom", "point_location", "location") if field not in columns]
        named_columns = {
            re.sub(r"[^a-z0-9]+", "_", str(col.get("name") or "").lower()).strip("_"): col["fieldName"]
            for col in metadata["columns"] if isinstance(col, dict) and isinstance(col.get("fieldName"), str)
        }
        totals = rows(dataset.identifier, **{"$select": "count(*) as total"})
        expected = int(totals[0]["total"]) if len(totals) == 1 and "total" in totals[0] else -1
        if expected < 0:
            raise CityDataError("missing upstream row count")
        page_size = PAGE_SIZE
        while copied < expected:
            try:
                source_rows = rows(dataset.identifier, **{
                    "$select": "*,:id", "$order": ":id", "$limit": page_size, "$offset": copied,
                })
            except CityDataError as error:
                if "exceeds limit" not in str(error) or page_size <= 1:
                    raise
                page_size //= 2
                continue
            if not source_rows or copied + len(source_rows) > expected:
                raise CityDataError("upstream record count changed during import")
            batch = [record_for(dataset.table, generation, item, columns, named_columns) for item in source_rows]
            dataset.table.objects.bulk_create(batch, batch_size=250)
            copied += len(batch)
            mappable += sum(record.geometry is not None for record in batch)
            if not lease.update(import_started_at=timezone.now()):
                raise CityDataError("import lease expired")
        latest = metadata_for(dataset.identifier)
        if metadata.get("rowsUpdatedAt") != latest.get("rowsUpdatedAt"):
            raise CityDataError("upstream data changed during import")
        finished = timezone.now()
        with transaction.atomic():
            if not lease.update(
                generation=generation, previous_generation=state.generation,
                rows=copied, geo_rows=mappable, imported_at=finished,
                refresh_at=next_refresh(finished, dataset.schedule), metadata=latest,
                import_token=None, import_started_at=None,
            ):
                raise CityDataError("import lease expired")
            MunicipalImportRun.objects.filter(pk=run.pk).update(
                status="Succeeded", finished_at=finished, rows=copied, geo_rows=mappable,
                message="Snapshot published.",
            )
    except Exception as error:
        dataset.table.objects.filter(generation=generation).delete()
        lease.update(import_token=None, import_started_at=None, refresh_at=timezone.now() + RETRY_DELAY)
        MunicipalImportRun.objects.filter(pk=run.pk).update(
            status="Failed", finished_at=timezone.now(), rows=copied, geo_rows=mappable,
            message=str(error)[:1000] if isinstance(error, CityDataError) else type(error).__name__,
        )
        raise

    if state.previous_generation:
        dataset.table.objects.filter(generation=state.previous_generation).delete()
    return copied, mappable
