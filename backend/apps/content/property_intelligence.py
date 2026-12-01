"""Portal endpoints backed by published Edmonton database snapshots."""

import json
from calendar import monthrange
from collections import Counter
from datetime import date, timedelta
from itertools import islice
from math import cos, isfinite, radians
from uuid import UUID

from django.core.cache import cache
from django.db.models import Avg, Count, F, Q, Sum, TextField, Value
from django.db.models.functions import Coalesce, NullIf, Power, TruncMonth
from django.urls import reverse
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView
from shapely import make_valid
from shapely.errors import ShapelyError
from shapely.geometry import shape
from shapely.prepared import prep

from .admin_access import is_atlas_admin
from .city_data import parse_map_bounds
from .models import MunicipalSnapshot
from .municipal_import import DIRECTIONS, STREET_SUFFIXES, address_key
from .municipal_sources import DATASETS
from .municipal_source_fields import EDMONTON
from .permissions import HasPortalAccess

MAP_LIMIT = 400
MAP_GEOMETRY_BYTES = 3 * 1024 * 1024
ADDRESS_SOURCES = ("parcels", "assessments", "properties")
DETAIL_SOURCES = ("assessments", "properties", "building", "development", "suites", "historic")
SPATIAL_SOURCES = ("boundaries", "zoning", "overlays", "renewal")


def snapshots():
    published = MunicipalSnapshot.objects.exclude(generation=None).only(
        "dataset", "generation", "imported_at", "rows", "geo_rows",
    )
    return {row.dataset: row for row in published}


def live_records(key, states):
    state = states.get(key)
    table = DATASETS[key].table
    return table.objects.filter(generation=state.generation) if state else table.objects.none()


def request_snapshot(states):
    if published := states.get("requests"):
        return published.generation, False, published.geo_rows
    checkpoint = (MunicipalSnapshot.objects.filter(dataset="requests")
                  .values_list("checkpoint", flat=True).first()) or {}
    if checkpoint.get("rows", 0):
        try:
            return UUID(checkpoint["generation"]), True, checkpoint.get("geo_rows", 0)
        except (KeyError, ValueError, TypeError, AttributeError):
            pass
    return None, False, 0


def city_url(key):
    return f"https://data.edmonton.ca/d/{DATASETS[key].identifier}"


def record_summary(row):
    return {field: getattr(row, field) for field in (
        "id", "label", "address", "neighbourhood", "category", "status", "record_date", "amount",
    )}


def feature(row):
    return {"type": "Feature", "geometry": row.geometry, "properties": record_summary(row)}


def area_records(records, bounds):
    south, west, north, east = bounds
    return records.filter(south__lte=north, north__gte=south, west__lte=east, east__gte=west)


def active_boundary(row):
    today = timezone.localdate(timezone=EDMONTON)
    start = getattr(getattr(row, "city_data", None), "effective_start_date", None)
    end = getattr(getattr(row, "city_data", None), "effective_end_date", None)
    return (end is None or end.astimezone(EDMONTON).date() >= today) and (
        start is None or start.astimezone(EDMONTON).date() <= today
    )


def contains(ring, lng, lat):
    inside = False
    last = ring[-1] if isinstance(ring, list) and ring else None
    for current in ring if isinstance(ring, list) else ():
        if all(isinstance(pair, list) and len(pair) >= 2 and all(
            isinstance(value, (int, float)) for value in pair[:2]
        ) for pair in (last, current)):
            ax, ay = last[:2]
            bx, by = current[:2]
            if (ay > lat) != (by > lat) and lng < (bx - ax) * (lat - ay) / (by - ay) + ax:
                inside = not inside
        last = current
    return inside


def covers(geometry, lng, lat):
    if not geometry:
        return False
    polygons = geometry["coordinates"]
    if geometry["type"] == "Polygon":
        polygons = [polygons]
    elif geometry["type"] != "MultiPolygon":
        return False
    return any(isinstance(polygon, list) and polygon and contains(polygon[0], lng, lat) and not any(
        contains(hole, lng, lat) for hole in polygon[1:]
    ) for polygon in polygons)


def request_categories(records):
    return records.annotate(service=Coalesce(NullIf("city_data__service_category", Value("")), "category", output_field=TextField()))


