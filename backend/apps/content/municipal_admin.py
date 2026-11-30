import subprocess
import sys
from threading import Thread
from uuid import UUID

from django.conf import settings
from django.contrib import admin, messages
from django.core.exceptions import PermissionDenied
from django.db.models import JSONField, OuterRef, Q, Subquery, TextField
from django.http import HttpResponseNotAllowed, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.urls import path, reverse
from django.utils.html import format_html

from .city_data import CityDataError, rows
from .models import MunicipalImportRun, MunicipalSnapshot
from .municipal_import import claimable_imports, metadata_for, stop_import
from .municipal_sources import DATASETS
from .municipal_source_fields import MILL_CLASS_FIELDS, distinct_class_values, source_fields


@admin.register(MunicipalSnapshot)
class MunicipalSnapshotAdmin(admin.ModelAdmin):
    class Media:
        js = ("content/municipal_sync.js",)
        css = {"all": ("content/municipal_sync.css",)}

    def get_urls(self):
        return [
            path("sync-progress/", self.admin_site.admin_view(self.sync_progress), name="content_municipalsnapshot_progress"),
            path("<slug:dataset>/sync-now/", self.admin_site.admin_view(self.sync_now), name="content_municipalsnapshot_sync"),
            path("<slug:dataset>/stop-sync/", self.admin_site.admin_view(self.stop_sync), name="content_municipalsnapshot_stop"),
        ] + super().get_urls()

    def sync_now(self, request, dataset):
        if request.method != "POST":
            return HttpResponseNotAllowed(["POST"])
        if not self.has_change_permission(request):
            raise PermissionDenied
        snapshot = get_object_or_404(MunicipalSnapshot, dataset=dataset)
        now = timezone.now()
        queued = claimable_imports(dataset, now).update(refresh_at=now)
        if not queued:
            return JsonResponse({"message": "A sync is already starting or running."}, status=202)
        try:
            worker = subprocess.Popen(
                [sys.executable, str(settings.BASE_DIR / "manage.py"), "sync_municipal_data", "--dataset", snapshot.dataset],
                cwd=settings.BASE_DIR,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except OSError:
            return JsonResponse({"message": "Could not start the worker. The dataset is queued for the scheduler."}, status=503)
        Thread(target=worker.wait, daemon=True).start()
        return JsonResponse({"message": "Starting sync…"}, status=202)

    def stop_sync(self, request, dataset):
        if request.method != "POST":
            return HttpResponseNotAllowed(["POST"])
        if not self.has_change_permission(request):
            raise PermissionDenied
        get_object_or_404(MunicipalSnapshot, dataset=dataset)
        try:
            token = UUID(request.POST.get("token", ""))
        except ValueError:
            return JsonResponse({"message": "Missing or invalid import token."}, status=400)
        if not stop_import(dataset, token):
            return JsonResponse({"message": "This import is no longer running."}, status=409)
        return JsonResponse({"message": "Sync stopped. Staged progress was kept."})

    def sync_progress(self, request):
        if not self.has_view_or_change_permission(request):
            raise PermissionDenied
        datasets = {}
        for snapshot in self.get_queryset(request):
            checkpoint = snapshot.checkpoint
            running = bool(snapshot.import_token)
            datasets[snapshot.dataset] = {
                "status": self.import_status(snapshot),
                "attempt": snapshot.last_import_status,
                "running": running,
                "stop_token": snapshot.import_token if self.has_change_permission(request) else None,
                "published_rows": snapshot.rows,
                "published_geo_rows": snapshot.geo_rows,
                "copied": checkpoint.get("rows", 0 if running else snapshot.rows),
                "total": checkpoint.get("total", snapshot.rows if snapshot.generation and not running else None),
                "message": snapshot.last_import_message or "",
                "attempt_id": snapshot.last_import_id,
            }
        return JsonResponse(datasets)

    @admin.display(description="Manual sync")
    def sync_control(self, obj):
        return format_html(
            '<div class="municipal-sync" data-dataset="{}" data-progress="{}">'
            '<button type="button" class="button" data-sync="{}">Sync now</button>'
            '<button type="button" class="button" data-stop="{}" {}>Stop sync</button>'
            '<progress aria-label="{} import progress" hidden></progress>'
            '<span class="municipal-sync-count"></span><span class="municipal-sync-status" role="status"></span></div>',
            obj.dataset, reverse("admin:content_municipalsnapshot_progress"),
            reverse("admin:content_municipalsnapshot_sync", args=[obj.dataset]),
            reverse("admin:content_municipalsnapshot_stop", args=[obj.dataset]),
            "disabled" if obj.import_token else "hidden", DATASETS[obj.dataset].label,
        )

    list_display = ("dataset_name", "cadence", "import_status", "last_attempt", "imported_at", "refresh_at", "rows", "geo_rows", "sync_control", "city_link", "logs")
    search_fields = ("dataset",)
    actions = ("queue_refresh", "test_api")
    readonly_fields = ("dataset", "generation", "previous_generation", "imported_at", "refresh_at", "rows", "geo_rows", "metadata", "import_started_at", "staged_progress")
    fields = readonly_fields

    def get_queryset(self, request):
        attempts = MunicipalImportRun.objects.filter(dataset=OuterRef("dataset"), kind="Import").order_by("-started_at")
        queryset = super().get_queryset(request)
        return queryset.annotate(
            last_import_status=Subquery(attempts.values("status")[:1]),
            last_import_message=Subquery(attempts.values("message")[:1]),
            last_import_id=Subquery(attempts.values("pk")[:1]),
        )

    def get_list_display(self, request):
        if self.has_change_permission(request):
            return self.list_display
        return tuple("staged_progress" if column == "sync_control" else column for column in self.list_display)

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
        if obj.generation:
            return "Available"
        return "Cancelled" if getattr(obj, "last_import_status", None) == "Cancelled" else "Waiting for retry"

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


class MunicipalDatasetAdmin(admin.ModelAdmin):
    """Read-only inspection of published City source rows."""

    show_full_result_count = False
    list_per_page = 50
    ordering = ("pk",)

    def get_queryset(self, request):
        queryset = super().get_queryset(request)
        dataset = next(key for key, source in DATASETS.items() if source.source_table is self.model)
        generation = MunicipalSnapshot.objects.filter(dataset=dataset).values_list("generation", flat=True).first()
        return queryset.filter(atlas_record__generation=generation) if generation else queryset.none()

    def get_list_display(self, request):
        fields = [field.name for field in source_fields(self.model) if not isinstance(field, JSONField)]
        useful = ("city_address", "building_address", "name_of_historic_resource", "descriptive_name",
                  "house_number", "street_name", "city_neighbourhood", "neighbourhood_name",
                  "work_type", "permit_type", "construction_value", "assessed_value",
                  "issue_date", "permit_date", "city_status", "request_status")
        priority = [name for name in useful if name in fields]
        return ("pk", *priority, *(name for name in fields if name not in priority))[:9]

    def get_search_fields(self, request):
        return tuple(field.name for field in source_fields(self.model) if isinstance(field, TextField))

    def get_fields(self, request, obj=None):
        return ("pk", *(field.name for field in source_fields(self.model)))

    def get_readonly_fields(self, request, obj=None):
        return self.get_fields(request, obj)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class AssessmentClassFilter(admin.SimpleListFilter):
    template = "admin/content/assessment_class_filter.html"
    title = "Assessment class"
    parameter_name = "mill_class_1"

    fields = MILL_CLASS_FIELDS

    def lookups(self, request, model_admin):
        return [(value, value) for value in distinct_class_values(model_admin.get_queryset(request), self.fields)]

    def queryset(self, request, queryset):
        value = self.value()
        return queryset.filter(Q(*(Q(**{field: value}) for field in self.fields), _connector=Q.OR)) if value else queryset


class TaxClassFilter(AssessmentClassFilter):
    title = "Tax class"
    parameter_name = "tax_class"
    fields = ("tax_class",)


class MunicipalAssessmentAdmin(MunicipalDatasetAdmin):
    list_filter = (TaxClassFilter, AssessmentClassFilter)

    @admin.display(description="Tax class", ordering="tax_class")
    def assessment_tax_class(self, obj):
        return obj.tax_class

    @admin.display(description="Assessment class", ordering="mill_class_1")
    def assessment_mill_class(self, obj):
        return " · ".join(dict.fromkeys(value for field in MILL_CLASS_FIELDS if (value := getattr(obj, field)))) or None

    def get_list_display(self, request):
        columns = [column for column in super().get_list_display(request) if column not in ("tax_class", *MILL_CLASS_FIELDS)]
        return (*columns, "assessment_tax_class", "assessment_mill_class")


for key, dataset in DATASETS.items():
    admin.site.register(dataset.source_table, MunicipalAssessmentAdmin if key == "assessments" else MunicipalDatasetAdmin)
