from dataclasses import dataclass

from django.db.models import Model

from . import models


@dataclass(frozen=True)
class Dataset:
    identifier: str
    label: str
    group: str
    schedule: str
    colour: str
    table: type[models.MunicipalRecord]
    source_table: type[Model]
    map_enabled: bool = True


DATASETS = {
    "boundaries": Dataset("65fr-66s6", "Neighbourhood boundaries", "Geography", "weekly", "#087f91", models.CityBoundary, models.CityBoundaryData),
    "parcels": Dataset("ut27-nrpn", "Parcel addresses", "Geography", "weekly", "#68798e", models.CityParcel, models.CityParcelData),
    "building": Dataset("24uj-dj8v", "Building permits", "Development", "daily", "#2b66c7", models.CityBuilding, models.CityBuildingData),
    "development": Dataset("2ccn-pwtu", "Development permits", "Development", "daily", "#dc6727", models.CityDevelopment, models.CityDevelopmentData),
    "zoning": Dataset("fixa-tstc", "Zoning bylaw", "Zoning & planning", "weekly", "#8853b6", models.CityZoning, models.CityZoningData),
    "overlays": Dataset("6w3s-58pv", "Zoning overlays", "Zoning & planning", "weekly", "#bf528a", models.CityOverlay, models.CityOverlayData),
    "suites": Dataset("uz9h-ceya", "Secondary suites", "Property information", "weekly", "#3a874e", models.CitySuite, models.CitySuiteData),
    "historic": Dataset("jgsn-dhai", "Historic resources", "Property information", "weekly", "#ae701b", models.CityHistoric, models.CityHistoricData),
    "assessments": Dataset("q7d6-ambg", "Property assessments", "Property information", "weekly", "#106677", models.CityAssessment, models.CityAssessmentData),
    "properties": Dataset("dkk9-cj3x", "Property information", "Property information", "monthly", "#577691", models.CityProperty, models.CityPropertyData),
    "renewal": Dataset("dtuf-twc2", "Neighbourhood & alley renewal", "Infrastructure", "weekly", "#0a8da5", models.CityRenewal, models.CityRenewalData),
    "requests": Dataset("q7ua-agfg", "311 requests", "Infrastructure", "weekly", "#bf514e", models.CityRequest, models.CityRequestData),
    "assessment-history": Dataset(
        "qi6a-xuwt", "Historical property assessments", "Property information", "annually", "#106677",
        models.CityHistoricalAssessment, models.CityHistoricalAssessmentData, map_enabled=False,
    ),
}
