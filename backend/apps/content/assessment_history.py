"""Historical assessments from published snapshots and saved property imports."""

from uuid import UUID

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
        state = MunicipalSnapshot.objects.filter(dataset=DATASET_KEY).only("generation", "imported_at", "checkpoint").first()
        published = state.generation if state else None
        available = published is not None
        staged = False
        years = []
        records = dataset.source_table.objects.filter(assessment_year__isnull=False, assessed_value__isnull=False)
        if account:
            account_records = records.filter(account_number=account).values("assessment_year", "assessed_value")
            account_records = account_records.distinct().order_by("assessment_year", "assessed_value")
            if published:
                years = list(account_records.filter(atlas_record__generation=published))
            if not years and state and state.checkpoint.get("generation"):
                try:
                    checkpoint_generation = UUID(state.checkpoint["generation"])
                except (TypeError, ValueError, AttributeError):
                    checkpoint_generation = None
                if checkpoint_generation:
                    years = list(account_records.filter(atlas_record__generation=checkpoint_generation))
                    staged = bool(years)
        elif published:
            names = {neighbourhood, neighbourhood.upper(), neighbourhood.lower()}
            years = list(records.filter(atlas_record__generation=published, neighbourhood_name__in=names,
                                        mill_class_1__iexact="Residential")
                         .values("assessment_year").annotate(assessed_value=Avg("assessed_value"), count=Count("pk"))
                         .order_by("assessment_year"))
        return Response({
            "available": available or staged,
            "staged": staged,
            "source_url": f"https://data.edmonton.ca/d/{dataset.identifier}",
            "imported_at": state.imported_at if available and not staged else None,
            "years": years,
        })
