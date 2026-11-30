from unittest.mock import patch
from uuid import uuid4
from urllib.parse import parse_qs, urlsplit

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import CityAssessment, CityAssessmentData, MunicipalSnapshot, PortalAccess


def metadata(**columns):
    return {"columns": [{"fieldName": field, "dataTypeName": kind} for field, kind in columns.items()]}


class EdmontonDataTests(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.client = APIClient()
        self.user = get_user_model().objects.create_user(username="city-agent")
        PortalAccess.objects.create(user=self.user, role=PortalAccess.Role.READ_ONLY)

    @override_settings(EDMONTON_DEVELOPMENT_DATASET="abcd-1234")
    @patch("apps.content.city_data.fetch_json")
    def test_permits_and_address_lookup_validate_input_and_use_supported_columns(self, fetch):
        self.client.force_authenticate(self.user)
        path = "/api/city-data/development/"
        self.assertEqual(self.client.get(path + "summary/", {"year": "2026 AND 1=1"}).status_code, 400)
        self.assertEqual(self.client.get(path + "lookup/", {"address": "12 *"}).status_code, 400)
        fetch.assert_not_called()
        fetch.side_effect = [
            metadata(issue_date="calendar_date", construction_value="number", address="text"),
            [{"month": "2", "permits": "3", "declared_value": "100000"}],
            [{"address": "12 O'BRIEN AVE NW", "issued": "2025-02-02T00:00:00"}],
        ]
        result = self.client.get(path + "summary/", {"year": "2025"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["months"][0]["permits"], "3")
        self.assertIn("date_extract_m(issue_date)", parse_qs(urlsplit(fetch.call_args.args[0]).query)["$select"][0])
        result = self.client.get(path + "lookup/", {"address": "12 O'Brien Ave NW"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["records"][0]["address"], "12 O'BRIEN AVE NW")
        self.assertIn("'12 O''BRIEN AVE NW%'", parse_qs(urlsplit(fetch.call_args.args[0]).query)["$where"][0])

    def test_current_assessment_class_filters_and_tax_class_preview(self):
        self.client.force_authenticate(self.user)
        generation = uuid4()
        MunicipalSnapshot.objects.filter(dataset="assessments").update(generation=generation)
        for index, (tax_class, assessment_class) in enumerate((("R", "Commercial"), ("NR", "Commercial"), ("NR", "Farmland"))):
            row = CityAssessment.objects.create(
                generation=generation, source_id=str(index), address=f"{100 + index} Main Street NW",
                address_key=f"{100 + index} MAIN STREET NW", south=53.5, north=53.5, west=-113.5, east=-113.5,
            )
            CityAssessmentData.objects.create(atlas_record=row, assessed_value=400000, tax_class=tax_class,
                                               mill_class_1=assessment_class if index != 1 else "Residential",
                                               mill_class_2="Commercial" if index == 1 else None,
                                               mill_class_3="Industrial" if index == 1 else None,
                                               account_number=f"acct-{index}")
        path = "/api/city-data/assessment/"
        choices = self.client.get(path + "filters/").json()
        self.assertEqual(choices["tax_classes"], ["NR", "R"])
        self.assertEqual(choices["assessment_classes"], ["Commercial", "Farmland", "Industrial", "Residential"])
        points = self.client.get(path + "map/", {"class": "commercial", "tax_class": "nr"}).json()["points"]
        self.assertEqual([point["account_number"] for point in points], ["acct-1"])
        self.assertEqual((points[0]["tax_class"], points[0]["assessment_class_2"]), ("NR", "Commercial"))
        self.assertEqual(points[0]["assessment_class_3"], "Industrial")
        industrial = self.client.get(path + "map/", {"class": "industrial"}).json()["points"]
        self.assertEqual([point["account_number"] for point in industrial], ["acct-1"])
        lookup = self.client.get(path + "lookup/", {"address": "102 Main Street NW"}).json()["records"]
        self.assertEqual(lookup[0]["tax_class"], "NR")
        self.assertEqual(lookup[0]["assessment_class"], "Farmland")

    @patch("apps.content.city_data.fetch_json", side_effect=AssertionError("City request"))
    def test_assessments_use_only_the_published_snapshot(self, fetch):
        path = "/api/city-data/assessment/"
        self.assertIn(self.client.get(path + "summary/").status_code, (401, 403))
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get(path + "summary/").status_code, 503)
        generation = uuid4()
        MunicipalSnapshot.objects.filter(dataset="assessments").update(
            generation=generation, metadata={"description": "Effective from 2025-01-01 to 2025-12-31"},
        )
        for index, (snapshot, amount, category, lat) in enumerate((
            (generation, 410000, "Residential", 53.51),
            (generation, 390000, "Residential", 53.65),
            (generation, 900000, "Non residential", 53.51),
            (uuid4(), 990000, "Residential", 53.51),
        )):
            row = CityAssessment.objects.create(
                generation=snapshot, source_id=str(index), neighbourhood="Keswick",
                address=f"{12 + index} Main Street NW", address_key=f"{12 + index} MAIN STREET NW",
                south=lat, north=lat, west=-113.5, east=-113.5,
            )
            CityAssessmentData.objects.create(atlas_record=row, assessed_value=amount, mill_class_1=category, ward="Métis",
                                               account_number=f"00{index}")
        summary = self.client.get(path + "summary/").json()
        self.assertEqual(summary["year"], "2025")
        self.assertEqual(summary["totals"], {"records": 2, "average_assessment": 400000})
        self.assertEqual(summary["neighbourhoods"][0]["neighbourhood"], "Keswick")
        lookup = self.client.get(path + "lookup/", {"address": "12 Main St NW"}).json()
        self.assertEqual([row["account_number"] for row in lookup["records"]], ["000"])
        self.assertEqual((lookup["records"][0]["latitude"], lookup["records"][0]["longitude"]), (53.51, -113.5))
        self.assertEqual(self.client.get(path + "map/", {"bounds": "nan,-113.7,53.6,-113.4"}).status_code, 400)
        self.assertEqual(self.client.get(path + "map/", {"min_value": "500000", "max_value": "100000"}).status_code, 400)
        result = self.client.get(path + "map/", {"bounds": "53.4,-113.7,53.6,-113.4", "ward": "Métis", "min_value": "300000"}).json()
        self.assertEqual(result["coverage"], ["2025-01-01", "2025-12-31"])
        self.assertEqual([(point["lat"], point["lng"], point["value"]) for point in result["points"]], [(53.51, -113.5, 410000)])
        fetch.assert_not_called()
