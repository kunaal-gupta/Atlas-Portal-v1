"""Import the Roster worksheet by email, without interpreting spreadsheet roles as privileges."""

from dataclasses import dataclass, field
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Q
from django.db.models.functions import Lower
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from .admin_access import ADMIN_EMAIL_DIGESTS, OWNER_SIGN_IN_EMAIL, administrator_identity, roster_administrator_ids
from .models import PortalAccess, RosterImport

TEAMS = {
    "OFFICE": "Office",
    "FAN TEAM": "Fan Team",
    "GEORGE TEAM": "George Team",
    "PROPERTY MANAGEMENT": "Property Management",
}
REALTORS = "Licensed Realtors"


@dataclass
class Member:
    name: str
    teams: set[str] = field(default_factory=set)


def read_roster(upload):
    if not upload.name.lower().endswith(".xlsx") or upload.size > 5 * 1024 * 1024:
        raise ValidationError("Choose an .xlsx workbook up to 5 MB.")
    try:
        with ZipFile(upload) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > 25 * 1024 * 1024:
                raise ValidationError("The expanded workbook is too large.")
        upload.seek(0)
        book = load_workbook(upload, read_only=True, data_only=True, keep_links=False)
        try:
            if "Roster" not in book.sheetnames:
                raise ValidationError("The workbook must contain a tab named Roster.")
            return roster_members(book["Roster"])
        finally:
            book.close()
    except (BadZipFile, InvalidFileException, OSError, KeyError, ValueError, ParseError) as error:
        raise ValidationError("The workbook could not be read.") from error


def roster_members(sheet):
    members = {}
    header = False
    skipped = 0
    team = None
    for index, cells in enumerate(sheet.iter_rows(max_col=4, values_only=True), 1):
        if index > 10000:
            raise ValidationError("The Roster tab must contain at most 10,000 rows.")
        name, _, email, _ = (str(value or "").strip() for value in cells)
        if not header:
            header = name.upper() == "NAME" and email.upper() == "EMAIL"
            continue
        if name.upper() in TEAMS and not email:
            team = TEAMS[name.upper()]
            continue
        if not name and not email:
            continue
        try:
            validate_email(email)
            if len(email) > 254 or not name:
                raise ValidationError("Invalid roster row.")
        except ValidationError:
            skipped += 1
            continue
        member = members.setdefault(email.lower(), Member(name))
        if team:
            member.teams.add(team)
    if not header:
        raise ValidationError("The Roster tab must include Name in column A and Email in column C.")
    if not members:
        raise ValidationError("No roster members with a name and a valid email were found.")
    return members, skipped


@transaction.atomic
def import_roster(members, skipped, actor):
    user_model = get_user_model()
    # Reuse the existing sign-in account when the roster lists the owner's other email.
    if user_model.objects.filter(email__iexact=OWNER_SIGN_IN_EMAIL, is_active=True).exists():
        owner_identity = administrator_identity(OWNER_SIGN_IN_EMAIL)
        canonical_members = {}
        for email, member in members.items():
            login_email = OWNER_SIGN_IN_EMAIL if administrator_identity(email) == owner_identity else email
            canonical_members.setdefault(login_email, Member(member.name)).teams.update(member.teams)
        members = canonical_members

    approved = {}
    assigned_ids = roster_administrator_ids()
    if assigned_ids:
        for user in user_model.objects.filter(pk__in=assigned_ids, is_superuser=True, is_staff=True, is_active=True):
            digest = administrator_identity(user.email)
            if digest in ADMIN_EMAIL_DIGESTS:
                approved[digest] = user.pk
    if ADMIN_EMAIL_DIGESTS - (set(approved) | {administrator_identity(email) for email in members}):
        raise ValidationError("Include both approved administrator email addresses on the Roster tab for the first upload.")

    groups = {
        name: Group.objects.get_or_create(name=name)[0]
        for name in [REALTORS, *(f"Roster · {name}" for name in TEAMS.values())]
    }
    if any(group.permissions.exists() for group in groups.values()):
        raise ValidationError("Roster groups must have no Django permissions. Review the group permissions and retry.")

    created_count = 0
    for email, member in members.items():
        matches = list(user_model.objects.annotate(roster_email=Lower("email")).filter(roster_email=email)[:2])
        if len(matches) > 1:
            raise ValidationError("Two existing users share an email in the roster. Resolve the duplicate user before importing.")
        if matches:
            user = matches[0]
        else:
            first, _, last = member.name.partition(" ")
            username = email[:150]
            suffix = 1
            while user_model.objects.filter(username__iexact=username).exists():
                username = f"{email[:140]}-{suffix}"
                suffix += 1
            user = user_model(username=username, email=email, first_name=first[:150], last_name=last[:150])
            user.set_unusable_password()
            user.save()
            created_count += 1
        digest = administrator_identity(email)
        is_admin = digest in ADMIN_EMAIL_DIGESTS
        if is_admin:
            if not user.is_active:
                raise ValidationError("An approved administrator account is inactive. Reactivate it before importing.")
            user_model.objects.filter(pk=user.pk).update(is_staff=True, is_superuser=True)
            approved[digest] = user.pk
        assigned = {f"Roster · {team}" for team in member.teams}
        if not is_admin:
            assigned.add(REALTORS)
        user.groups.remove(*(group for name, group in groups.items() if name not in assigned))
        user.groups.add(*(groups[name] for name in assigned))
        PortalAccess.objects.get_or_create(user=user)

    user_model.objects.exclude(pk__in=approved.values()).filter(Q(is_staff=True) | Q(is_superuser=True)).update(
        is_staff=False, is_superuser=False,
    )
    return RosterImport.objects.create(
        imported_by=actor, created_users=created_count, existing_users=len(members) - created_count,
        skipped_rows=skipped, administrator_ids=sorted(approved.values()),
    )
