"""Atlas administrator identities are bound to the two approved roster emails."""

from hashlib import sha256

from .models import RosterImport

# Exact normalized column C identities supplied by the owner, stored as email digests.
OWNER_EMAIL_DIGEST = "ccb656a7cd4bda3d8ec5118348d5d6d2ba0f25db79563a45b1a721099ab397ba"
OWNER_SIGN_IN_EMAIL = "kunaalgupta@hotmail.com"
ADMIN_EMAIL_DIGESTS = frozenset({
    OWNER_EMAIL_DIGEST,
    "3086bb7a4de76cf52033889fc8807a84a9447952ff565d097363a0fc09cc5d06",
})


def email_digest(email):
    return sha256(email.strip().lower().encode()).hexdigest()


def administrator_identity(email):
    if email.strip().lower() == OWNER_SIGN_IN_EMAIL:
        return OWNER_EMAIL_DIGEST
    return email_digest(email)


def roster_administrator_ids():
    return RosterImport.objects.order_by("-pk").values_list("administrator_ids", flat=True).first()


def is_atlas_admin(user):
    if not (user and user.is_active and user.is_staff and user.is_superuser):
        return False
    assigned_ids = roster_administrator_ids()
    return assigned_ids is None or (user.pk in assigned_ids and administrator_identity(user.email) in ADMIN_EMAIL_DIGESTS)


def is_owner_email(email):
    return administrator_identity(email) == OWNER_EMAIL_DIGEST


def is_atlas_owner(user):
    return is_atlas_admin(user) and is_owner_email(user.email)
