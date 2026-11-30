"""Current assessment data from the published municipal snapshot."""

import re

from django.core.cache import cache
from django.db.models import Avg, Count, Q
from rest_framework.response import Response
from rest_framework.views import APIView

from .city_data import ADDRESS, MAP_LIMIT, assessment_coverage, map_filters, parse_map_bounds
from .municipal_import import address_key
from .municipal_source_fields import MILL_CLASS_FIELDS, distinct_class_values
from .permissions import HasPortalAccess
from .property_intelligence import area_records, city_url, live_records, snapshots

DATASET = "assessments"
VALUE = "city_data__assessed_value"


def assessment_fields(row):
    data = row.city_data
    return {
        "address": row.address, "address_key": row.address_key, "account_number": data.account_number,
        "suite": data.suite, "value": data.assessed_value, "neighbourhood": row.neighbourhood,
        "ward": data.ward, "garage": data.garage, "assessment_class": data.mill_class_1, "tax_class": data.tax_class,
        **({"assessment_class_2": data.mill_class_2} if data.mill_class_2 else {}),
        **({"assessment_class_3": data.mill_class_3} if data.mill_class_3 else {}),
    }


def assessment_summary(records, generation):
    key = f"atlas:assessment-summary:{generation}"
    result = cache.get(key)
    if result is None:
        residential = records.filter(city_data__mill_class_1__iexact="Residential", city_data__assessed_value__isnull=False)
        totals = {"records": Count(VALUE), "average_assessment": Avg(VALUE)}
        result = {
            "totals": residential.aggregate(**totals),
            "neighbourhoods": list(residential.exclude(neighbourhood="").values("neighbourhood")
                                   .annotate(**totals).order_by("-records", "neighbourhood")),
        }
        cache.set(key, result, 3600)
    return result


def assessment_filter_options(records, generation):
    key = f"atlas:assessment-filter-options:v2:{generation}"
    result = cache.get(key)
    if result is None:
        result = {
            "tax_classes": distinct_class_values(records, ("city_data__tax_class",)),
            "assessment_classes": distinct_class_values(records, tuple(f"city_data__{field}" for field in MILL_CLASS_FIELDS)),
        }
        cache.set(key, result, 3600)
    return result


def assessment_points(records, bounds, filters):
    records = area_records(records, bounds).filter(city_data__assessed_value__isnull=False)
    category = filters["class"].casefold()
    if category != "all":
        values = ("Non-residential", "Non residential") if category == "non-residential" else (filters["class"],)
        pattern = "^(?:" + "|".join(re.escape(value) for value in values) + ")$"
        records = records.filter(Q(
            *(Q(**{f"city_data__{field}__iregex": pattern}) for field in MILL_CLASS_FIELDS),
            _connector=Q.OR,
        ))
    for name, field in (("ward", "city_data__ward"), ("neighbourhood", "neighbourhood"), ("tax_class", "city_data__tax_class")):
        if name in filters:
            records = records.filter(**{f"{field}__iregex": f"^{re.escape(filters[name])}$"})
    for name, operator in (("min_value", "gte"), ("max_value", "lte")):
        if name in filters:
            records = records.filter(**{f"{VALUE}__{operator}": filters[name]})
    sample = list(records.select_related("city_data").order_by("pk")[:MAP_LIMIT + 1])
    return {
        "points": [{"lat": row.south, "lng": row.west, **assessment_fields(row)} for row in sample[:MAP_LIMIT]],
        "limit": MAP_LIMIT, "limited": len(sample) > MAP_LIMIT,
    }


class CurrentAssessmentView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request, operation):
        if operation == "lookup":
            address = " ".join(request.query_params.get("address", "").upper().split())
            if not ADDRESS.fullmatch(address):
                return Response({"detail": "Enter an Edmonton address starting with a street number."}, status=400)
        elif operation == "map":
            try:
                bounds = parse_map_bounds(request.query_params.get("bounds"))
                filters = map_filters(request.query_params)
            except (ValueError, OverflowError):
                return Response({"detail": "Check the map area, assessment class, and assessed value filters."}, status=400)
        elif operation not in ("summary", "filters"):
            return Response({"detail": "Unknown assessment request."}, status=404)

        states = snapshots()
        state = states.get(DATASET)
        if state is None:
            return Response({"detail": "No published property assessment snapshot is available."}, status=503)
        records = live_records(DATASET, states).filter(city_data__isnull=False)
        year, coverage = assessment_coverage(state.metadata)
        if operation == "lookup":
            key = address_key(address)
            matches = records.filter(Q(address_key=key) | Q(address_key__startswith=key + " "))
            result = {"records": [
                {**assessment_fields(row), "latitude": row.south, "longitude": row.west}
                for row in matches.select_related("city_data").order_by("pk")[:15]
            ]}
        elif operation == "map":
            result = {**assessment_points(records, bounds, filters), "coverage": coverage}
        elif operation == "filters":
            result = assessment_filter_options(records, state.generation)
        else:
            result = assessment_summary(records, state.generation)
        return Response({**result, "year": year, "source_url": city_url(DATASET)})
