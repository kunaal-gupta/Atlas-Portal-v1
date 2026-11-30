"""Bounded, read-only Socrata queries against Edmonton's public data portal."""

import json
import logging
import re
from datetime import date, timedelta
from hashlib import sha256
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode

from django.conf import settings
from django.core.cache import cache
from rest_framework.response import Response
from rest_framework.views import APIView

from .permissions import HasPortalAccess

logger = logging.getLogger(__name__)
DATASET_ID = re.compile(r"[a-z0-9]{4}-[a-z0-9]{4}")
ADDRESS = re.compile(r"([0-9]{1,8}[A-Z]?)\s+([A-Z0-9][A-Z0-9 '\-]{1,79})")
MAX_BODY = 2 * 1024 * 1024
MAP_LIMIT = 1500
MAP_BOUNDS = (53.25, -113.85, 53.77, -113.15)  # south, west, north, east

SOURCES = {
    "assessment": ("EDMONTON_ASSESSMENT_DATASET", "Property assessment", 7 * 86400),
    "property": ("EDMONTON_PROPERTY_DATASET", "Property information", 7 * 86400),
    "building": ("EDMONTON_BUILDING_DATASET", "Building permits", 86400),
    "development": ("EDMONTON_DEVELOPMENT_DATASET", "Development permits", 86400),
}
FIELDS = {
    "point": ("point_location", "location", "geocoded_column", "geo_point"),
    "neighbourhood": ("neighbourhood", "neighbourhood_name"),
    "value": ("assessed_value", "total_assessed_value"),
    "year": ("assessment_year", "tax_year"),
    "assessment_class": ("mill_class_1", "assessment_class_1", "assessment_class"),
    "ward": ("ward", "civic_ward"),
    "garage": ("garage",),
    "number": ("house_number", "street_number"),
    "street": ("street_name", "street"),
    "address": ("address", "site_address", "property_address"),
    "suite": ("suite", "unit_number"),
    "lot_area": ("lot_area", "lot_size"),
    "building_type": ("building_type", "job_category"),
    "built_year": ("year_built", "building_year_built"),
    "issued": ("issue_date", "issued_date", "permit_issue_date", "permit_date", "issueddate"),
    "permit_number": ("permit_number", "permit_id", "permit_num", "job_number"),
    "description": ("work_description", "description", "job_description"),
    "construction_value": ("construction_value", "project_value"),
}
DATE_TYPES = {"calendar_date", "fixed_timestamp", "floating_timestamp", "date"}
NUMBER_TYPES = {"number", "money", "double"}


class CityDataError(Exception):
    pass


def fetch_json(path, *, timeout=5, max_body=MAX_BODY):
    connection = HTTPSConnection("data.edmonton.ca", timeout=timeout)
    try:
        headers = {"Accept": "application/json"}
        if settings.EDMONTON_OPEN_DATA_TOKEN:
            headers["X-App-Token"] = settings.EDMONTON_OPEN_DATA_TOKEN
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            raise CityDataError(f"HTTP {response.status}")
        body = response.read(max_body + 1)
        if len(body) > max_body:
            raise CityDataError("response exceeds limit")
        return json.loads(body)
    finally:
        connection.close()


def rows(dataset, *, fetch=None, **query):
    body = (fetch or fetch_json)(f"/resource/{dataset}.json?{urlencode(query)}")
    if not isinstance(body, list) or any(not isinstance(row, dict) for row in body):
        raise CityDataError("unexpected rows")
    return body


