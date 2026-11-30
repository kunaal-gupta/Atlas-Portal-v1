import uuid

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone


class Agency(models.Model):
    agency_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    company_name = models.CharField(max_length=255)
    company_logo = models.ImageField(upload_to="agencies/logos/", blank=True)
    company_banner = models.ImageField(upload_to="agencies/banners/", blank=True)
    email = models.EmailField(blank=True)
    website = models.URLField(blank=True)
    company_phone = models.CharField(max_length=50, blank=True)
    internal_notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "agencies"
        ordering = ["company_name"]
        verbose_name_plural = "Agencies"

    def __str__(self):
        return self.company_name


class Agent(models.Model):
    """A directory profile for an Atlas agent.

    This intentionally lives separately from Django's authentication user so
    directory records can be imported from the brokerage's user system without
    granting portal access.
    """

    class Status(models.TextChoices):
        ACTIVE = "Active", "Active"
        INACTIVE = "Inactive", "Inactive"

    userid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=255)
    phone_number = models.CharField(max_length=50, blank=True)
    agency = models.ForeignKey(
        Agency,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="agents",
    )
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    job_title = models.CharField(max_length=150, blank=True)
    location = models.CharField(max_length=255, blank=True)
    license_number = models.CharField(max_length=100, blank=True)
    license_expiry = models.DateField(blank=True, null=True)
    profile_photo = models.ImageField(upload_to="agents/profiles/", blank=True)
    internal_notes = models.CharField(max_length=500, blank=True)
    last_active = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["full_name"]
        db_table = "users"

    def __str__(self):
        return self.full_name


class PortalAccess(models.Model):
    """Controls whether an authentication user may use the portal and at what level."""

    class Role(models.TextChoices):
        READ_ONLY = "read", "Read-only"
        WRITE = "write", "Write access"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="portal_access",
    )
    role = models.CharField(max_length=5, choices=Role.choices, default=Role.READ_ONLY)
    is_enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "portal user access"
        verbose_name_plural = "portal user access"

    def __str__(self):
        return f"{self.user.email or self.user.username} ({self.get_role_display()})"

    @property
    def can_write(self):
        return self.is_enabled and self.role == self.Role.WRITE