class PropertyIntelligenceView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        states = snapshots()
        return Response({
            "layers": [{
                "key": key, "label": item.label, "group": item.group, "colour": item.colour,
                "cadence": item.schedule, "source_url": city_url(key), "map_enabled": item.map_enabled,
                "imported_at": states[key].imported_at if key in states else None,
                "rows": states[key].rows if key in states else None,
                "geo_rows": states[key].geo_rows if key in states else None,
            } for key, item in DATASETS.items()],
            "monitor_url": reverse("admin:content_municipalsnapshot_changelist") if is_atlas_admin(request.user) else None,
        })


class PropertyLayerView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, key):
        if key not in DATASETS or not DATASETS[key].map_enabled:
            return Response({"detail": "Unknown map layer."}, status=404)
        try:
            bounds = parse_map_bounds(request.query_params.get("bounds"))
        except (ValueError, OverflowError):
            return Response({"detail": "Invalid Edmonton map bounds."}, status=400)
        states = snapshots()
        if key == "requests":
            generation, staged, geo_rows = request_snapshot(states)
            if not geo_rows:
                return Response({"detail": "No mappable City records are available for this layer."}, status=503)
            records = area_records(DATASETS[key].table.objects.filter(generation=generation), bounds)
            today = timezone.localdate(timezone=EDMONTON)
            since = today - timedelta(days=89)
            groups = list(request_categories(records.filter(record_date__range=(since, today)).exclude(neighbourhood=""))
                          .values("neighbourhood", "service")
                          .annotate(count=Count("id"), lat=Avg("south"), lng=Avg("west")).order_by("-count")[:101])
            return Response({
                "type": "FeatureCollection", "limited": len(groups) > 100, "staged": staged,
                "features": [{
                    "type": "Feature", "geometry": {"type": "Point", "coordinates": [round(row["lng"], 2), round(row["lat"], 2)]},
                    "properties": {"neighbourhood": row["neighbourhood"], "category": row["service"],
                                   "label": f"{row['count']} reports", "count": row["count"]},
                } for row in groups[:100]],
            })

        if key not in states or not states[key].geo_rows:
            return Response({"detail": "No mappable City snapshot is available for this layer."}, status=503)
        records = area_records(live_records(key, states), bounds)
        if key == "boundaries":
            records = records.select_related("city_data")

        if key in ("building", "development"):
            if neighbourhood := request.query_params.get("neighbourhood", "").strip()[:200]:
                records = records.filter(Q(neighbourhood__iexact=neighbourhood) | Q(neighbourhood=neighbourhood.upper()))
            try:
                start, end = (date.fromisoformat(request.query_params[name]) if request.query_params.get(name) else None
                              for name in ("start", "end"))
                if start and end and start > end:
                    raise ValueError
                if start:
                    records = records.filter(record_date__gte=start)
                if end:
                    records = records.filter(record_date__lte=end)
                if status := request.query_params.get("status", "").strip()[:100]:
                    records = records.filter(status__iexact=status)
                if radius := request.query_params.get("radius"):
                    metres = int(radius)
                    lat, lng = map(float, request.query_params["center"].split(","))
                    if metres not in (500, 1000, 5000) or not all(map(isfinite, (lat, lng))) or not (52 <= lat <= 55 and -116 <= lng <= -111):
                        raise ValueError
                    lat_scale = 111195
                    lng_scale = lat_scale * cos(radians(lat))
                    records = area_records(records, (lat - metres / lat_scale, lng - metres / lng_scale,
                                                     lat + metres / lat_scale, lng + metres / lng_scale))
                    records = records.alias(distance_squared=(
                        Power(((F("south") + F("north")) / 2.0 - lat) * lat_scale, 2)
                        + Power(((F("west") + F("east")) / 2.0 - lng) * lng_scale, 2)
                    )).filter(distance_squared__lte=metres**2)
            except (KeyError, ValueError, OverflowError):
                return Response({"detail": "Invalid permit filters."}, status=400)
            records = records.order_by("-record_date", "-pk")
        else:
            records = records.order_by("pk")
        if key == "boundaries":
            records = (row for row in records.iterator(chunk_size=100) if active_boundary(row))
            sample = list(islice(records, MAP_LIMIT + 1))
        else:
            sample = list(records[:MAP_LIMIT + 1])
        available_bytes = MAP_GEOMETRY_BYTES
        features = []
        limited = len(sample) > MAP_LIMIT
        for row in sample[:MAP_LIMIT]:
            available_bytes -= len(json.dumps(row.geometry, separators=(",", ":")))
            if available_bytes < 0:
                limited = True
                break
            features.append(feature(row))
        return Response({"type": "FeatureCollection", "limited": limited, "features": features})


