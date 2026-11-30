"""Historical assessments drawn from the City's published annual snapshot."""

from django.db.models import Avg, Count
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import MunicipalSnapshot
from .municipal_sources import DATASETS
from .permissions import HasPortalAccess

DATASET_KEY = "assessment-history"


class AssessmentHistoryView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        account = request.query_params.get("account", "").strip()
        neighbourhood = request.query_params.get("neighbourhood", "").strip()
        if bool(account) == bool(neighbourhood) or len(account) > 100 or len(neighbourhood) > 200:
            return Response({"detail": "Enter an assessment account or neighbourhood."}, status=400)

        dataset = DATASETS[DATASET_KEY]
        state = MunicipalSnapshot.objects.filter(dataset=DATASET_KEY, generation__isnull=False).only(
            "generation", "imported_at",
        ).first()
        response = {
            "available": state is not None,
            "source_url": f"https://data.edmonton.ca/d/{dataset.identifier}",
            "imported_at": state.imported_at if state else None,
        }
        if state is None:
            return Response({**response, "years": []})

        records = dataset.source_table.objects.filter(
            atlas_record__generation=state.generation, assessment_year__isnull=False, assessed_value__isnull=False,
        )
        if account:
            years = list(records.filter(account_number=account).values("assessment_year", "assessed_value")
                         .distinct().order_by("assessment_year", "assessed_value"))
        else:
            names = {neighbourhood, neighbourhood.upper(), neighbourhood.lower()}
            years = list(records.filter(neighbourhood_name__in=names, mill_class_1__iexact="Residential")
                         .values("assessment_year").annotate(assessed_value=Avg("assessed_value"), count=Count("pk"))
                         .order_by("assessment_year"))
        return Response({**response, "years": years})