class LoginCode(models.Model):
    """A short-lived, single-use login code. Only its password hash is stored."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="login_codes")
    code_hash = models.CharField(max_length=128)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(blank=True, null=True)
    attempts = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["-created_at"]

    def set_code(self, code):
        self.code_hash = make_password(code)

    def matches(self, code):
        return check_password(code, self.code_hash)

    @property
    def is_usable(self):
        return self.used_at is None and self.attempts < 5 and self.expires_at > timezone.now()


class DocumentCategory(models.Model):
    """A portal page or audience where a document can be displayed."""

    name = models.CharField(max_length=100, unique=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "Document categories"

    def __str__(self):
        return self.name


class DocumentFolder(models.Model):
    """A folder in the document library; folders may be nested without a depth limit."""

    name = models.CharField(max_length=255)
    parent = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        blank=True,
        null=True,
        related_name="children",
    )

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=("parent", "name"),
                condition=models.Q(parent__isnull=False),
                name="unique_document_folder_name_per_parent",
            ),
            models.UniqueConstraint(
                fields=("name",),
                condition=models.Q(parent__isnull=True),
                name="unique_root_document_folder_name",
            ),
        ]

    def __str__(self):
        return self.path

    @property
    def path(self):
        parts = [self.name]
        parent = self.parent
        while parent:
            parts.append(parent.name)
            parent = parent.parent
        return " / ".join(reversed(parts))

    def clean(self):
        super().clean()
        parent = self.parent
        while parent:
            if parent.pk == self.pk:
                raise ValidationError({"parent": "A folder cannot be inside itself."})
            parent = parent.parent


class Document(models.Model):
    title = models.CharField(max_length=255)
    document_upload = models.FileField(upload_to="documents/", blank=True)
    external_url = models.URLField(blank=True)
    folder = models.ForeignKey(
        DocumentFolder,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="documents",
        help_text="Optional folder used to organize this file in the portal.",
    )
    categories = models.ManyToManyField(
        DocumentCategory,
        related_name="documents",
        help_text="Select every portal page where this document should be shown.",
    )
    created_date = models.DateTimeField(auto_now_add=True)
    updated_date = models.DateTimeField(
        default=timezone.now,
        help_text="The source file's last-modified date when supplied by the uploader.",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="updated_documents",
    )

    class Meta:
        ordering = ["-updated_date", "title"]

    def __str__(self):
        return self.title


class News(models.Model):
    title = models.CharField(max_length=255)
    url = models.URLField(blank=True)
    summary = models.TextField(blank=True)
    published_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    keywords = models.CharField(
        max_length=500,
        blank=True,
        help_text="Enter comma-separated keywords.",
    )

    class Meta:
        ordering = ["-published_at"]
        verbose_name_plural = "News"

    def __str__(self):
        return self.title


class WorkspaceEntry(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    url = models.CharField(max_length=2000)
    title = models.CharField(max_length=255)
    kind = models.CharField(max_length=4, choices=[('page', 'Page'), ('file', 'File')])
    saved = models.BooleanField(default=False)
    accessed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['user', 'url'], name='workspace_user_url')]


class TrainingProgress(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    course = models.CharField(max_length=30, choices=[('new-agent', 'New Agent'), ('new-construction', 'New Construction'), ('on-going', 'On-Going')])
    completed = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['user', 'course'], name='training_user_course')]


class SupportRequest(models.Model):
    class Department(models.TextChoices):
        MARKETING = 'marketing', 'Marketing'
        ACCOUNTING = 'accounting', 'Accounting'
        CONVEYANCING = 'conveyancing', 'Conveyancing'
        IT = 'it', 'IT'

    class Status(models.TextChoices):
        OPEN = 'open', 'Open'
        IN_PROGRESS = 'in_progress', 'In progress'
        WAITING = 'waiting', 'Waiting on agent'
        RESOLVED = 'resolved', 'Resolved'

    requester = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    department = models.CharField(max_length=20, choices=Department.choices)
    subject = models.CharField(max_length=160)
    description = models.TextField(max_length=5000)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at', '-id']


class SupportUpdate(models.Model):
    request = models.ForeignKey(SupportRequest, related_name='updates', on_delete=models.CASCADE)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    message = models.TextField(max_length=5000, blank=True)
    status = models.CharField(max_length=20, choices=SupportRequest.Status.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']


class MunicipalSnapshot(models.Model):
    dataset = models.CharField(max_length=24, primary_key=True)
    generation = models.UUIDField(null=True)
    previous_generation = models.UUIDField(null=True)
    imported_at = models.DateTimeField(null=True)
    refresh_at = models.DateTimeField(null=True, db_index=True)
    rows = models.PositiveIntegerField(default=0)
    geo_rows = models.PositiveIntegerField(default=0)
    metadata = models.JSONField(default=dict)
    import_token = models.UUIDField(null=True)
    import_started_at = models.DateTimeField(null=True)
    checkpoint = models.JSONField(default=dict, blank=True)


class MunicipalRecord(models.Model):
    generation = models.UUIDField(db_index=True)
    source_id = models.CharField(max_length=150)
    raw = models.JSONField()
    geometry = models.JSONField(null=True)
    south = models.FloatField(null=True, db_index=True)
    west = models.FloatField(null=True)
    north = models.FloatField(null=True)
    east = models.FloatField(null=True)
    address = models.CharField(max_length=450, blank=True)
    address_key = models.CharField(max_length=450, blank=True, db_index=True)
    neighbourhood = models.CharField(max_length=200, blank=True)
    label = models.CharField(max_length=250, blank=True)
    status = models.CharField(max_length=100, blank=True)
    category = models.CharField(max_length=150, blank=True)
    record_date = models.DateField(null=True, db_index=True)
    amount = models.DecimalField(max_digits=18, decimal_places=2, null=True)

    class Meta:
        abstract = True
        constraints = [
            models.UniqueConstraint(fields=["generation", "source_id"], name="%(class)s_source_row"),
        ]
        indexes = [
            models.Index(fields=["generation", "south", "west"], name="%(class)s_area_ix"),
            models.Index(fields=["generation", "address_key"], name="%(class)s_addr_ix"),
        ]


class CityBoundary(MunicipalRecord):
    pass


class CityParcel(MunicipalRecord):
    pass


class CityBuilding(MunicipalRecord):
    pass


class CityDevelopment(MunicipalRecord):
    pass


class CityZoning(MunicipalRecord):
    pass


class CityOverlay(MunicipalRecord):
    pass


class CitySuite(MunicipalRecord):
    pass


class CityHistoric(MunicipalRecord):
    pass


class CityAssessment(MunicipalRecord):
    pass


class CityProperty(MunicipalRecord):
    pass


class CityRenewal(MunicipalRecord):
    pass


class CityRequest(MunicipalRecord):
    pass


class MunicipalImportRun(models.Model):
    dataset = models.CharField(max_length=24, db_index=True)
    kind = models.CharField(max_length=12, default="Import")
    status = models.CharField(max_length=12, default="Running")
    started_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True)
    rows = models.PositiveIntegerField(default=0)
    geo_rows = models.PositiveIntegerField(default=0)
    message = models.TextField(blank=True)

    class Meta:
        ordering = ["-started_at"]