class MunicipalAddressSuggestionsView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        query = request.query_params.get("q", "").strip()
        cursor = request.query_params.get("after", "")
        normalized = address_key(query)
        if len(query) > 90 or len(normalized) < 3 or len(cursor) > 450:
            return Response({"detail": "Enter at least three characters of an Edmonton address."}, status=400)

        if not normalized[0].isdigit():
            normalized = address_key(f"0 {query}").removeprefix("0 ")
            matches = Q(address_key__contains=normalized)
        else:
            matches = Q(address_key__startswith=normalized)
            if not normalized.isdigit():
                matches |= Q(address_key__contains=" " + normalized)
        states = snapshots()
        page_size = 12
        sources = [source for source in ADDRESS_SOURCES if source in states]
        if not sources:
            return Response({"addresses": [], "next_after": None, "available": False})
        queries = [
            live_records(source, states).filter(matches, address_key__gt=cursor).order_by()
            .values_list("address_key", flat=True).distinct()
            for source in sources
        ]
        keys = list(queries[0].union(*queries[1:]).order_by("address_key")[:page_size + 1])
        page = keys[:page_size]
        return Response({
            "addresses": page,
            "next_after": page[-1] if len(keys) > page_size else None,
            "available": True,
        })


class MunicipalLookupView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        query = request.query_params.get("q", "").strip()
        normalized = address_key(query)
        if len(query) > 150 or len(normalized) < 3:
            return Response({"detail": "Enter at least three characters of an Edmonton address or neighbourhood."}, status=400)
        states = snapshots()
        seen = set()
        choices = []
        for key in (*ADDRESS_SOURCES, "boundaries"):
            records = live_records(key, states)
            if key == "boundaries":
                records = records.select_related("city_data")
            if key == "boundaries":
                records = records.filter(Q(label__icontains=query) | Q(neighbourhood__icontains=query))
            else:
                records = records.filter(Q(address_key=normalized) | Q(address_key__startswith=normalized))
            for row in records.order_by("pk")[:15]:
                if key == "boundaries" and not active_boundary(row):
                    continue
                identifier = row.address_key or row.label
                if not identifier or identifier in seen:
                    continue
                seen.add(identifier)
                choices.append({**record_summary(row), "source": key,
                                "center": [(row.south + row.north) / 2, (row.west + row.east) / 2] if row.south is not None else None})
        return Response({"results": choices[:20], "available": any(key in states for key in (*ADDRESS_SOURCES, "boundaries"))})


class MunicipalPropertyView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, key, pk):
        if key not in (*ADDRESS_SOURCES, *SPATIAL_SOURCES, "building", "development", "suites", "historic"):
            return Response({"detail": "Unknown property source."}, status=404)
        states = snapshots()
        selected = live_records(key, states).filter(pk=pk).first()
        if selected is None:
            return Response({"detail": "This record is no longer in the current City snapshot."}, status=404)
        address = selected.address_key
        sections = {}
        for dataset in DETAIL_SOURCES:
            records = live_records(dataset, states).filter(address_key=address) if address else DATASETS[dataset].table.objects.none()
            sections[dataset] = {
                "available": dataset in states, "source_url": city_url(dataset), "count": records.count(),
                "records": [record_summary(row) for row in records.order_by("-record_date", "-pk")[:20]],
            }
        spatial = {}
        nearby = []
        if selected.south is not None:
            lat, lng = (selected.south + selected.north) / 2, (selected.west + selected.east) / 2
            for dataset in SPATIAL_SOURCES:
                delta = 0.004 if dataset == "renewal" else 0
                candidates = area_records(live_records(dataset, states), (lat - delta, lng - delta, lat + delta, lng + delta))
                if dataset == "boundaries":
                    candidates = candidates.select_related("city_data")
                matches = [row for row in candidates[:100] if (dataset != "boundaries" or active_boundary(row)) and (
                    dataset == "renewal" or covers(row.geometry, lng, lat)
                )]
                spatial[dataset] = {
                    "available": dataset in states and states[dataset].geo_rows > 0,
                    "source_url": city_url(dataset), "records": [record_summary(row) for row in matches[:8]],
                }
            nearby = [
                {**record_summary(row), "source": dataset}
                for dataset in ("building", "development")
                for row in area_records(live_records(dataset, states), (lat - .004, lng - .006, lat + .004, lng + .006))
                    .exclude(address_key=address).order_by("-record_date")[:5]
            ]
        details = {
            dataset: [
                {"label": label, "value": value}
                for field, label in fields.items()
                if isinstance(value := getattr(getattr(row, "city_data", None), field, None), (str, int, float))
            ]
            for dataset, fields in {
                "properties": {"year_built": "Year built", "lot_size": "Lot size as reported", "total_gross_area": "Total gross area as reported"},
                "assessments": {"assessed_value": "Assessed value", "mill_class_1": "Assessment class", "garage": "Garage"},
            }.items()
            if address and (row := live_records(dataset, states).filter(address_key=address).select_related("city_data").order_by("pk").first())
        }
        return Response({
            "property": record_summary(selected), "source_url": city_url(key),
            "address_matched": bool(address), "sections": sections, "spatial": spatial,
            "details": details, "nearby": nearby,
            "official_zoning_url": "https://zoningbylaw.edmonton.ca/",
        })


