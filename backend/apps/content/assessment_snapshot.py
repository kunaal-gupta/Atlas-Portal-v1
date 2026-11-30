"""Read current-year City assessment views from the published Atlas copy."""

from django.db.models import Avg, Count, Q

from .city_data import MAP_LIMIT, assessment_coverage
from .models import MunicipalSnapshot
from .municipal_import import address_key
from .municipal_sources import DATASETS


def assessment_snapshot(dataset, operation, address, bounds, filters):
    source = DATASETS["assessments"]
    if source.identifier != dataset:
        return None
    state = MunicipalSnapshot.objects.filter(dataset="assessments", generation__isnull=False).only(
        "generation", "metadata", "imported_at",
    ).first()
    if state is None:
        return None

    records = source.source_table.objects.filter(atlas_record__generation=state.generation)
    coverage = assessment_coverage(state.metadata)
    response = {
        "source_url": f"https://data.edmonton.ca/d/{dataset}", "imported_at": state.imported_at,
        "year": coverage["coverage_year"], "coverage": coverage["coverage"],
    }
    if operation == "lookup":
        normalized = address_key(address)
        matches = records.filter(Q(atlas_record__address_key=normalized) | Q(atlas_record__address_key__startswith=normalized + " "))
        response["records"] = [{
            "address": row.atlas_record.address, "suite": row.suite, "neighbourhood": row.city_neighbourhood,
            "value": row.assessed_value, "assessment_class": row.mill_class_1, "garage": row.garage,
            "account_number": row.account_number, "tax_class": row.tax_class, "year": response["year"],
        } for row in matches.select_related("atlas_record").order_by("pk")[:15]]
        return response

    records = records.filter(assessed_value__isnull=False)
    category = filters.get("class", "residential")
    if category == "residential":
        records = records.filter(mill_class_1__iexact="Residential")
    elif category == "non-residential":
        records = records.filter(Q(mill_class_1__iexact="Non-Residential") | Q(mill_class_1__iexact="Non Residential"))
    if operation == "summary":
        response["totals"] = records.aggregate(records=Count("pk"), average_assessment=Avg("assessed_value"))
        areas = (records.exclude(city_neighbourhood__isnull=True).exclude(city_neighbourhood="")
                 .values("city_neighbourhood").annotate(records=Count("pk"), average_assessment=Avg("assessed_value"))
                 .order_by("-records", "city_neighbourhood"))
        response["neighbourhoods"] = [
            {"neighbourhood": row["city_neighbourhood"], "records": row["records"], "average_assessment": row["average_assessment"]}
            for row in areas
        ]
        return response

    for field in ("neighbourhood", "ward"):
        if field in filters:
            name = "city_neighbourhood" if field == "neighbourhood" else field
            records = records.filter(**{f"{name}__iexact": filters[field]})
    for key, lookup in (("min_value", "gte"), ("max_value", "lte")):
        if key in filters:
            records = records.filter(**{f"assessed_value__{lookup}": filters[key]})
    south, west, north, east = bounds
    points = records.filter(atlas_record__south__range=(south, north), atlas_record__west__range=(west, east))
    rows = list(points.select_related("atlas_record").only(
        "atlas_record__south", "atlas_record__west", "atlas_record__address",
        "assessed_value", "city_neighbourhood", "ward", "mill_class_1", "garage", "suite",
    ).order_by("pk")[:MAP_LIMIT + 1])
    return {
        **response, "limit": MAP_LIMIT, "limited": len(rows) > MAP_LIMIT,
        "points": [{
            "lat": row.atlas_record.south, "lng": row.atlas_record.west, "address": row.atlas_record.address,
            "value": row.assessed_value, "neighbourhood": row.city_neighbourhood, "ward": row.ward,
            "assessment_class": row.mill_class_1, "garage": row.garage, "suite": row.suite,
        } for row in rows[:MAP_LIMIT]],
    }
