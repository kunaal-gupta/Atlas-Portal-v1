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


class EdmontonHeadline(models.Model):
    identity = models.CharField(max_length=64, unique=True)
    title = models.TextField()
    url = models.URLField(max_length=2048)
    publisher = models.TextField()
    published_at = models.DateTimeField(db_index=True)
    source_timestamp = models.CharField(max_length=64)
    image_url = models.URLField(max_length=2048, blank=True)
    summary = models.CharField(max_length=360, blank=True)

    class Meta:
        ordering = ["-published_at", "-pk"]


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


class CityBoundaryData(models.Model):
    atlas_record = models.OneToOneField(CityBoundary, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    name = models.TextField(null=True)
    neighbourhood_number = models.BigIntegerField(null=True)
    descriptive_name = models.TextField(null=True)
    description = models.TextField(null=True)
    effective_start_date = models.DateTimeField(null=True)
    effective_end_date = models.DateTimeField(null=True)
    civic_ward_name = models.TextField(null=True)
    district = models.TextField(null=True)
    geometry_multipolygon = models.JSONField(null=True)

    class Meta:
        db_table = "Neighbourhood boundaries"
        verbose_name_plural = "Neighbourhood boundaries"


class CityParcel(MunicipalRecord):
    pass


class CityParcelData(models.Model):
    atlas_record = models.OneToOneField(CityParcel, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    sub_address = models.TextField(null=True)
    house_number = models.BigIntegerField(null=True)
    street_name = models.TextField(null=True)
    city_status = models.TextField(null=True, db_column="status")
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    location = models.TextField(null=True)
    object_type = models.TextField(null=True)
    record_id = models.BigIntegerField(null=True)
    geometry_point = models.TextField(null=True)
    neighbourhood_number = models.BigIntegerField(null=True)
    neighbourhood_name = models.TextField(null=True)

    class Meta:
        db_table = "Parcel Addresses"
        verbose_name_plural = "Parcel addresses"


class CityBuilding(MunicipalRecord):
    pass


class CityBuildingData(models.Model):
    atlas_record = models.OneToOneField(CityBuilding, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    row_id = models.TextField(null=True)
    issue_date = models.DateTimeField(null=True)
    permit_number = models.TextField(null=True)
    permit_date = models.DateTimeField(null=True)
    year = models.BigIntegerField(null=True)
    month_number = models.BigIntegerField(null=True)
    job_category = models.TextField(null=True)
    job_description = models.TextField(null=True)
    building_type = models.TextField(null=True)
    work_type = models.TextField(null=True)
    construction_value = models.FloatField(null=True)
    floor_area = models.FloatField(null=True)
    units_added = models.BigIntegerField(null=True)
    city_address = models.TextField(null=True, db_column="address")
    legal_description = models.TextField(null=True)
    zoning = models.TextField(null=True)
    neighbourhood_numberr = models.TextField(null=True)
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    bia = models.TextField(null=True)
    count = models.BigIntegerField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    location = models.JSONField(null=True)
    geometry_point = models.JSONField(null=True)
    occupancy_granted_date = models.TextField(null=True)

    class Meta:
        db_table = "Building Permits"
        verbose_name_plural = "Building permits"


class CityDevelopment(MunicipalRecord):
    pass


class CityDevelopmentData(models.Model):
    atlas_record = models.OneToOneField(CityDevelopment, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    city_file_number = models.TextField(null=True)
    permit_type = models.TextField(null=True)
    permit_class = models.TextField(null=True)
    permit_date = models.DateTimeField(null=True)
    city_status = models.TextField(null=True, db_column="status")
    description_of_development = models.TextField(null=True)
    city_address = models.TextField(null=True, db_column="address")
    legal_description = models.TextField(null=True)
    neighbourhood_id = models.TextField(null=True)
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    neighbourhood_classification = models.TextField(null=True)
    ward = models.TextField(null=True)
    bia = models.TextField(null=True)
    zoning = models.TextField(null=True)
    land_parcel_count = models.BigIntegerField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    location = models.JSONField(null=True)
    geometry_point = models.JSONField(null=True)

    class Meta:
        db_table = "Development Permits"
        verbose_name_plural = "Development permits"


class CityZoning(MunicipalRecord):
    pass


class CityZoningData(models.Model):
    atlas_record = models.OneToOneField(CityZoning, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    city_id = models.BigIntegerField(null=True, db_column="id")
    zoning = models.TextField(null=True)
    description = models.TextField(null=True)
    agreement_no = models.TextField(null=True)
    dc2_sub_area = models.TextField(null=True)
    date_ext = models.DateTimeField(null=True)
    url = models.TextField(null=True)
    geometry_multipolygon = models.JSONField(null=True)

    class Meta:
        db_table = "Zoning Bylaws"
        verbose_name_plural = "Zoning bylaws"


class CityOverlay(MunicipalRecord):
    pass


class CityOverlayData(models.Model):
    atlas_record = models.OneToOneField(CityOverlay, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    objectid = models.BigIntegerField(null=True)
    overlay_code = models.TextField(null=True)
    overlay_descr = models.TextField(null=True)
    bylaw_no = models.TextField(null=True)
    special_area = models.BooleanField(null=True)
    geometry_multipolygon = models.JSONField(null=True)

    class Meta:
        db_table = "Zoning Overlays"
        verbose_name_plural = "Zoning overlays"


class CitySuite(MunicipalRecord):
    pass


class CitySuiteData(models.Model):
    atlas_record = models.OneToOneField(CitySuite, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    job_number = models.TextField(null=True)
    permit_issued_date = models.DateTimeField(null=True)
    permit_type = models.TextField(null=True)
    permit_description = models.TextField(null=True)
    statscan_building_type = models.TextField(null=True)
    statscan_dwelling_units = models.BigIntegerField(null=True)
    city_address = models.TextField(null=True, db_column="address")
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    neighbourhood_number = models.BigIntegerField(null=True)
    zoning = models.TextField(null=True)
    longitude = models.FloatField(null=True)
    latitude = models.FloatField(null=True)
    location = models.JSONField(null=True)

    class Meta:
        db_table = "Secondary Suites"
        verbose_name_plural = "Secondary suites"


class CityHistoric(MunicipalRecord):
    pass


class CityHistoricData(models.Model):
    atlas_record = models.OneToOneField(CityHistoric, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    building_address = models.TextField(null=True)
    construction_completion_year = models.TextField(null=True)
    name_of_historic_resource = models.TextField(null=True)
    neighbourhood = models.TextField(null=True)
    warning_type_1 = models.TextField(null=True)
    warning_type_2 = models.TextField(null=True)
    warning_type_3 = models.TextField(null=True)
    zoning_id = models.TextField(null=True)
    zoning_descr = models.TextField(null=True)
    ward_name = models.TextField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    location = models.JSONField(null=True)
    geometry_point = models.JSONField(null=True)

    class Meta:
        db_table = "Historic Resources"
        verbose_name_plural = "Historic resources"


class CityAssessment(MunicipalRecord):
    pass


class CityAssessmentData(models.Model):
    atlas_record = models.OneToOneField(CityAssessment, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    account_number = models.TextField(null=True)
    suite = models.TextField(null=True)
    house_number = models.TextField(null=True)
    street_name = models.TextField(null=True)
    neighbourhood_id = models.BigIntegerField(null=True)
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    ward = models.TextField(null=True)
    assessed_value = models.FloatField(null=True)
    tax_class = models.TextField(null=True)
    garage = models.TextField(null=True)
    mill_class_1 = models.TextField(null=True)
    mill_class_2 = models.TextField(null=True)
    mill_class_3 = models.TextField(null=True)
    tax_class_pct_1 = models.FloatField(null=True)
    tax_class_pct_2 = models.FloatField(null=True)
    tax_class_pct_3 = models.FloatField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    point_location = models.JSONField(null=True)

    class Meta:
        db_table = "Property Assessments"
        verbose_name_plural = "Property assessments"


class CityProperty(MunicipalRecord):
    pass


class CityPropertyData(models.Model):
    atlas_record = models.OneToOneField(CityProperty, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    account_number = models.TextField(null=True)
    suite = models.TextField(null=True)
    house_number = models.TextField(null=True)
    street_name = models.TextField(null=True)
    legal_description = models.TextField(null=True)
    zoning = models.TextField(null=True)
    lot_size = models.FloatField(null=True)
    total_gross_area = models.TextField(null=True)
    year_built = models.BigIntegerField(null=True)
    garage = models.BooleanField(null=True)
    neighbourhood_id = models.BigIntegerField(null=True)
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    ward = models.TextField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    point_location = models.JSONField(null=True)

    class Meta:
        db_table = "Property Information"
        verbose_name_plural = "Property information"


class CityRenewal(MunicipalRecord):
    pass


class CityRenewalData(models.Model):
    atlas_record = models.OneToOneField(CityRenewal, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    type = models.TextField(null=True)
    construction_year_start = models.TextField(null=True)
    construction_year_end = models.TextField(null=True)
    city_geometry = models.JSONField(null=True, db_column="geometry")

    class Meta:
        db_table = "Neighbourhood & Alley Renewal"
        verbose_name_plural = "Neighbourhood & alley renewal"


class CityRequest(MunicipalRecord):
    pass


class CityRequestData(models.Model):
    atlas_record = models.OneToOneField(CityRequest, on_delete=models.DO_NOTHING, primary_key=True,
                                  db_column="atlas_id", related_name="city_data")
    row_id = models.TextField(null=True)
    date_closed = models.DateTimeField(null=True)
    date_created = models.DateTimeField(null=True)
    year = models.BigIntegerField(null=True)
    month_number = models.BigIntegerField(null=True)
    month = models.TextField(null=True)
    request_status = models.TextField(null=True)
    status_detail = models.TextField(null=True)
    service_category = models.TextField(null=True)
    service_description = models.TextField(null=True)
    interaction_channel = models.TextField(null=True)
    service_area = models.TextField(null=True)
    referral_type = models.TextField(null=True)
    neighbourhood_id = models.BigIntegerField(null=True)
    city_neighbourhood = models.TextField(null=True, db_column="neighbourhood")
    ward = models.TextField(null=True)
    service_category_service_area = models.TextField(null=True)
    service_area_service_category = models.TextField(null=True)
    service_area_service_description = models.TextField(null=True)
    nbhd_latitude = models.FloatField(null=True)
    nbhd_longitude = models.FloatField(null=True)
    nbhd_location = models.JSONField(null=True)
    ward_latitude = models.FloatField(null=True)
    ward_longitude = models.FloatField(null=True)
    ward_location = models.JSONField(null=True)
    count = models.BigIntegerField(null=True)

    class Meta:
        db_table = "311 Requests"
        verbose_name_plural = "311 requests"


class CityHistoricalAssessment(MunicipalRecord):
    class Meta(MunicipalRecord.Meta):
        indexes = []


class CityHistoricalAssessmentData(models.Model):
    atlas_record = models.OneToOneField(
        CityHistoricalAssessment, on_delete=models.DO_NOTHING, primary_key=True,
        db_column="atlas_id", related_name="city_data",
    )
    account_number = models.TextField(null=True)
    assessment_year = models.BigIntegerField(null=True)
    suite = models.TextField(null=True)
    house_number = models.TextField(null=True)
    street_name = models.TextField(null=True)
    legal_description = models.TextField(null=True)
    latitude = models.FloatField(null=True)
    longitude = models.FloatField(null=True)
    point_location = models.JSONField(null=True)
    neighbourhood_name = models.TextField(null=True)
    year_built = models.BigIntegerField(null=True)
    garage = models.TextField(null=True)
    zoning = models.TextField(null=True)
    lot_size = models.FloatField(null=True)
    assessed_value = models.FloatField(null=True)
    mill_class_1 = models.TextField(null=True)
    tax_class_pct_1 = models.TextField(null=True)
    mill_class_2 = models.TextField(null=True)
    tax_class_pct_2 = models.TextField(null=True)
    mill_class_3 = models.TextField(null=True)
    tax_class_pct_3 = models.TextField(null=True)

    class Meta:
        db_table = "Property Assessment Data (Historical)"
        verbose_name_plural = "Historical property assessments"
        indexes = [
            models.Index(fields=["account_number", "assessment_year"], name="city_history_account_year"),
            models.Index(fields=["neighbourhood_name", "assessment_year"], name="city_history_area_year"),
        ]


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


class RosterImport(models.Model):
    imported_at = models.DateTimeField(auto_now_add=True)
    imported_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    created_users = models.PositiveIntegerField(default=0)
    existing_users = models.PositiveIntegerField(default=0)
    skipped_rows = models.PositiveIntegerField(default=0)
    administrator_ids = models.JSONField(default=list)


class PortalLoginEvent(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="portal_login_events")
    action = models.CharField(max_length=12, choices=(("login", "Signed in"), ("logout", "Signed out")))
    occurred_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("-occurred_at", "-pk")


class NavigationVisibility(models.Model):
    hidden_paths = models.JSONField(default=list)
    updated_at = models.DateTimeField(auto_now=True)