def schema(dataset):
    key = f"atlas:edmonton:schema:v4:{dataset}"
    cached = cache.get(key)
    if cached is not None:
        return cached
    metadata = fetch_json(f"/api/views/{dataset}.json")
    if not isinstance(metadata, dict) or not isinstance(metadata.get("columns"), list):
        raise CityDataError("unexpected dataset metadata")
    columns = {
        column.get("fieldName"): column.get("dataTypeName")
        for column in metadata["columns"] if isinstance(column, dict)
    }
    mapping = {
        name: next((candidate for candidate in aliases if candidate in columns), None)
        for name, aliases in FIELDS.items()
    }
    mapping["issued"] = next((field for field in FIELDS["issued"] if columns.get(field) in DATE_TYPES), None)
    for name in ("value", "construction_value"):
        mapping[name] = next((field for field in FIELDS[name] if columns.get(field) in NUMBER_TYPES), None)
    mapping["point"] = next(
        (field for field in (*FIELDS["point"], *columns) if columns.get(field) in {"point", "location"}
         and isinstance(field, str) and field.isascii() and field.isidentifier()), None
    )
    mapping["numeric_year"] = columns.get(mapping["year"]) in NUMBER_TYPES
    mapping["numeric_address"] = columns.get(mapping["number"]) in NUMBER_TYPES
    mapping.update(assessment_coverage(metadata))
    cache.set(key, mapping, 86400)
    return mapping


def require(mapping, *names):
    if not all(mapping[name] for name in names):
        raise CityDataError("required dataset columns unavailable")


def quoted(value):
    return "'" + value.replace("'", "''") + "'"


def assessment_coverage(metadata):
    custom_fields = (metadata.get("metadata") or {}).get("custom_fields") or {}
    coverage = next((
        str(value) for section in custom_fields.values() if isinstance(section, dict)
        for label, value in section.items() if label.casefold() == "period of coverage"
    ), "")
    dates = re.search(r"\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b", coverage, re.IGNORECASE)
    if not dates:
        dates = re.search(r"\beffective from (\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b",
                          str(metadata.get("description") or ""), re.IGNORECASE)
    return {
        "coverage_year": dates[1][:4] if dates and dates[1][:4] == dates[2][:4] else None,
        "coverage": list(dates.groups()) if dates else None,
    }


def assessment_scope(dataset, fields, filters=None):
    require(fields, "value", "assessment_class")
    value, category = (fields[name] for name in ("value", "assessment_class"))
    filters = filters or {}
    where = f"{value} IS NOT NULL"
    assessment_class = filters.get("class", "residential")
    if assessment_class == "residential":
        where += f" AND upper({category}) = 'RESIDENTIAL'"
    elif assessment_class == "non-residential":
        where += f" AND upper({category}) IN ('NON-RESIDENTIAL', 'NON RESIDENTIAL')"
    for name in ("neighbourhood", "ward"):
        if name in filters:
            require(fields, name)
            where += f" AND upper({fields[name]}) = {quoted(filters[name])}"
    for name, operator in (("min_value", ">="), ("max_value", "<=")):
        if name in filters:
            where += f" AND {value} {operator} {filters[name]}"
    year = fields["coverage_year"]
    if fields["year"]:
        year_column = fields["year"]
        latest = rows(dataset, **{"$select": f"max({year_column}) as assessment_year"})
        year = str(latest[0].get("assessment_year", "")) if latest else ""
        if not re.fullmatch(r"[0-9]{4}", year):
            raise CityDataError("assessment year unavailable")
        year_value = year if fields["numeric_year"] else quoted(year)
        where += f" AND {year_column} = {year_value}"
    return where, year


def assessment_summary(dataset, fields):
    require(fields, "neighbourhood")
    where, year = assessment_scope(dataset, fields)
    neighbourhood, value = fields["neighbourhood"], fields["value"]
    totals = rows(dataset, **{
        "$select": f"count(*) as records, avg({value}) as average_assessment", "$where": where,
    })
    areas = []
    page_size = 1000
    while True:
        page = rows(dataset, **{
            "$select": f"{neighbourhood} as neighbourhood, count(*) as records, avg({value}) as average_assessment",
            "$where": f"{where} AND {neighbourhood} IS NOT NULL AND {neighbourhood} <> ''",
            "$group": neighbourhood, "$order": f"records DESC, {neighbourhood} ASC",
            "$limit": page_size, "$offset": len(areas),
        })
        areas.extend(page)
        if len(page) < page_size:
            break
    return {"year": year, "totals": totals[0] if totals else {}, "neighbourhoods": areas}


