from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .models import CityBoundary, CityBoundaryData, MunicipalSnapshot, PortalAccess


class NeighbourhoodDirectoryTests(TestCase):
    @patch("apps.content.city_data.fetch_json", side_effect=AssertionError("City request"))
    def test_returns_only_published_boundaries(self, fetch):
        client = APIClient()
        user = get_user_model().objects.create_user(username="neighbourhood-agent")
        PortalAccess.objects.create(user=user, role=PortalAccess.Role.READ_ONLY)
        url = "/api/city-data/neighbourhoods/"
        self.assertIn(client.get(url).status_code, (401, 403))
        client.force_authenticate(user)
        self.assertEqual(client.get(url).status_code, 503)
        generation = uuid4()
        MunicipalSnapshot.objects.filter(dataset="boundaries").update(generation=generation)
        polygon = {"type": "Polygon", "coordinates": [[[-113.50, 53.50], [-113.49, 53.51], [-113.49, 53.50], [-113.50, 53.50]]]}
        row = CityBoundary.objects.create(generation=generation, source_id="1", geometry=polygon)
        CityBoundaryData.objects.create(atlas_record=row, name="ALBANY", neighbourhood_number=3460,
                                        descriptive_name="Albany", civic_ward_name="Anirniq")
        staged = CityBoundary.objects.create(generation=uuid4(), source_id="2")
        CityBoundaryData.objects.create(atlas_record=staged, name="STAGED", neighbourhood_number=9999)
        results = client.get(url).json()["results"]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["boundary"], polygon)
        self.assertEqual(results[0]["number"], "3460")
        self.assertEqual(results[0]["ward"], "Anirniq")
        fetch.assert_not_called()
