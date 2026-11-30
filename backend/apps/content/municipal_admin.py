from django.contrib import admin, messages
from django.db.models import OuterRef, Subquery
from django.utils import timezone
from django.urls import reverse
from django.utils.html import format_html

from .city_data import CityDataError, rows
from .models import MunicipalImportRun, MunicipalSnapshot
from .municipal_import import metadata_for
from .municipal_sources import DATASETS


@admin.register(MunicipalSnapshot)
class MunicipalSnapshotAdmin(admin.ModelAdmin):
    list_display = ("dataset_name", "cadence", "import_status", "last_attempt", "imported_at", "refresh_at", "rows", "geo_rows", "staged_progress", "city_link", "logs")
    search_fields = ("dataset",)
    actions = ("queue_refresh", "test_api")
    readonly_fields = ("dataset", "generation", "previous_generation", "imported_at", "refresh_at", "rows", "geo_rows", "metadata", "import_started_at", "staged_progress")
    fields = readonly_fields

    def get_queryset(self, request):
        attempts = MunicipalImportRun.objects.filter(dataset=OuterRef("dataset"), kind="Import").order_by("-started_at")
        return super().get_queryset(request).annotate(last_import_status=Subquery(attempts.values("status")[:1]))

    @admin.display(description="Last import")
    def last_attempt(self, obj):
        return obj.last_import_status or "Never run"

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.display(description="Dataset")
    def dataset_name(self, obj):
        return DATASETS[obj.dataset].label

    @admin.display(description="Schedule")
    def cadence(self, obj):
        return DATASETS[obj.dataset].schedule.capitalize()

    @admin.display(description="Status")
    def import_status(self, obj):
        if obj.import_token:
            return "Importing"
        if obj.refresh_at is None or obj.refresh_at <= timezone.now():
            return "Due"
        return "Available" if obj.generation else "Waiting for retry"

    @admin.display(description="Staged progress", empty_value="—")
    def staged_progress(self, obj):
        if obj.checkpoint:
            return f"{obj.checkpoint['rows']:,} / {obj.checkpoint['total']:,}"
        return None

    @admin.display(description="City source")
    def city_link(self, obj):
        return format_html('<a href="{}">Open dataset</a>', f"https://data.edmonton.ca/d/{DATASETS[obj.dataset].identifier}")

    @admin.display(description="Import logs")
    def logs(self, obj):
        url = reverse("admin:content_municipalimportrun_changelist")
        return format_html('<a href="{}?dataset__exact={}">View logs</a>', url, obj.dataset)

    @admin.action(description="Queue selected datasets for manual refresh")
    def queue_refresh(self, request, queryset):
        count = queryset.filter(import_token__isnull=True).update(refresh_at=timezone.now())
        self.message_user(request, f"{count} dataset(s) queued for the next scheduler run.", messages.SUCCESS)

    @admin.action(description="Test City API for selected dataset")
    def test_api(self, request, queryset):
        if queryset.count() != 1:
            self.message_user(request, "Select one dataset per connectivity test.", messages.ERROR)
            return
        obj = queryset.get()
        run = MunicipalImportRun.objects.create(dataset=obj.dataset, kind="API test")
        try:
            identifier = DATASETS[obj.dataset].identifier
            metadata = metadata_for(identifier)
            sample = rows(identifier, **{"$select": ":id", "$order": ":id", "$limit": 1})
        except Exception as error:
            run.status = "Failed"
            run.message = str(error)[:1000] if isinstance(error, CityDataError) else type(error).__name__
        else:
            run.status = "Succeeded"
            run.message = f"City returned metadata with {len(metadata['columns'])} columns and {len(sample)} sample rows."
        run.finished_at = timezone.now()
        run.save(update_fields=("finished_at", "status", "message"))
        self.message_user(request, run.message, messages.SUCCESS if run.status == "Succeeded" else messages.ERROR)


@admin.register(MunicipalImportRun)
class MunicipalImportRunAdmin(admin.ModelAdmin):
    list_display = ("dataset", "kind", "status", "started_at", "finished_at", "rows", "geo_rows", "message")
    list_filter = ("dataset", "kind", "status")
    readonly_fields = list_display

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False