def parse_map_bounds(raw):
    if raw is None:
        return MAP_BOUNDS
    if len(raw) > 100:
        raise ValueError("Invalid map bounds")
    south, west, north, east = (round(float(value), 3) for value in raw.split(","))
    min_lat, min_lng, max_lat, max_lng = MAP_BOUNDS
    if not (min_lat <= south < north <= max_lat and min_lng <= west < east <= max_lng):
        raise ValueError("Invalid map bounds")
    return south, west, north, east


def map_filters(params):
    category = params.get("class", "residential")
    if category not in ("residential", "non-residential", "all"):
        raise ValueError("Invalid assessment class")
    filters = {"class": category}
    for name in ("neighbourhood", "ward"):
        value = params.get(name, "").strip().upper()
        if len(value) > 80 or (value and not value.isprintable()):
            raise ValueError("Invalid neighbourhood or ward")
        if value:
            filters[name] = value
    for name in ("min_value", "max_value"):
        value = params.get(name, "")
        if value:
            if not re.fullmatch(r"[0-9]{1,12}", value):
                raise ValueError("Invalid assessed value")
            filters[name] = int(value)
    if filters.get("min_value", 0) > filters.get("max_value", 999999999999):
        raise ValueError("Invalid assessed value range")
    return filters


def assessment_map(dataset, fields, bounds, filters):
    require(fields, "point")
    where, year = assessment_scope(dataset, fields, filters)
    south, west, north, east = bounds
    where += f" AND within_box({fields['point']}, {north}, {west}, {south}, {east})"
    records = rows(dataset, **{
        "$select": select_fields(fields, ("point", "value", "neighbourhood", "ward", "number", "street", "suite", "assessment_class", "garage")),
        "$where": where,
        "$limit": MAP_LIMIT + 1,
    })
    points = []
    for record in records[:MAP_LIMIT]:
        point = record.get("point")
        if not isinstance(point, dict):
            continue
        coordinates = point.get("coordinates")
        try:
            if isinstance(coordinates, list) and len(coordinates) == 2:
                lng, lat = map(float, coordinates)
            else:
                lat, lng = float(point.get("latitude")), float(point.get("longitude"))
        except (ValueError, TypeError, OverflowError):
            continue
        if south <= lat <= north and west <= lng <= east:
            points.append({
                "lat": lat, "lng": lng,
                **{key: record.get(key) for key in ("value", "neighbourhood", "ward", "assessment_class", "garage", "suite")},
                "address": " ".join(str(record[key]) for key in ("number", "street") if record.get(key)),
            })
    return {"points": points, "limit": MAP_LIMIT, "limited": len(records) > MAP_LIMIT, "year": year,
            "coverage": fields["coverage"] if fields["coverage_year"] == year else None}


def permit_summary(dataset, fields, year):
    require(fields, "issued")
    issued = fields["issued"]
    end = int(year) + 1
    where = f"{issued} >= '{year}-01-01T00:00:00' AND {issued} < '{end}-01-01T00:00:00'"
    month = f"date_extract_m({issued})"
    select = f"{month} as month, count(*) as permits"
    if fields["construction_value"]:
        select += f", sum({fields['construction_value']}) as declared_value"
    return {"year": year, "months": rows(dataset, **{
        "$select": select, "$where": where, "$group": month, "$order": "month ASC", "$limit": 12,
    })}


def select_fields(fields, names):
    return ", ".join(f"{fields[name]} as {name}" for name in names if fields[name])


def permit_alerts(dataset, fields):
    require(fields, "issued")
    issued = fields["issued"]
    public_fields = ("issued", "permit_number", "neighbourhood", "description", "building_type")
    cutoff = (date.today() - timedelta(days=30)).isoformat()
    return {"records": rows(dataset, **{
        "$select": select_fields(fields, public_fields),
        "$where": f"{issued} >= '{cutoff}T00:00:00'",
        "$order": f"{issued} DESC", "$limit": 8,
    })}


