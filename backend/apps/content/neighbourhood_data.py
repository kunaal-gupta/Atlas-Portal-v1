"""Edmonton neighbourhood directory and boundaries from the published snapshot."""

from django.core.cache import cache
from rest_framework.response import Response
from rest_framework.views import APIView

from .permissions import HasPortalAccess
from .property_intelligence import city_url, live_records, snapshots

DATASET = "boundaries"
FIELDS = {
    "name": "name", "display_name": "descriptive_name", "description": "description",
    "start_date": "effective_start_date", "end_date": "effective_end_date",
    "ward": "civic_ward_name", "district": "district",
}


class EdmontonNeighbourhoodsView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        states = snapshots()
        state = states.get(DATASET)
        if state is None:
            return Response({"detail": "No published neighbourhood boundary snapshot is available."}, status=503)
        key = f"atlas:neighbourhood-boundaries:{state.generation}"
        results = cache.get(key)
        if results is None:
            records = (live_records(DATASET, states)
                       .filter(city_data__neighbourhood_number__isnull=False)
                       .exclude(city_data__name__isnull=True).exclude(city_data__name="")
                       .select_related("city_data").order_by("city_data__name", "pk"))
            results = [{
                **{alias: str(getattr(row.city_data, field) or "") for alias, field in FIELDS.items()},
                "number": str(row.city_data.neighbourhood_number),
                "boundary": row.geometry if row.geometry and row.geometry.get("type") in ("Polygon", "MultiPolygon") else None,
            } for row in records]
            cache.set(key, results, 3600)
        return Response({"results": results, "source_url": city_url(DATASET)})
