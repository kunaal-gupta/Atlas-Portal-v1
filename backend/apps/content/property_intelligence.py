"""Portal endpoints backed by published Edmonton database snapshots."""

import json
from datetime import date, timedelta
from itertools import islice

from django.db.models import Avg, Count, Q, Sum
from django.db.models.functions import TruncMonth
from django.urls import reverse
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from .city_data import parse_map_bounds
from .models import MunicipalSnapshot
from .municipal_import import address_key
from .municipal_sources import DATASETS
from .municipal_source_fields import EDMONTON
from .permissions import HasPortalAccess

MAP_LIMIT = 400
MAP_GEOMETRY_BYTES = 3 * 1024 * 1024
ADDRESS_SOURCES = ("parcels", "assessments", "properties")
DETAIL_SOURCES = ("assessments", "properties", "building", "development", "suites", "historic")
SPATIAL_SOURCES = ("boundaries", "zoning", "overlays", "renewal")


def snapshots():
    return {row.dataset: row for row in MunicipalSnapshot.objects.exclude(generation=None)}


def live_records(key, states):
    state = states.get(key)
    table = DATASETS[key].table
    return table.objects.filter(generation=state.generation) if state else table.objects.none()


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


class PropertyIntelligenceView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        states = snapshots()
        return Response({
            "layers": [{
                "key": key, "label": item.label, "group": item.group, "colour": item.colour,
                "cadence": item.schedule, "source_url": city_url(key),
                "imported_at": states[key].imported_at if key in states else None,
                "rows": states[key].rows if key in states else None,
                "geo_rows": states[key].geo_rows if key in states else None,
            } for key, item in DATASETS.items()],
            "monitor_url": reverse("admin:content_municipalsnapshot_changelist") if request.user.is_superuser else None,
        })


class PropertyLayerView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, key):
        if key not in DATASETS:
            return Response({"detail": "Unknown map layer."}, status=404)
        try:
            bounds = parse_map_bounds(request.query_params.get("bounds"))
        except (ValueError, OverflowError):
            return Response({"detail": "Invalid Edmonton map bounds."}, status=400)
        states = snapshots()
        if key not in states or not states[key].geo_rows:
            return Response({"detail": "No mappable City snapshot is available for this layer."}, status=503)
        records = area_records(live_records(key, states), bounds)
        if key == "boundaries":
            records = records.select_related("city_data")

        if key == "requests":
            since = timezone.localdate() - timedelta(days=90)
            groups = list(records.filter(record_date__gte=since).exclude(neighbourhood="")
                          .values("neighbourhood", "category")
                          .annotate(count=Count("id"), lat=Avg("south"), lng=Avg("west")).order_by("-count")[:101])
            return Response({
                "type": "FeatureCollection", "limited": len(groups) > 100,
                "features": [{
                    "type": "Feature", "geometry": {"type": "Point", "coordinates": [round(row["lng"], 2), round(row["lat"], 2)]},
                    "properties": {"neighbourhood": row["neighbourhood"], "category": row["category"],
                                   "label": f"{row['count']} reports", "count": row["count"]},
                } for row in groups[:100]],
            })

        if key in ("building", "development"):
            records = records.order_by("-record_date", "-pk")
        else:
            records = records.order_by("pk")
        if key in ("boundaries", "zoning", "overlays"):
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
                records = records.filter(Q(address_key=normalized) | Q(address_key__startswith=normalized + " "))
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
        today = timezone.localdate()
        try:
            year = int(request.query_params.get("year", today.year))
            if not 2000 <= year <= today.year:
                raise ValueError
        except (ValueError, TypeError):
            return Response({"detail": "Choose a valid permit year."}, status=400)
        states = snapshots()
        results = {}
        for key in ("building", "development"):
            records = live_records(key, states)
            dated = records.filter(record_date__gte=date(year, 1, 1), record_date__lt=date(year + 1, 1, 1))
            results[key] = {
                "available": key in states, "source_url": city_url(key),
                "undated": records.filter(record_date__isnull=True).count(),
                "months": list(dated.annotate(month=TruncMonth("record_date")).values("month")
                               .annotate(count=Count("id"), declared_value=Sum("amount")).order_by("month")),
                "neighbourhoods": list(dated.exclude(neighbourhood="").values("neighbourhood")
                                       .annotate(count=Count("id")).order_by("-count", "neighbourhood")[:12]),
            }
        return Response({"year": year, "results": results})