def property_lookup(dataset, fields, address):
    number, street = ADDRESS.fullmatch(address).groups()
    if fields["number"] and fields["street"]:
        if fields["numeric_address"] and not number.isdigit():
            return {"records": []}
        number_value = str(int(number)) if fields["numeric_address"] else quoted(number)
        where = f"{fields['number']} = {number_value} AND upper({fields['street']}) LIKE {quoted(street + '%')}"
    else:
        require(fields, "address")
        where = f"upper({fields['address']}) LIKE {quoted(address + '%')}"
    select = select_fields(fields, (
        "number", "street", "address", "suite", "neighbourhood", "value", "year",
        "assessment_class", "lot_area", "building_type", "built_year",
        "issued", "permit_number", "description",
    ))
    return {"records": rows(dataset, **{"$select": select, "$where": where, "$limit": 15})}


class EdmontonDataView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, source, operation):
        allowed_operations = {
            "assessment": ("summary", "lookup", "map"), "property": ("lookup",),
            "building": ("summary", "recent", "lookup"), "development": ("summary", "recent", "lookup"),
        }
        if operation not in allowed_operations.get(source, ()):
            return Response({"detail": "Unknown municipal data request."}, status=404)
        setting, label, lifetime = SOURCES[source]
        dataset = getattr(settings, setting)
        if not DATASET_ID.fullmatch(dataset):
            return Response({"detail": f"{label} is not configured."}, status=503)

        address = " ".join(request.query_params.get("address", "").upper().split())
        year = request.query_params.get("year", str(date.today().year))
        if operation == "lookup" and not ADDRESS.fullmatch(address):
            return Response({"detail": "Enter an Edmonton address starting with a street number."}, status=400)
        if operation == "summary" and source != "assessment" and (
            not re.fullmatch(r"[0-9]{4}", year) or not 2000 <= int(year) <= date.today().year
        ):
            return Response({"detail": "Select a valid permit year."}, status=400)

        bounds = None
        variant = address if operation == "lookup" else year if operation == "summary" and source != "assessment" else ""
        if operation == "map":
            try:
                bounds = parse_map_bounds(request.query_params.get("bounds"))
                filters = map_filters(request.query_params)
            except (ValueError, OverflowError):
                return Response({"detail": "Check the map area, assessment class, and assessed value filters."}, status=400)
            variant = str((bounds, filters))
        if source == "assessment":
            from .assessment_snapshot import assessment_snapshot
            published = assessment_snapshot(dataset, operation, address, bounds, filters if operation == "map" else {})
            if published is not None:
                return Response(published)
        version = "v3" if source == "assessment" and operation == "summary" else "v2"
        key = f"atlas:edmonton:data:{version}:{dataset}:{source}:{operation}:{sha256(variant.encode()).hexdigest()}"
        cached = cache.get(key)
        if cached is not None:
            return Response(cached)
        try:
            fields = schema(dataset)
            if operation == "lookup":
                result = property_lookup(dataset, fields, address)
            elif operation == "recent":
                result = permit_alerts(dataset, fields)
            elif operation == "map":
                result = assessment_map(dataset, fields, bounds, filters)
            elif source == "assessment":
                result = assessment_summary(dataset, fields)
            else:
                result = permit_summary(dataset, fields, year)
        except CityDataError as error:
            logger.warning("Edmonton %s %s unavailable: %s", source, operation, error)
        except (OSError, HTTPException, ValueError) as error:
            logger.warning("Edmonton %s %s unavailable: %s", source, operation, type(error).__name__)
        else:
            data = {**result, "source_url": f"https://data.edmonton.ca/d/{dataset}"}
            cache.set(key, data, min(lifetime, 900) if operation in ("lookup", "map") else lifetime)
            return Response(data)
        return Response({"detail": f"{label} could not be loaded from the City of Edmonton."}, status=503)