class MunicipalAnalyticsView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        today = timezone.localdate(timezone=EDMONTON)
        try:
            year = int(request.query_params.get("year", today.year))
            if not 2000 <= year <= today.year:
                raise ValueError
        except (ValueError, TypeError):
            return Response({"detail": "Choose a valid permit year."}, status=400)
        states = snapshots()
        results = {}
        neighbourhood_counts = Counter()
        neighbourhood = request.query_params.get("neighbourhood", "").strip()[:200]
        end = min(date(year + 1, 1, 1), today + timedelta(days=1))
        previous_end = date(year, 1, 1) if year < today.year else date(
            year - 1, today.month, min(today.day, monthrange(year - 1, today.month)[1]),
        ) + timedelta(days=1)
        for key in ("building", "development"):
            records = live_records(key, states)
            if neighbourhood:
                records = records.filter(neighbourhood__iexact=neighbourhood)
            dated = records.filter(record_date__gte=date(year, 1, 1), record_date__lt=end)
            metrics = dated.aggregate(total=Count("id"), construction_value=Sum("amount"))
            metrics["previous_total"] = records.filter(
                record_date__gte=date(year - 1, 1, 1), record_date__lt=previous_end,
            ).count()
            metrics["units_added"] = dated.aggregate(total=Sum("city_data__units_added"))["total"] if key == "building" else None
            by_neighbourhood = list(dated.exclude(neighbourhood="").values("neighbourhood")
                                    .annotate(count=Count("id")).order_by("-count", "neighbourhood"))
            for item in by_neighbourhood:
                neighbourhood_counts[item["neighbourhood"]] += item["count"]
            results[key] = {
                "available": key in states, "source_url": city_url(key),
                "undated": records.filter(record_date__isnull=True).count(),
                **metrics,
                "months": list(dated.annotate(month=TruncMonth("record_date")).values("month")
                               .annotate(count=Count("id"), declared_value=Sum("amount")).order_by("month")),
                "neighbourhoods": by_neighbourhood[:12],
            }
        ranking = sorted(neighbourhood_counts.items(), key=lambda item: (-item[1], item[0]))[:5]
        return Response({
            "year": year, "results": results,
            "neighbourhoods": [{"neighbourhood": name, "count": count} for name, count in ranking],
        })


ZONING_LAYERS = {"zoning": "zoning_bylaw", "overlays": "zoning_overlay"}


def zoning_label(key, row):
    source = getattr(row, "city_data", None)
    if source is None:
        return row.label or DATASETS[key].label
    values = (
        (source.zoning, source.description, source.agreement_no, source.dc2_sub_area)
        if key == "zoning" else (source.overlay_code, source.overlay_descr, source.bylaw_no)
    )
    return " · ".join(dict.fromkeys(value for value in values if value)) or row.label or DATASETS[key].label


def overlay_labels(row):
    data = getattr(row, "city_data", None)
    return {"overlay_code": data.overlay_code, "overlay_name": data.overlay_descr} if data else {}


def polygon_shape(geometry):
    if not geometry or geometry.get("type") not in ("Polygon", "MultiPolygon"):
        return None
    try:
        polygon = shape(geometry)
        return polygon if polygon.is_valid else make_valid(polygon)
    except (ShapelyError, ValueError, TypeError):
        return None


