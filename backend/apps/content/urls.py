from django.urls import path
from rest_framework.routers import DefaultRouter

from .assessment_history import AssessmentHistoryView
from .city_data import EdmontonDataView
from .current_assessments import CurrentAssessmentView
from .neighbourhood_data import EdmontonNeighbourhoodsView
from .municipal_explorer import MunicipalExplorerView
from .property_intelligence import (
    MunicipalAddressContextView, MunicipalAddressSuggestionsView, MunicipalAnalyticsView, MunicipalLookupView, MunicipalNeighbourhoodView, MunicipalPropertyView,
    PropertyIntelligenceView, PropertyLayerView,
)
from .market_news import EdmontonNewsView
from .views import (AgentViewSet, CalendarEventDetailView, CalendarEventListView,
                    DocumentViewSet, NewsViewSet, PortalSearchView,
                    RequestLoginCodeView, SessionView, VerifyLoginCodeView)

from .workspace_views import WorkspaceView, TrainingView, SupportListView, SupportDetailView

router = DefaultRouter()
router.register("agents", AgentViewSet, basename="agent")
router.register("news", NewsViewSet, basename="news")
router.register("documents", DocumentViewSet, basename="document")
urlpatterns = [
    path("property-intelligence/", PropertyIntelligenceView.as_view()),
    path("property-intelligence/layers/<str:key>/", PropertyLayerView.as_view()),
    path("property-intelligence/data/<str:key>/", MunicipalExplorerView.as_view()),
    path("property-intelligence/lookup/", MunicipalLookupView.as_view()),
    path("property-intelligence/records/<str:key>/<int:pk>/", MunicipalPropertyView.as_view()),
    path("property-intelligence/address-suggestions/", MunicipalAddressSuggestionsView.as_view()),
    path("property-intelligence/address-context/", MunicipalAddressContextView.as_view()),
    path("property-intelligence/neighbourhood/", MunicipalNeighbourhoodView.as_view()),
    path("property-intelligence/analytics/", MunicipalAnalyticsView.as_view()),
    path("city-data/assessment-history/", AssessmentHistoryView.as_view()),
    path("city-data/neighbourhoods/", EdmontonNeighbourhoodsView.as_view(), name="edmonton-neighbourhoods"),
    path("city-data/assessment/<str:operation>/", CurrentAssessmentView.as_view()),
    path("city-data/<str:source>/<str:operation>/", EdmontonDataView.as_view(), name="edmonton-data"),
    path("market-news/edmonton/", EdmontonNewsView.as_view(), name="edmonton-news"),
    path("workspace/", WorkspaceView.as_view()),
    path("workspace/training/", TrainingView.as_view()),
    path("support/", SupportListView.as_view()),
    path("support/<int:pk>/", SupportDetailView.as_view()),
    path("auth/session/", SessionView.as_view(), name="auth-session"),
    path("auth/request-code/", RequestLoginCodeView.as_view(), name="auth-request-code"),
    path("auth/verify-code/", VerifyLoginCodeView.as_view(), name="auth-verify-code"),
    path("search/", PortalSearchView.as_view(), name="portal-search"),
    path("calendar/events/", CalendarEventListView.as_view(), name="calendar-events"),
    path("calendar/events/<path:event_id>/", CalendarEventDetailView.as_view(), name="calendar-event-detail"),
    *router.urls,
]
