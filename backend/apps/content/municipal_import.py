"""Stage complete Socrata snapshots and publish only verified imports."""

import re
import unicodedata
from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from http.client import HTTPException
from math import isfinite
from ssl import SSLError
from time import sleep
from uuid import uuid4

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .city_data import CityDataError, fetch_json, rows as city_rows
from .models import MunicipalImportRun, MunicipalSnapshot
from .municipal_sources import DATASETS
from .municipal_source_fields import source_fields, source_values

PAGE_SIZE = 1000
BULK_TIMEOUT = 30
BULK_MAX_BODY = 32 * 1024 * 1024
TRANSIENT_HTTP = {"HTTP 408", "HTTP 429", "HTTP 500", "HTTP 502", "HTTP 503", "HTTP 504"}
RETRY_DELAY = timedelta(hours=1)
GEOMETRY_TYPES = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"}
ADDRESS_FIELDS = ("address", "site_address", "property_address", "parcel_address", "building_address", "full_address", "location_address", "job_address", "permit_address", "street_address", "address_full")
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
    label = text(first(row, ("descriptive_name", "common_name", "project_name", "permit_number", "permit_id", "job_number", "zoning_description", "zone_description", "building_name", "name_of_historic_resource", "name", "description", "work_description")), 250)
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
        generation=generation, source_id=source_id, geometry=geometry,
        south=south, west=west, north=north, east=east, address=address,
        address_key=normalized_address[:450], neighbourhood=neighbourhood, label=label,
        status=status, category=category, record_date=record_date, amount=amount,
    )


class MunicipalFetchError(CityDataError):
    pass


def bulk_json(path):
    return fetch_json(path, timeout=BULK_TIMEOUT, max_body=BULK_MAX_BODY)


def rows(identifier, **query):
    return city_rows(identifier, fetch=bulk_json, **query)


def metadata_for(identifier):
    metadata = bulk_json(f"/api/views/{identifier}.json")
    if not isinstance(metadata, dict) or not isinstance(metadata.get("columns"), list):
        raise CityDataError("unexpected City dataset schema")
    return metadata


def retryable(error):
    if isinstance(error, CityDataError):
        return str(error) in TRANSIENT_HTTP
    return isinstance(error, (OSError, HTTPException)) and not isinstance(error, SSLError)


def bulk_call(operation, stage, *, shrink_page=False):
    for attempt in range(3):
        try:
            return operation()
        except (CityDataError, OSError, HTTPException) as error:
            if shrink_page and (isinstance(error, TimeoutError) or str(error) == "response exceeds limit"):
                raise
            if not retryable(error) or attempt == 2:
                reason = str(error) if isinstance(error, CityDataError) else type(error).__name__
                raise MunicipalFetchError(f"{stage}: {reason}") from error
            sleep(2 ** attempt)


def fetch_page(identifier, offset, page_size):
    def request():
        return rows(identifier, **{
            "$select": "*,:id", "$order": ":id", "$limit": page_size, "$offset": offset,
        })

    while True:
        try:
            return bulk_call(
                request, f"City rows at offset {offset:,}", shrink_page=page_size > 1,
            ), page_size
        except TimeoutError:
            pass
        except CityDataError as error:
            if str(error) != "response exceeds limit":
                raise
        page_size //= 2


def next_refresh(now, cadence):
    if cadence == "monthly":
        year, month = (now.year + 1, 1) if now.month == 12 else (now.year, now.month + 1)
        return now.replace(year=year, month=month, day=min(now.day, monthrange(year, month)[1]))
    return now + timedelta(days=1 if cadence == "daily" else 7)


def claimable_imports(key, now):
    return MunicipalSnapshot.objects.filter(dataset=key).filter(
        Q(import_token__isnull=True) | Q(import_started_at__lt=now - timedelta(hours=4))
    )


def delete_records(dataset, records):
    dataset.source_table.objects.filter(atlas_record_id__in=records.values("pk")).delete()
    records.delete()