def neighbourhood_zoning(states, name):
    sections = {key: {"available": False, "count": 0, "records": []} for key in ZONING_LAYERS}
    if "boundaries" not in states or not ZONING_LAYERS.keys() & states.keys():
        return sections
    boundaries = live_records("boundaries", states).filter(
        Q(city_data__name__iexact=name) | Q(city_data__descriptive_name__iexact=name),
        geometry__isnull=False,
    ).select_related("city_data").order_by(F("city_data__effective_start_date").desc(nulls_last=True), "pk")
    boundary = next((row for row in boundaries if active_boundary(row)), None)
    if boundary is None:
        return sections
    generations = ":".join(str(states[key].generation) for key in ZONING_LAYERS if key in states)
    cache_key = f"atlas:neighbourhood-zoning:v2:{boundary.pk}:{generations}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    polygon = polygon_shape(boundary.geometry)
    if polygon is None or polygon.is_empty:
        return sections
    prepared = prep(polygon)
    west, south, east, north = polygon.bounds
    for key in ZONING_LAYERS:
        if key not in states:
            continue
        candidates = area_records(live_records(key, states), (south, west, north, east)).select_related("city_data")
        records = {}
        for row in candidates.order_by("pk").iterator(chunk_size=100):
            candidate = polygon_shape(row.geometry)
            if candidate is not None and prepared.intersects(candidate) and polygon.relate_pattern(candidate, "2********"):
                label = zoning_label(key, row)
                records.setdefault(label, {
                    **record_summary(row), "label": label, **(overlay_labels(row) if key == "overlays" else {}),
                })
        sections[key] = {"available": True, "count": len(records), "records": sorted(records.values(), key=lambda row: row["label"])}
    cache.set(cache_key, sections, 3600)
    return sections


NEIGHBOURHOOD_PREVIEW_SIZE = 6


class MunicipalNeighbourhoodView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        name = request.query_params.get("name", "").strip()
        if not name or len(name) > 200:
            return Response({"detail": "Enter a valid neighbourhood name."}, status=400)

        states = snapshots()
        matches = Q(neighbourhood__iexact=name) | Q(neighbourhood=name.upper())
        if permit := request.query_params.get("permit"):
            try:
                offset = int(request.query_params.get("offset", "0"))
                if permit not in ("building", "development") or not 0 <= offset <= 10000000:
                    raise ValueError
            except ValueError:
                return Response({"detail": "Invalid permit page."}, status=400)
            if permit not in states:
                return Response({"detail": "No published permit snapshot is available."}, status=503)
            records = live_records(permit, states).filter(matches).order_by(F("record_date").desc(nulls_last=True), "-pk")
            page_size = 24
            page = list(records[offset:offset + page_size + 1])
            return Response({
                "records": [record_summary(row) for row in page[:page_size]],
                "next_offset": offset + page_size if len(page) > page_size else None,
            })
        sections = {}
        for key in ("historic", "renewal", "building", "development"):
            records = live_records(key, states).filter(matches)
            latest = records.order_by(F("record_date").desc(nulls_last=True), "-pk")
            if key in ("historic", "renewal"):
                latest = latest.select_related("city_data")
            items = []
            for row in latest[:NEIGHBOURHOOD_PREVIEW_SIZE]:
                item = record_summary(row)
                source = getattr(row, "city_data", None)
                if source and key == "renewal":
                    item["label"] = source.type or item["label"]
                    item["period"] = "–".join(filter(None, (source.construction_year_start, source.construction_year_end)))
                if source and key == "historic":
                    item["label"] = source.name_of_historic_resource or item["label"]
                    item["category"] = source.warning_type_1 or item["category"]
                items.append(item)
            sections[key] = {"available": key in states, "count": records.count(), "records": items}

        today = timezone.localdate(timezone=EDMONTON)
        since = today - timedelta(days=89)
        request_generation, requests_staged, _ = request_snapshot(states)
        requests = DATASETS["requests"].table.objects.filter(
            matches, generation=request_generation, record_date__range=(since, today),
        )
        categories = request_categories(requests).exclude(service="").values("service").annotate(count=Count("id"))
        categories = [{"category": row["service"], "count": row["count"]}
                      for row in categories.order_by("-count", "service")[:6]]
        assessments = live_records("assessments", states).filter(
            matches, city_data__mill_class_1__iexact="Residential",
        ).aggregate(count=Count("city_data__assessed_value"), average=Avg("city_data__assessed_value"))
        return Response({
            "sections": {**sections, **neighbourhood_zoning(states, name)},
            "assessments": {"available": "assessments" in states, **assessments},
            "requests": {
                "available": request_generation is not None, "staged": requests_staged,
                "count": requests.count(), "days": 90, "categories": categories,
            },
        })


BASEMENT_ADDRESS_PREFIXES = ("BSMT", "BASEMENT", "BSMT SUITE", "BASEMENT SUITE")


