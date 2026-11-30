from dataclasses import dataclass

from . import models


@dataclass(frozen=True)
class Dataset:
    identifier: str
    label: str
    group: str
    schedule: str
    colour: str
    table: type[models.MunicipalRecord]


DATASETS = {
    "boundaries": Dataset("65fr-66s6", "Neighbourhood boundaries", "Geography", "weekly", "#087f91", models.CityBoundary),
    "parcels": Dataset("ut27-nrpn", "Parcel addresses", "Geography", "weekly", "#68798e", models.CityParcel),
    "building": Dataset("24uj-dj8v", "Building permits", "Development", "daily", "#2b66c7", models.CityBuilding),
    "development": Dataset("2ccn-pwtu", "Development permits", "Development", "daily", "#dc6727", models.CityDevelopment),
    "zoning": Dataset("fixa-tstc", "Zoning bylaw", "Zoning & planning", "weekly", "#8853b6", models.CityZoning),
    "overlays": Dataset("6w3s-58pv", "Zoning overlays", "Zoning & planning", "weekly", "#bf528a", models.CityOverlay),
    "suites": Dataset("uz9h-ceya", "Secondary suites", "Property information", "weekly", "#3a874e", models.CitySuite),
    "historic": Dataset("jgsn-dhai", "Historic resources", "Property information", "weekly", "#ae701b", models.CityHistoric),
    "assessments": Dataset("q7d6-ambg", "Property assessments", "Property information", "weekly", "#106677", models.CityAssessment),
    "properties": Dataset("dkk9-cj3x", "Property information", "Property information", "monthly", "#577691", models.CityProperty),
    "renewal": Dataset("dtuf-twc2", "Neighbourhood & alley renewal", "Infrastructure", "weekly", "#0a8da5", models.CityRenewal),
    "requests": Dataset("q7ua-agfg", "311 requests", "Infrastructure", "weekly", "#bf514e", models.CityRequest),
}