def import_dataset(key, force=False, progress=None):
    dataset = DATASETS[key]
    fields = source_fields(dataset.source_table)
    now = timezone.now()
    state, _ = MunicipalSnapshot.objects.get_or_create(dataset=key)
    claim = claimable_imports(key, now)
    if not force:
        claim = claim.filter(Q(refresh_at__isnull=True) | Q(refresh_at__lte=now))
    token = uuid4()
    if not claim.update(import_token=token, import_started_at=now):
        return None
    state.refresh_from_db()
    lease = MunicipalSnapshot.objects.filter(dataset=key, import_token=token)
    MunicipalImportRun.objects.filter(dataset=key, status="Running", kind="Import").update(
        status="Failed", finished_at=now, message="The previous importer stopped responding.",
    )
    run = MunicipalImportRun.objects.create(dataset=key)
    checkpoint = state.checkpoint
    copied, mappable = checkpoint.get("rows", 0), checkpoint.get("geo_rows", 0)
    try:
        metadata = bulk_call(lambda: metadata_for(dataset.identifier), "City metadata")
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
        totals = bulk_call(lambda: rows(dataset.identifier, **{"$select": "count(*) as total"}), "City row count")
        expected = int(totals[0]["total"]) if len(totals) == 1 and "total" in totals[0] else -1
        if expected < 0:
            raise CityDataError("missing upstream row count")
        revision = metadata.get("rowsUpdatedAt")
        if not (checkpoint and revision is not None and checkpoint.get("revision") == revision
                and checkpoint.get("total") == expected):
            checkpoint = {
                "generation": str(uuid4()), "revision": revision, "total": expected,
                "rows": 0, "geo_rows": 0, "page_size": PAGE_SIZE,
            }
            copied = mappable = 0
            with transaction.atomic():
                if not lease.update(checkpoint=checkpoint, import_started_at=timezone.now()):
                    raise CityDataError("import lease expired")
                published = [item for item in (state.generation, state.previous_generation) if item is not None]
                delete_records(dataset, dataset.table.objects.exclude(generation__in=published))
        generation = checkpoint["generation"]
        page_size = checkpoint["page_size"]
        if progress:
            progress(key, copied, expected)
        while copied < expected:
            source_rows, page_size = fetch_page(dataset.identifier, copied, page_size)
            if not source_rows or copied + len(source_rows) > expected:
                raise CityDataError("upstream record count changed during import")
            batch = [record_for(dataset.table, generation, item, columns, named_columns) for item in source_rows]
            updated = {
                **checkpoint, "rows": copied + len(batch), "page_size": page_size,
                "geo_rows": mappable + sum(record.geometry is not None for record in batch),
            }
            with transaction.atomic():
                if not lease.update(checkpoint=updated, import_started_at=timezone.now()):
                    raise CityDataError("import lease expired")
                dataset.table.objects.bulk_create(batch, batch_size=250)
                dataset.source_table.objects.bulk_create([
                    dataset.source_table(atlas_record_id=record.pk, **source_values(raw, fields))
                    for record, raw in zip(batch, source_rows, strict=True)
                ], batch_size=250)
            if progress and (updated["rows"] // 5000 > copied // 5000 or updated["rows"] == expected):
                progress(key, updated["rows"], expected)
            checkpoint = updated
            copied, mappable = checkpoint["rows"], checkpoint["geo_rows"]
        latest = bulk_call(lambda: metadata_for(dataset.identifier), "City metadata verification")
        if revision != latest.get("rowsUpdatedAt"):
            raise CityDataError("upstream data changed during import")
        finished = timezone.now()
        with transaction.atomic():
            if not lease.update(
                generation=generation, previous_generation=state.generation, checkpoint={},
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
        preserve = isinstance(error, MunicipalFetchError)
        with transaction.atomic():
            changes = {"import_token": None, "import_started_at": None, "refresh_at": timezone.now() + RETRY_DELAY}
            if not preserve:
                changes["checkpoint"] = {}
            owned = lease.update(**changes)
            if owned and not preserve:
                published = [item for item in (state.generation, state.previous_generation) if item is not None]
                delete_records(dataset, dataset.table.objects.exclude(generation__in=published))
            reason = str(error)[:750] if isinstance(error, CityDataError) else type(error).__name__
            MunicipalImportRun.objects.filter(pk=run.pk).update(
                status="Failed", finished_at=timezone.now(), rows=copied, geo_rows=mappable,
                message=f"{reason}. {copied:,} rows staged." if preserve else reason,
            )
        raise

    if state.previous_generation:
        with transaction.atomic():
            delete_records(dataset, dataset.table.objects.filter(generation=state.previous_generation))
    return copied, mappable