def basement_address_matches(address):
    # Older imports kept a suite prefix and left the street suffix abbreviated.
    variants = {address}
    parts = address.split()
    suffix_index = -2 if parts[-1] in DIRECTIONS else -1
    for short, full in STREET_SUFFIXES.items():
        if parts[suffix_index] == full:
            abbreviated = parts.copy()
            abbreviated[suffix_index] = short
            variants.add(" ".join(abbreviated))
    keys = [f"{prefix} {variant}" for prefix in BASEMENT_ADDRESS_PREFIXES for variant in variants]
    return Q(address_key__in=keys) | Q(
        *(Q(address_key__startswith=key + " ") for key in keys), _connector=Q.OR,
    )


def suite_civic_key(key):
    for prefix in sorted(BASEMENT_ADDRESS_PREFIXES, key=len, reverse=True):
        if key.startswith(prefix + " ") and (civic := key[len(prefix) + 1:]) and civic[0].isdigit():
            return address_key(civic)
    return key


def address_zoning(states, matches):
    result = {key: None for key in ZONING_LAYERS}
    if not ZONING_LAYERS.keys() & states.keys():
        return result

    locations = {}
    for key in ("properties", "assessments", "parcels"):
        points = (live_records(key, states).filter(matches, south__isnull=False, west__isnull=False)
                  .order_by("address_key", "south", "west").values_list("address_key", "south", "west").distinct())
        for address, lat, lng in points[:15]:
            locations.setdefault(address, (lat, lng))

    for key, field in ZONING_LAYERS.items():
        if key not in states:
            continue
        records = []
        for address, (lat, lng) in locations.items():
            candidates = area_records(live_records(key, states), (lat, lng, lat, lng)).select_related("city_data")
            for row in candidates.order_by("pk"):
                if not covers(row.geometry, lng, lat):
                    continue
                records.append({
                    "address": address, "address_key": address, "record_id": row.pk,
                    field: zoning_label(key, row), **(overlay_labels(row) if key == "overlays" else {}),
                })
        result[key] = {"source_url": city_url(key), "records": records}
    return result


class MunicipalAddressContextView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        address = address_key(request.query_params.get("address", ""))
        if not 3 <= len(address) <= 90 or not address[0].isdigit() or " " not in address:
            return Response({"detail": "Enter an Edmonton street address."}, status=400)

        states = snapshots()
        matches = Q(address_key=address) | Q(address_key__startswith=address + " ")
        result = {}
        for key, fields in {
            "property": {
                "account_number": "account_number", "suite": "suite", "legal_description": "legal_description",
                "zoning": "zoning", "lot_size": "lot_area", "total_gross_area": "gross_area",
                "year_built": "built_year", "garage": "garage", "ward": "ward",
                "latitude": "latitude", "longitude": "longitude",
            },
            "parcels": {"sub_address": "suite", "object_type": "object_type", "city_status": "status",
                        "latitude": "latitude", "longitude": "longitude"},
            "suites": {"job_number": "job_number", "permit_type": "permit_type", "permit_description": "description",
                       "permit_issued_date": "issued", "statscan_building_type": "building_type",
                       "statscan_dwelling_units": "dwelling_units"},
        }.items():
            dataset_key = "properties" if key == "property" else key
            if dataset_key not in states:
                result[key] = None
                continue
            dataset_matches = matches | basement_address_matches(address) if key == "suites" else matches
            matches_in_dataset = live_records(dataset_key, states).filter(dataset_matches).select_related("city_data")
            rows = []
            for row in matches_in_dataset.order_by(F("record_date").desc(nulls_last=True), "pk")[:15]:
                city_record = getattr(row, "city_data", None)
                if city_record is None:
                    continue
                values = {alias: getattr(city_record, field) for field, alias in fields.items()}
                if key in ("property", "parcels"):
                    if values["latitude"] is None:
                        values["latitude"] = row.south
                    if values["longitude"] is None:
                        values["longitude"] = row.west
                if values.get("issued"):
                    values["issued"] = values["issued"].astimezone(EDMONTON).date().isoformat()
                civic_key = suite_civic_key(row.address_key) if key == "suites" else row.address_key
                if key == "suites" and civic_key != row.address_key:
                    values["permit_address"] = row.address
                rows.append({"address": row.address, "address_key": civic_key, "neighbourhood": row.neighbourhood, **values})
            result[key] = {"source_url": city_url(dataset_key), "records": rows}
        return Response({**result, **address_zoning(states, matches)})
