from io import BytesIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.urls import reverse
from openpyxl import Workbook

from .admin_access import email_digest
from .models import NavigationVisibility, PortalAccess, PortalLoginEvent, RosterImport


OWNER = "owner@example.test"
GEORGE = "george@example.test"
ADMIN_DIGESTS = {email_digest(OWNER), email_digest(GEORGE)}


def workbook(*rows):
    book = Workbook()
    sheet = book.active
    sheet.title = "Roster"
    sheet.append(["TEAM ROSTER"])
    sheet.append(["NAME", "PHONE", "EMAIL", "ROLE"])
    for row in rows:
        sheet.append(row)
    book.create_sheet("Sheet1").append(["Ignored", None, "ignored@example.test"])
    buffer = BytesIO()
    book.save(buffer)
    return SimpleUploadedFile("roster.xlsx", buffer.getvalue())


@patch("apps.content.admin_access.OWNER_EMAIL_DIGEST", email_digest(OWNER))
@patch("apps.content.admin_access.ADMIN_EMAIL_DIGESTS", ADMIN_DIGESTS)
@patch("apps.content.roster.ADMIN_EMAIL_DIGESTS", ADMIN_DIGESTS)
class RosterAdminTests(TestCase):
    def setUp(self):
        self.users = get_user_model()
        self.owner = self.users.objects.create_superuser(username="owner", email=OWNER)
        self.client.force_login(self.owner)

    def test_import_creates_users_deduplicates_group_membership_and_limits_admin(self):
        former = self.users.objects.create_superuser(username="former", email="former@example.test")
        agent = self.users.objects.create_user(username="existing-agent", email="agent@example.test")
        PortalAccess.objects.create(user=agent, is_enabled=False)
        rows = (
            ["OFFICE"], ["Owner", None, OWNER], ["George", None, GEORGE],
            ["Fan Team"], ["Existing Agent", None, "AGENT@example.test", "Admin"],
            ["George Team"], ["Existing Agent", None, "agent@example.test"],
            ["New Realtor", None, "new@example.test", "Administrator"],
            ["Invalid row", None, "not-an-email"],
        )
        url = reverse("admin:roster_upload")
        self.assertRedirects(self.client.post(url, {"workbook": workbook(*rows)}), reverse("admin:index"))
        result = RosterImport.objects.get()
        self.assertEqual((result.created_users, result.existing_users, result.skipped_rows), (2, 2, 1))
        self.assertCountEqual(self.users.objects.filter(is_superuser=True).values_list("email", flat=True), [OWNER, GEORGE])
        self.assertFalse(self.users.objects.filter(email="ignored@example.test").exists())
        agent.refresh_from_db()
        self.assertFalse(agent.portal_access.is_enabled)
        self.assertCountEqual(agent.groups.values_list("name", flat=True), [
            "Licensed Realtors", "Roster · Fan Team", "Roster · George Team",
        ])
        new = self.users.objects.get(email="new@example.test")
        self.assertFalse(new.is_staff)
        self.assertFalse(new.has_usable_password())
        self.assertEqual(new.portal_access.role, "read")
        self.client.post(url, {"workbook": workbook(*rows)})
        self.assertEqual(RosterImport.objects.latest("pk").created_users, 0)
        former.refresh_from_db()
        self.assertFalse(former.is_staff)
        self.client.force_login(former)
        self.assertEqual(self.client.get(reverse("admin:index")).status_code, 302)

    def test_first_import_requires_both_approved_accounts(self):
        self.assertContains(
            self.client.post(reverse("admin:roster_upload"), {"workbook": workbook(["Owner", None, OWNER])}),
            "Include both approved administrator email addresses",
        )
        self.assertFalse(RosterImport.objects.exists())

    def test_owner_only_visibility_and_dashboard_activity(self):
        url = reverse("admin:navigation_visibility")
        self.assertRedirects(self.client.post(url, {"hidden_paths": ["/training/", "/resources/condo/"]}), reverse("admin:index"))
        self.assertCountEqual(NavigationVisibility.objects.get().hidden_paths, ["/training/", "/resources/condo/"])
        dashboard = self.client.get(reverse("admin:index"))
        for label in ("Menu visibility", "Municipal data", "Portal modules", "Users and activity", "Recent sign-ins and sign-outs"):
            self.assertContains(dashboard, label)
        george = self.users.objects.create_superuser(username="george", email=GEORGE)
        self.client.force_login(george)
        self.assertNotContains(self.client.get(reverse("admin:index")), "Menu visibility")
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.post(url, {"hidden_paths": []}).status_code, 403)
        self.assertTrue(PortalLoginEvent.objects.filter(user=george, action="login").exists())
        self.assertEqual(self.client.delete(reverse("auth-session")).status_code, 204)
        self.assertTrue(PortalLoginEvent.objects.filter(user=george, action="logout").exists())
        agent = self.users.objects.create_user(username="agent", email="agent@example.test")
        PortalAccess.objects.create(user=agent)
        self.client.force_login(agent)
        self.assertCountEqual(self.client.get(reverse("auth-session")).json()["user"]["hidden_navigation"],
                              ["/training/", "/resources/condo/"])
