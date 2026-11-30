from datetime import date, datetime, timezone
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import OperationalError, connection
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from .city_data import CityDataError
from .models import MunicipalImportRun, MunicipalSnapshot, PortalAccess
from .municipal_import import fetch_page, import_dataset, next_refresh, record_for
from .municipal_sources import DATASETS
from .municipal_source_fields import EDMONTON


class PropertyIntelligenceTests(TestCase):
    def setUp(self):
        user_model = get_user_model()
        self.user = user_model.objects.create_user(username="map-agent")
        self.admin = user_model.objects.create_superuser(username="city-admin", password="test")
        PortalAccess.objects.create(user=self.user, role=PortalAccess.Role.READ_ONLY)
        self.client = APIClient()

    def test_all_datasets_have_dedicated_tables_and_schedules(self):
        self.assertEqual(MunicipalSnapshot.objects.count(), 13)
        self.assertEqual(len({source.table._meta.db_table for source in DATASETS.values()}), 13)
        anchor = datetime(2026, 1, 31, tzinfo=timezone.utc)
        self.assertEqual(next_refresh(anchor, "daily").day, 1)
        self.assertEqual(next_refresh(anchor, "weekly").day, 7)
        self.assertEqual(next_refresh(anchor, "monthly").day, 28)
        self.assertEqual(next_refresh(anchor, "annually").year, 2027)

    @patch("apps.content.municipal_import.sleep")
    @patch("apps.content.municipal_import.PAGE_SIZE", 2)
    @patch("apps.content.municipal_import.metadata_for", return_value={
        "columns": [{"fieldName": "location", "dataTypeName": "point"}],
        "rowsUpdatedAt": 100,
    })
    @patch("apps.content.municipal_import.rows")
    def test_paged_refresh_replaces_snapshot_only_on_complete_import(self, city_rows, metadata, sleep):
        data = [{":id": str(i), "house_number": str(i + 10), "street_name": "Main St", "location": {"latitude": "53.5", "longitude": "-113.5"}}
                for i in range(3)]
        city_rows.side_effect = [[{"total": "3"}], data[:2], data[2:]]
        call_command("sync_municipal_data", "--dataset", "parcels")
        state = MunicipalSnapshot.objects.get(dataset="parcels")
        generation = state.generation
        self.assertEqual(state.rows, 3)
        self.assertEqual(state.geo_rows, 3)
        self.assertEqual([call.kwargs["$offset"] for call in city_rows.call_args_list[1:]], [0, 2])
        self.assertTrue(all(call.kwargs["$order"] == ":id" for call in city_rows.call_args_list[1:]))
        self.assertIsNone(import_dataset("parcels"))
        parcel = DATASETS["parcels"].table.objects.get(source_id="0")
        self.assertEqual((parcel.city_data.house_number, parcel.city_data.street_name, parcel.address), (10, "Main St", "10 Main St"))
        self.assertEqual(DATASETS["parcels"].source_table.objects.count(), 3)
        city_rows.side_effect = [[{"total": "3"}], data[:2], *[CityDataError("HTTP 503")] * 3]
        with self.assertRaises(CityDataError):
            import_dataset("parcels", force=True)
        state.refresh_from_db()
        self.assertEqual(state.generation, generation)
        table = DATASETS["parcels"].table
        self.assertEqual(table.objects.filter(generation=generation).count(), 3)
        self.assertEqual(state.checkpoint["rows"], 2)
        self.assertEqual(table.objects.filter(generation=state.checkpoint["generation"]).count(), 2)
        self.assertEqual(set(MunicipalImportRun.objects.values_list("status", flat=True)), {"Succeeded", "Failed"})

        city_rows.reset_mock()
        city_rows.side_effect = [[{"total": "3"}], data[2:]]
        call_command("sync_municipal_data", "--retry-failed")
        state.refresh_from_db()
        self.assertEqual(city_rows.call_args.kwargs["$offset"], 2)
        self.assertNotEqual(state.generation, generation)
        self.assertEqual(state.checkpoint, {})
        self.assertEqual(table.objects.filter(generation=state.generation).count(), 3)

    @patch("apps.content.municipal_import.rows")
    def test_bulk_page_shrinks_without_skipping_rows(self, rows):
        page = [{":id": "123"}]
        rows.side_effect = [TimeoutError(), CityDataError("response exceeds limit"), page]
        self.assertEqual(fetch_page("test-id", 2000, 1000), (page, 250))
        self.assertEqual([call.kwargs["$limit"] for call in rows.call_args_list], [1000, 500, 250])
        self.assertEqual([call.kwargs["$offset"] for call in rows.call_args_list], [2000, 2000, 2000])

    def test_city_tables_use_source_columns_and_one_primary_key(self):
        counts = (9, 12, 25, 19, 8, 6, 13, 14, 19, 16, 5, 26, 21)
        with connection.cursor() as cursor:
            for dataset, count in zip(DATASETS.values(), counts, strict=True):
                table = dataset.source_table
                actual = {field.name for field in connection.introspection.get_table_description(cursor, table._meta.db_table)}
                expected = {field.column for field in table._meta.local_fields}
                self.assertEqual(actual, expected)
                self.assertEqual(len(actual), count + 1)
                self.assertFalse(actual & {"raw", "generation", "source_id", "address_key"})

    @patch("apps.content.municipal_import.metadata_for", return_value={"columns": [], "rowsUpdatedAt": 100})
    @patch("apps.content.municipal_import.rows")
    def test_source_fields_are_written_by_a_full_import(self, rows, metadata):
        examples = {
            "zoning": ({":id": "zone", "id": "850", "zoning": "RS"}, "city_id", 850),
            "development": ({":id": "permit", "city_file_number": "00123", "status": "Approved"}, "city_file_number", "00123"),
            "historic": ({":id": "historic", "building_address": "42 Main St", "warning_type_1": "Inventory"}, "building_address", "42 Main St"),
        }
        for key, (raw, field, expected) in examples.items():
            for _ in range(3):
                rows.side_effect = [[{"total": "1"}], [raw]]
                import_dataset(key, force=True)
            records = DATASETS[key].source_table.objects
            self.assertEqual(records.count(), 2)
            self.assertEqual(list(records.values_list(field, flat=True)), [expected, expected])

    @patch("apps.content.municipal_import.sleep")
    @patch("apps.content.municipal_import.PAGE_SIZE", 1)
    @patch("apps.content.municipal_import.metadata_for", return_value={"columns": [], "rowsUpdatedAt": 100})
    @patch("apps.content.municipal_import.rows")
    def test_sqlite_write_lock_retries_and_preserves_committed_pages(self, rows, metadata, sleep):
        table = DATASETS["parcels"].source_table
        create = table.objects.bulk_create
        data = [{":id": "first", "house_number": "10"}, {":id": "second", "house_number": "20"}]
        rows.side_effect = [[{"total": "2"}], data[:1], data[1:]]

        def locked_write(records, **options):
            result = create(records, **options)
            if records[0].house_number == 20:
                raise OperationalError("database is locked")
            return result

        with patch.object(table.objects, "bulk_create", side_effect=locked_write) as writes:
            with self.assertRaisesMessage(OperationalError, "database is locked"):
                import_dataset("parcels", force=True)
            self.assertEqual(writes.call_count, 5)
        self.assertEqual(list(table.objects.values_list("house_number", flat=True)), [10])
        snapshot = MunicipalSnapshot.objects.get(dataset="parcels")
        self.assertEqual(snapshot.checkpoint["rows"], 1)
        self.assertIsNone(snapshot.import_token)
        run = MunicipalImportRun.objects.get(dataset="parcels")
        self.assertEqual((run.status, run.rows), ("Failed", 1))
        self.assertIn("database is locked", run.message)
        rows.side_effect = [[{"total": "2"}], data[1:]]
        self.assertEqual(import_dataset("parcels", force=True), (2, 0))
        self.assertEqual(rows.call_args.kwargs["$offset"], 1)
        self.assertCountEqual(table.objects.values_list("house_number", flat=True), [10, 20])

    def seed(self, key, **fields):
        generation = uuid4()
        MunicipalSnapshot.objects.update_or_create(
            dataset=key, defaults={"generation": generation, "rows": 1, "geo_rows": 1},
        )
        values = {
            "source_id": "1", "geometry": {"type": "Point", "coordinates": [-113.5, 53.5]},
            "south": 53.5, "west": -113.5, "north": 53.5, "east": -113.5,
        }
        return DATASETS[key].table.objects.create(generation=generation, **{**values, **fields})

    def test_address_and_map_read_active_snapshots_with_nearby_zoning(self):
        self.assertIn(self.client.get("/api/property-intelligence/").status_code, (401, 403))
        self.client.force_authenticate(self.user)
        parcel = self.seed("parcels", address="12 Main Street NW", address_key="12 MAIN STREET NW")
        self.seed("building", address_key="12 MAIN STREET NW", label="Building permit", record_date=date(2025, 2, 3))
        self.seed("zoning", category="RS", south=53.45, west=-113.6, north=53.6, east=-113.4,
                  geometry={"type": "Polygon", "coordinates": [[[-113.6, 53.45], [-113.6, 53.6], [-113.4, 53.6], [-113.4, 53.45], [-113.6, 53.45]]]})
        self.assertEqual(self.client.get("/api/property-intelligence/lookup/", {"q": "12 Main St"}).json()["results"][0]["id"], parcel.id)
        detail = self.client.get(f"/api/property-intelligence/records/parcels/{parcel.id}/").json()
        self.assertEqual(detail["sections"]["building"]["count"], 1)
        self.assertEqual(detail["spatial"]["zoning"]["records"][0]["category"], "RS")
        self.assertEqual(self.client.get("/api/property-intelligence/layers/parcels/").json()["features"][0]["geometry"]["type"], "Point")
        self.assertEqual(self.client.get("/api/property-intelligence/layers/parcels/", {"bounds": "53.6,-113.8,53.7,-113.6"}).json()["features"], [])
        analytics = self.client.get("/api/property-intelligence/analytics/", {"year": 2025}).json()
        self.assertEqual(analytics["results"]["building"]["months"][0]["count"], 1)
        self.assertFalse(analytics["results"]["development"]["available"])

    def test_address_suggestions_match_partial_queries_and_page_distinct_addresses(self):
        url = "/api/property-intelligence/address-suggestions/"
        self.assertIn(self.client.get(url, {"q": "grand"}).status_code, (401, 403))
        self.client.force_authenticate(self.user)
        self.assertFalse(self.client.get(url, {"q": "grand"}).json()["available"])
        record = self.seed("assessments", address="130 Grandisle Road NW", address_key="130 GRANDISLE ROAD NW")
        table = DATASETS["assessments"].table
        table.objects.bulk_create([
            table(generation=record.generation, source_id=str(number), address_key=f"{number} GRANDISLE ROAD NW")
            for number in range(131, 145)
        ])
        table.objects.create(generation=record.generation, source_id="suite", address_key="130 GRANDISLE ROAD NW")
        self.seed("properties", address_key="130 GRANDISLE ROAD NW")
        table.objects.create(generation=uuid4(), source_id="staged", address_key="129 GRANDISLE ROAD NW")
        self.assertEqual(self.client.get(url, {"q": "130 grandisle rd nw"}).json()["addresses"], ["130 GRANDISLE ROAD NW"])
        self.assertEqual(self.client.get(url, {"q": "130 gr"}).json()["addresses"], ["130 GRANDISLE ROAD NW"])
        first = self.client.get(url, {"q": "andisle"}).json()
        second = self.client.get(url, {"q": "andisle", "after": first["next_after"]}).json()
        self.assertEqual(first["addresses"] + second["addresses"], [f"{number} GRANDISLE ROAD NW" for number in range(130, 145)])
        self.assertIsNone(second["next_after"])
        self.assertEqual(self.client.get(url, {"q": "13"}).status_code, 400)

    def test_311_map_never_exposes_raw_rows_or_addresses(self):
        from django.utils import timezone as django_timezone
        self.seed("requests", address="12 Main Street NW", neighbourhood="Central", category="Pothole",
                  record_date=django_timezone.localdate(timezone=EDMONTON), south=53.503, west=-113.504)
        self.client.force_authenticate(self.user)
        body = self.client.get("/api/property-intelligence/layers/requests/").json()
        record = body["features"][0]
        self.assertEqual(record["geometry"]["coordinates"], [-113.5, 53.5])
        self.assertEqual(record["properties"]["count"], 1)
        self.assertNotIn("12 Main", str(body))

    def test_311_uses_saved_aggregates_until_a_snapshot_is_published(self):
        from django.utils import timezone as django_timezone

        self.client.force_authenticate(self.user)
        today = django_timezone.localdate(timezone=EDMONTON)
        staged = uuid4()
        MunicipalSnapshot.objects.filter(dataset="requests").update(
            checkpoint={"generation": str(staged), "rows": 1, "geo_rows": 1},
        )
        DATASETS["requests"].table.objects.create(
            generation=staged, source_id="staged", neighbourhood="Kenilworth", category="Potholes",
            record_date=today, address="Private test address", south=53.503, north=53.503, west=-113.504, east=-113.504,
        )
        url = "/api/property-intelligence/neighbourhood/"
        section = self.client.get(url, {"name": "Kenilworth"}).json()["requests"]
        self.assertTrue(section["available"])
        self.assertTrue(section["staged"])
        self.assertEqual(section["categories"], [{"category": "Potholes", "count": 1}])
        layer = self.client.get("/api/property-intelligence/layers/requests/").json()
        self.assertTrue(layer["staged"])
        self.assertEqual(layer["features"][0]["properties"]["count"], 1)
        self.assertNotIn("Private test address", str(layer))

        self.seed("requests", neighbourhood="Kenilworth", category="Graffiti", record_date=today)
        section = self.client.get(url, {"name": "Kenilworth"}).json()["requests"]
        self.assertFalse(section["staged"])
        self.assertEqual(section["categories"], [{"category": "Graffiti", "count": 1}])

    def test_neighbourhood_activity_uses_published_records_and_public_311_counts(self):
        from django.utils import timezone as django_timezone

        today = django_timezone.localdate(timezone=EDMONTON)
        for key in ("building", "development"):
            self.seed(key, neighbourhood="Windermere", record_date=today, label="Permit")
        historic = self.seed("historic", neighbourhood="WINDERMERE")
        DATASETS["historic"].source_table.objects.create(atlas_record=historic, name_of_historic_resource="Historic home")
        renewal = self.seed("renewal", neighbourhood="Windermere")
        DATASETS["renewal"].source_table.objects.create(
            atlas_record=renewal, type="Alley renewal", construction_year_start="2025", construction_year_end="2026",
        )
        request = self.seed("requests", neighbourhood="Windermere", address="Private test address", record_date=today)
        DATASETS["requests"].source_table.objects.create(atlas_record=request, service_category="Potholes")
        DATASETS["building"].table.objects.create(generation=uuid4(), source_id="staged", neighbourhood="Windermere")
        first_assessment = self.seed("assessments", neighbourhood="Windermere")
        assessment_table = DATASETS["assessments"]
        assessment_table.source_table.objects.create(
            atlas_record=first_assessment, mill_class_1="RESIDENTIAL", assessed_value=400000,
        )
        for index, (neighbourhood, category, value) in enumerate([
            ("Windermere", "Residential", 500000), ("Windermere", "Residential", None),
            ("Windermere", "Non-Residential", 1000000), ("Another neighbourhood", "Residential", 800000),
        ]):
            assessment = assessment_table.table.objects.create(
                generation=first_assessment.generation, source_id=f"assessment-{index}", neighbourhood=neighbourhood,
            )
            assessment_table.source_table.objects.create(atlas_record=assessment, mill_class_1=category, assessed_value=value)
        url = "/api/property-intelligence/neighbourhood/"
        self.assertIn(self.client.get(url, {"name": "Windermere"}).status_code, (401, 403))
        self.client.force_authenticate(self.user)
        result = self.client.get(url, {"name": "windermere"}).json()
        self.assertEqual(result["sections"]["building"]["count"], 1)
        self.assertEqual(result["sections"]["development"]["count"], 1)
        self.assertEqual(result["sections"]["historic"]["records"][0]["label"], "Historic home")
        self.assertEqual(result["sections"]["renewal"]["records"][0]["period"], "2025–2026")
        self.assertEqual(result["requests"]["categories"], [{"category": "Potholes", "count": 1}])
        self.assertNotIn("Private test address", str(result))
        self.assertEqual(result["assessments"], {"available": True, "average": 450000.0, "count": 2})

    @patch("apps.content.municipal_import.metadata_for", return_value={"columns": [], "rowsUpdatedAt": 100})
    @patch("apps.content.municipal_import.rows")
    def test_historical_import_preserves_source_types(self, rows, metadata):
        rows.side_effect = [[{"total": "1"}], [{
            ":id": "history-id", "account_number": "00012", "assessment_year": "2025",
            "assessed_value": "440000", "tax_class_pct_1": "100.00",
            "point_location": {"type": "Point", "coordinates": [-113.5, 53.5]},
        }]]
        self.assertEqual(import_dataset("assessment-history", force=True), (1, 0))
        record = DATASETS["assessment-history"].source_table.objects.get()
        self.assertEqual((record.account_number, record.assessment_year, record.tax_class_pct_1), ("00012", 2025, "100.00"))
        self.assertEqual(record.point_location["coordinates"], [-113.5, 53.5])

    def test_historical_assessments_use_account_and_year_from_published_snapshot(self):
        self.client.force_authenticate(self.user)
        dataset = DATASETS["assessment-history"]
        record = self.seed("assessment-history")
        for index, (account, year, value, category, generation) in enumerate([
            ("00123", 2012, 250000, "Residential", record.generation),
            ("00123", 2025, 425000, "Residential", record.generation),
            ("00456", 2025, 375000, "Residential", record.generation),
            ("00789", 2025, 900000, "Non-Residential", record.generation),
            ("00123", 2026, 999000, "Residential", uuid4()),
        ]):
            row = dataset.table.objects.create(generation=generation, source_id=f"history-{index}")
            dataset.source_table.objects.create(
                atlas_record=row, account_number=account, assessment_year=year, neighbourhood_name="WINDERMERE",
                assessed_value=value, mill_class_1=category,
            )
        url = "/api/city-data/assessment-history/"
        property_years = self.client.get(url, {"account": "00123"}).json()["years"]
        self.assertEqual([row["assessment_year"] for row in property_years], [2012, 2025])
        neighbourhood_years = self.client.get(url, {"neighbourhood": "Windermere"}).json()["years"]
        self.assertEqual(neighbourhood_years[-1], {"assessment_year": 2025, "assessed_value": 400000.0, "count": 2})

    def test_property_history_falls_back_to_saved_checkpoint_for_exact_account(self):
        self.client.force_authenticate(self.user)
        dataset = DATASETS["assessment-history"]
        staged = uuid4()
        MunicipalSnapshot.objects.filter(dataset="assessment-history").update(
            checkpoint={"generation": str(staged), "rows": 2},
        )
        for index, (generation, account, year) in enumerate([
            (staged, "1001007", 2018), (staged, "1001007", 2019),
            (uuid4(), "1001007", 2020), (staged, "1001098", 2012),
        ]):
            row = dataset.table.objects.create(generation=generation, source_id=f"history-{index}")
            dataset.source_table.objects.create(atlas_record=row, account_number=account, assessment_year=year,
                                               assessed_value=7000, neighbourhood_name="RIVERVIEW AREA")

        url = "/api/city-data/assessment-history/"
        result = self.client.get(url, {"account": "1001007"}).json()
        self.assertTrue(result["available"])
        self.assertTrue(result["staged"])
        self.assertEqual([row["assessment_year"] for row in result["years"]], [2018, 2019])
        self.assertFalse(self.client.get(url, {"account": "100100"}).json()["available"])
        self.assertFalse(self.client.get(url, {"neighbourhood": "Riverview Area"}).json()["available"])

        published = self.seed("assessment-history")
        dataset.source_table.objects.create(atlas_record=published, account_number="1001007", assessment_year=2017,
                                           assessed_value=6800)
        result = self.client.get(url, {"account": "1001007"}).json()
        self.assertFalse(result["staged"])
        self.assertEqual([row["assessment_year"] for row in result["years"]], [2017])
        self.assertTrue(self.client.get(url, {"account": "1001098"}).json()["staged"])

    def test_address_context_matches_basement_permits_to_the_civic_address(self):
        suite = self.seed("suites", address="BSMT, 6040 - 106 STREET NW", address_key="BSMT 6040 106 STREET NW")
        dataset = DATASETS["suites"]
        dataset.source_table.objects.create(atlas_record=suite, job_number="156108830-003")
        for index, key in enumerate(("BASEMENT SUITE 6040 106 ST NW", "BSMT 6040 106 STREET SE", "BSMT 6040 1060 STREET NW")):
            record = dataset.table.objects.create(generation=suite.generation, source_id=f"suite-{index}", address=key, address_key=key)
            dataset.source_table.objects.create(atlas_record=record, job_number=f"job-{index}")
        self.client.force_authenticate(self.user)
        records = self.client.get("/api/property-intelligence/address-context/", {"address": "6040 106 Street NW"}).json()["suites"]["records"]
        self.assertCountEqual([row["job_number"] for row in records], ["156108830-003", "job-0"])
        self.assertEqual({row["address_key"] for row in records}, {"6040 106 STREET NW"})
        permit = next(row for row in records if row["job_number"] == "156108830-003")
        self.assertEqual(permit["permit_address"], "BSMT, 6040 - 106 STREET NW")

    def test_address_context_pairs_published_parcels_and_secondary_suites(self):
        parcel = self.seed("parcels", address="42 Main Street NW", address_key="42 MAIN STREET NW")
        suite = self.seed("suites", address="42 Main Street NW", address_key="42 MAIN STREET NW")
        property_record = self.seed("properties", address="42 Main Street NW", address_key="42 MAIN STREET NW")
        DATASETS["properties"].source_table.objects.create(
            atlas_record=property_record, account_number="00123", legal_description="Plan 101, Lot 4",
            zoning="RS", lot_size=563.82, year_built=1951, garage=False,
        )
        unrelated = DATASETS["properties"].table.objects.create(
            generation=property_record.generation, source_id="unrelated", address="10650 61 Street NW",
            address_key="10650 61 STREET NW",
        )
        DATASETS["properties"].source_table.objects.create(atlas_record=unrelated, account_number="6040106")
        DATASETS["parcels"].source_table.objects.create(atlas_record=parcel, object_type="Parcel", sub_address="A")
        DATASETS["suites"].source_table.objects.create(atlas_record=suite, job_number="0001", permit_type="Secondary suite")
        url = "/api/property-intelligence/address-context/"
        self.assertIn(self.client.get(url, {"address": "42 Main St"}).status_code, (401, 403))
        self.client.force_authenticate(self.user)
        result = self.client.get(url, {"address": "42 Main St"}).json()
        self.assertEqual(result["parcels"]["records"][0]["object_type"], "Parcel")
        property_rows = result["property"]["records"]
        self.assertEqual(len(property_rows), 1)
        self.assertEqual(property_rows[0]["account_number"], "00123")
        self.assertEqual(property_rows[0]["legal_description"], "Plan 101, Lot 4")
        self.assertEqual(property_rows[0]["zoning"], "RS")
        self.assertEqual(property_rows[0]["lot_area"], 563.82)
        self.assertIs(property_rows[0]["garage"], False)
        self.assertEqual(result["suites"]["records"][0]["job_number"], "0001")
        self.assertEqual(self.client.get(url, {"address": "42 Main St SE"}).json()["suites"]["records"], [])
        self.assertEqual(self.client.get(url, {"address": "Main Street"}).status_code, 400)

    def test_data_explorer_reads_published_rows_and_streams_filtered_exports(self):
        dataset = DATASETS["building"]
        self.seed("building")
        state = MunicipalSnapshot.objects.get(dataset="building")
        for index in range(27):
            row = dataset.table.objects.create(generation=state.generation, source_id=f"public-{index}")
            dataset.source_table.objects.create(atlas_record=row, city_address=f"Main Street {index:02}", construction_value=index)
        staged = dataset.table.objects.create(generation=uuid4(), source_id="staged")
        dataset.source_table.objects.create(atlas_record=staged, city_address="Staged record", construction_value=100)
        url = "/api/property-intelligence/data/building/"
        self.assertIn(self.client.get(url).status_code, (401, 403))
        self.client.force_authenticate(self.user)
        filters = {"q": "Main Street", "columns": "address,construction_value", "sort": "-construction_value"}
        first = self.client.get(url, filters).json()
        self.assertTrue(first["has_next"])
        self.assertEqual(len(first["results"]), 25)
        self.assertEqual(first["results"][0]["values"]["address"], "Main Street 26")
        self.assertEqual(len(self.client.get(url, {**filters, "page": 2}).json()["results"]), 2)
        self.assertEqual(self.client.get(url, {"filter_construction_value": "26"}).json()["results"][0]["values"]["address"], "Main Street 26")
        self.assertEqual(self.client.get(url, {"sort": "raw"}).status_code, 400)
        for kind in ("csv", "excel"):
            response = self.client.get(url, {**filters, "export": kind})
            exported = b"".join(response.streaming_content).decode()
            self.assertIn("Main Street 00", exported)
            self.assertNotIn("Staged record", exported)
        self.client.force_login(self.admin)
        admin_url = reverse("admin:content_citybuildingdata_changelist")
        self.assertContains(self.client.get(admin_url), "Main Street 26")
        self.assertNotContains(self.client.get(admin_url), "Staged record")

    def test_zoning_matches_property_point_and_neighbourhood_intersection(self):
        self.client.force_authenticate(self.user)

        def square(west, south, east, north):
            return {"type": "Polygon", "coordinates": [[[west, south], [east, south],
                     [east, north], [west, north], [west, south]]]}

        boundary = self.seed("boundaries", geometry=square(-113.6, 53.4, -113.4, 53.6),
                             south=53.4, west=-113.6, north=53.6, east=-113.4)
        DATASETS["boundaries"].source_table.objects.create(atlas_record=boundary, name="KENILWORTH")
        self.seed("assessments", address="12 Main Street NW", address_key="12 MAIN STREET NW")
        zoning = self.seed("zoning", geometry=square(-113.55, 53.45, -113.45, 53.55),
                           south=53.45, west=-113.55, north=53.55, east=-113.45)
        DATASETS["zoning"].source_table.objects.create(atlas_record=zoning, zoning="RS", description="Small scale residential")
        overlay = self.seed("overlays", geometry=square(-113.7, 53.48, -113.49, 53.52),
                             south=53.48, west=-113.7, north=53.52, east=-113.49)
        DATASETS["overlays"].source_table.objects.create(atlas_record=overlay, overlay_code="M", overlay_descr="Main streets", bylaw_no="20001")
        crossing = DATASETS["overlays"].table.objects.create(
            generation=overlay.generation, source_id="crossing", geometry=square(-113.42, 53.45, -113.38, 53.55),
            south=53.45, west=-113.42, north=53.55, east=-113.38,
        )
        DATASETS["overlays"].source_table.objects.create(atlas_record=crossing, overlay_code="CROSSING")
        touching = DATASETS["overlays"].table.objects.create(
            generation=overlay.generation, source_id="touch", geometry=square(-113.4, 53.45, -113.3, 53.55),
            south=53.45, west=-113.4, north=53.55, east=-113.3,
        )
        DATASETS["overlays"].source_table.objects.create(atlas_record=touching, overlay_code="TOUCH")
        context = self.client.get("/api/property-intelligence/address-context/", {"address": "12 Main St NW"}).json()
        self.assertEqual(context["zoning"]["records"][0]["record_id"], zoning.pk)
        self.assertEqual([row["record_id"] for row in context["overlays"]["records"]], [overlay.pk])
        self.assertEqual(context["overlays"]["records"][0]["overlay_code"], "M")
        self.assertEqual(context["overlays"]["records"][0]["overlay_name"], "Main streets")
        sections = self.client.get("/api/property-intelligence/neighbourhood/", {"name": "Kenilworth"}).json()["sections"]
        self.assertEqual([row["id"] for row in sections["zoning"]["records"]], [zoning.pk])
        self.assertCountEqual([row["id"] for row in sections["overlays"]["records"]], [overlay.pk, crossing.pk])
        detail = self.client.get("/api/property-intelligence/data/overlays/", {"record": overlay.pk}).json()
        self.assertEqual(detail["results"][0]["values"]["bylaw_no"], "20001")

    def test_neighbourhood_permits_page_past_preview_and_show_full_record(self):
        self.client.force_authenticate(self.user)
        endpoint = "/api/property-intelligence/neighbourhood/"
        for key in ("building", "development"):
            first = self.seed(key, neighbourhood="Kenilworth", record_date=date(2025, 1, 1))
            table = DATASETS[key].table
            fields = {"geometry_point": {"type": "Point", "coordinates": [-113.5, 53.5]}}
            DATASETS[key].source_table.objects.create(atlas_record=first, **fields)
            table.objects.bulk_create([
                table(generation=first.generation, source_id=str(index), neighbourhood="Kenilworth",
                      record_date=date(2025, 2, 1))
                for index in range(2, 33)
            ])
            table.objects.create(generation=first.generation, source_id="other", neighbourhood="Other")
            table.objects.create(generation=uuid4(), source_id="staged", neighbourhood="Kenilworth")
            summary = self.client.get(endpoint, {"name": "Kenilworth"}).json()["sections"][key]
            self.assertEqual(summary["count"], 32)
            self.assertEqual(len(summary["records"]), 6)
            page = self.client.get(endpoint, {"name": "Kenilworth", "permit": key, "offset": 6}).json()
            self.assertEqual(len(page["records"]), 24)
            self.assertEqual(page["next_offset"], 30)
            last = self.client.get(endpoint, {"name": "Kenilworth", "permit": key, "offset": 30}).json()
            self.assertIsNone(last["next_offset"])
            self.assertEqual(last["records"][-1]["id"], first.pk)
            detail = self.client.get(f"/api/property-intelligence/data/{key}/", {"record": first.pk, "include_geometry": 1})
            self.assertEqual(detail.json()["results"][0]["values"]["geometry_point"], fields["geometry_point"])
        self.assertEqual(self.client.get(endpoint, {"name": "Kenilworth", "permit": "parcels"}).status_code, 400)

    def test_permit_map_filters_apply_before_returning_records(self):
        self.client.force_authenticate(self.user)
        self.seed("building", status="Approved", record_date=date(2025, 3, 1))
        url = "/api/property-intelligence/layers/building/"
        params = {"start": "2025-01-01", "end": "2025-03-31", "status": "approved", "radius": "500", "center": "53.5,-113.5"}
        self.assertEqual(len(self.client.get(url, params).json()["features"]), 1)
        self.assertFalse(self.client.get(url, {**params, "center": "53.55,-113.5"}).json()["features"])
        self.assertEqual(self.client.get(url, {**params, "end": "2024-01-01"}).status_code, 400)

    def test_admin_property_assessments_filter_by_tax_and_assessment_class(self):
        self.client.force_login(self.admin)
        dataset = DATASETS["assessments"]
        first = self.seed("assessments")
        dataset.source_table.objects.create(atlas_record=first, account_number="match-account", tax_class="NR", mill_class_1="Residential", mill_class_3="Commercial")
        for index, (tax_class, assessment_class) in enumerate((("R", "Commercial"), ("NR", "Farmland"))):
            row = dataset.table.objects.create(generation=first.generation, source_id=f"other-{index}")
            dataset.source_table.objects.create(atlas_record=row, account_number=f"other-account-{index}",
                                               tax_class=tax_class, mill_class_1=assessment_class)
        url = reverse("admin:content_cityassessmentdata_changelist")
        response = self.client.get(url, {"tax_class": "NR", "mill_class_1": "Commercial"})
        self.assertContains(response, '<select aria-label="Tax class"')
        self.assertContains(response, '<select aria-label="Assessment class"')
        self.assertContains(response, "match-account")
        self.assertNotContains(response, "other-account")

    def test_admin_monitor_lists_datasets_and_can_queue_refresh(self):
        self.client.force_login(self.admin)
        url = reverse("admin:content_municipalsnapshot_changelist")
        self.assertContains(self.client.get(url), "Neighbourhood boundaries")
        response = self.client.post(url, {"action": "queue_refresh", "_selected_action": ["boundaries"], "index": "0"})
        self.assertEqual(response.status_code, 302)
        state = MunicipalSnapshot.objects.get(dataset="boundaries")
        self.assertIsNotNone(state.refresh_at)

    @patch("apps.content.municipal_admin.Thread")
    @patch("apps.content.municipal_admin.subprocess.Popen")
    def test_admin_sync_now_starts_one_dataset_and_reports_checkpoint(self, popen, thread):
        self.client.force_login(self.admin)
        url = reverse("admin:content_municipalsnapshot_sync", args=["parcels"])
        self.assertEqual(self.client.get(url).status_code, 405)
        self.assertEqual(self.client.post(url).status_code, 202)
        self.assertEqual(popen.call_args.args[0][-3:], ["sync_municipal_data", "--dataset", "parcels"])
        MunicipalSnapshot.objects.filter(dataset="parcels").update(
            import_token=uuid4(), import_started_at=datetime.now(timezone.utc),
            checkpoint={"rows": 1200, "total": 3000},
        )
        self.assertEqual(self.client.post(url).status_code, 202)
        popen.assert_called_once()
        progress = self.client.get(reverse("admin:content_municipalsnapshot_progress")).json()["parcels"]
        self.assertTrue(progress["running"])
        self.assertEqual((progress["copied"], progress["total"]), (1200, 3000))

    @patch("apps.content.municipal_import.PAGE_SIZE", 1)
    @patch("apps.content.municipal_import.metadata_for", return_value={"columns": [], "rowsUpdatedAt": 100})
    @patch("apps.content.municipal_import.rows")
    def test_admin_stop_keeps_committed_page_and_manual_sync_resumes(self, rows, metadata):
        self.client.force_login(self.admin)
        state = MunicipalSnapshot.objects.get(dataset="parcels")
        published = uuid4()
        MunicipalSnapshot.objects.filter(pk=state.pk).update(generation=published, rows=1)
        stop_url = reverse("admin:content_municipalsnapshot_stop", args=["parcels"])
        progress_url = reverse("admin:content_municipalsnapshot_progress")
        first = [{":id": "first", "house_number": "10"}]
        second = [{":id": "second", "house_number": "20"}]

        def fetch_until_stopped(identifier, **params):
            if params["$select"] == "count(*) as total":
                return [{"total": "2"}]
            if params["$offset"] == 0:
                return first
            progress = self.client.get(progress_url).json()["parcels"]
            self.assertEqual(progress["copied"], 1)
            self.assertEqual(self.client.post(stop_url, {"token": str(uuid4())}).status_code, 409)
            self.assertEqual(self.client.post(stop_url, {"token": progress["stop_token"]}).status_code, 200)
            return second

        rows.side_effect = fetch_until_stopped
        self.assertIsNone(import_dataset("parcels", force=True))
        state.refresh_from_db()
        self.assertEqual(state.generation, published)
        self.assertIsNone(state.import_token)
        self.assertEqual(state.checkpoint["rows"], 1)
        self.assertEqual(MunicipalImportRun.objects.get(dataset="parcels").status, "Cancelled")
        self.assertEqual(list(DATASETS["parcels"].source_table.objects.values_list("house_number", flat=True)), [10])
        self.assertIsNone(import_dataset("parcels"))
        rows.side_effect = [[{"total": "2"}], second]
        self.assertEqual(import_dataset("parcels", force=True), (2, 0))
        self.assertEqual(rows.call_args.kwargs["$offset"], 1)

    @patch("apps.content.municipal_admin.rows", return_value=[{":id": "sample"}])
    @patch("apps.content.municipal_admin.metadata_for", return_value={"columns": [{}]})
    def test_admin_can_test_city_api_and_review_the_result(self, metadata, rows):
        self.client.force_login(self.admin)
        url = reverse("admin:content_municipalsnapshot_changelist")
        response = self.client.post(url, {"action": "test_api", "_selected_action": ["building"], "index": "0"})
        self.assertEqual(response.status_code, 302)
        metadata.assert_called_once_with("24uj-dj8v")
        rows.assert_called_once()
        run = MunicipalImportRun.objects.get(dataset="building", kind="API test")
        self.assertEqual(run.status, "Succeeded")
        self.assertContains(self.client.get(reverse("admin:content_municipalimportrun_changelist")), "1 sample rows")
