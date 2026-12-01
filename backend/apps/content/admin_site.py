from django import forms
from django.contrib.admin import AdminSite
from django.contrib.admin.models import LogEntry
from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied, ValidationError
from django.db.models import Count, Q
from django.shortcuts import redirect, render
from django.urls import path, reverse

from .admin_access import is_atlas_admin, is_atlas_owner
from .models import MunicipalImportRun, MunicipalSnapshot, NavigationVisibility, PortalAccess, PortalLoginEvent, RosterImport, SupportRequest, TrainingProgress, WorkspaceEntry
from .municipal_sources import DATASETS
from .roster import import_roster, read_roster

PORTAL_MENUS = {
    "The Numbers": ("the-numbers", ("market", "market/city-intelligence", "agent", "firm", "calculators")),
    "Training": ("training", ("new-agent", "new-construction", "on-going")),
    "Resources": ("resources", ("trade-partners", "condo", "general", "tips", "news-and-events", "calendar")),
    "Marketing": ("marketing", ("logos", "brand-book-summary", "templates", "canva-link")),
    "Neighbourhoods": ("neighbourhoods", ("intelligence", "hoodq", "schools-shopping-hospitals")),
    "Compliance": ("compliance", ("brokerage-manual", "fintrac", "tips", "other")),
}


class NavigationForm(forms.Form):
    hidden_paths = forms.MultipleChoiceField(
        label="Hide from the navigation",
        required=False,
        widget=forms.CheckboxSelectMultiple,
        choices=[
            (label, [(f"/{section}/", f"Entire {label} tab"), *[
                (f"/{section}/{page}/", page.rsplit("/", 1)[-1].replace("-", " ").capitalize()) for page in pages
            ]])
            for label, (section, pages) in PORTAL_MENUS.items()
        ],
    )


class RosterForm(forms.Form):
    workbook = forms.FileField(label="Roster workbook", widget=forms.ClearableFileInput(attrs={"accept": ".xlsx"}))


class AtlasAdminSite(AdminSite):
    site_header = "Atlas Administration"
    site_title = "Atlas Admin"
    index_title = "Operations dashboard"
    index_template = "admin/atlas_dashboard.html"
    login_template = "admin/atlas_login.html"

    def has_permission(self, request):
        return super().has_permission(request) and is_atlas_admin(request.user)

    def get_urls(self):
        return [
            path("roster-upload/", self.admin_view(self.roster_upload), name="roster_upload"),
            path("navigation-visibility/", self.admin_view(self.navigation_visibility), name="navigation_visibility"),
        ] + super().get_urls()

    def get_app_list(self, request, app_label=None):
        apps = super().get_app_list(request, app_label)
        if app_label:
            return apps
        municipal_models = {source.source_table._meta.object_name for source in DATASETS.values()}
        municipal_models.update(("MunicipalSnapshot", "MunicipalImportRun"))
        access_models = {"PortalAccess", "LoginCode", "PortalLoginEvent", "RosterImport"}
        grouped = []
        for app in apps:
            if app["app_label"] != "content":
                grouped.append(app)
                continue
            for name, label, names in (
                ("Municipal data", "municipal-data", municipal_models),
                ("Users and activity", "users-and-activity", access_models),
                ("Portal modules", "portal-modules", None),
            ):
                models = [model for model in app["models"] if (
                    model["object_name"] in names if names is not None else
                    model["object_name"] not in municipal_models | access_models
                )]
                if models:
                    grouped.append({**app, "name": name, "app_label": label, "models": models})
        return grouped

    def index(self, request, extra_context=None):
        users = get_user_model().objects
        snapshot_counts = MunicipalSnapshot.objects.aggregate(
            published=Count("pk", filter=Q(generation__isnull=False)),
            importing=Count("pk", filter=Q(import_token__isnull=False)),
        )
        context = {
            "owner_controls": is_atlas_owner(request.user),
            "user_counts": users.aggregate(
                total=Count("pk"), never_signed_in=Count("pk", filter=Q(last_login=None)),
                disabled=Count("pk", filter=Q(is_active=False) | Q(portal_access__is_enabled=False, is_superuser=False)),
                enabled=Count("pk", filter=Q(is_active=True) & (Q(is_superuser=True) | Q(portal_access__is_enabled=True))),
            ),
            "snapshot_counts": snapshot_counts,
            "unresolved_support": SupportRequest.objects.exclude(status=SupportRequest.Status.RESOLVED).count(),
            "completed_training": TrainingProgress.objects.filter(completed=True).count(),
            "login_events": PortalLoginEvent.objects.select_related("user")[:10],
            "municipal_runs": MunicipalImportRun.objects.order_by("-started_at")[:8],
            "admin_changes": LogEntry.objects.select_related("user", "content_type").order_by("-action_time")[:8],
            "workspace_activity": WorkspaceEntry.objects.filter(accessed_at__isnull=False)
                .select_related("user").order_by("-accessed_at")[:8],
            "last_roster": RosterImport.objects.order_by("-imported_at").first(),
            "roster_result": request.session.pop("atlas_roster_result", None),
            **(extra_context or {}),
        }
        return super().index(request, context)

    def roster_upload(self, request):
        form = RosterForm(request.POST or None, request.FILES or None)
        if request.method == "POST" and form.is_valid():
            try:
                members, skipped = read_roster(form.cleaned_data["workbook"])
                result = import_roster(members, skipped, request.user)
            except ValidationError as error:
                form.add_error("workbook", error)
            else:
                request.session["atlas_roster_result"] = {
                    "created": result.created_users, "existing": result.existing_users, "skipped": result.skipped_rows,
                }
                return redirect(reverse("admin:index"))
        return render(request, "admin/atlas_settings_form.html", {
            **self.each_context(request), "title": "Upload roster", "form": form, "accepts_files": True,
            "description": "Use the Roster tab with Name in column A and Email in column C. After import, only the two approved roster accounts can access Admin. New administrators sign in through the portal using their email.",
            "submit_label": "Import roster",
        })

    def navigation_visibility(self, request):
        if not is_atlas_owner(request.user):
            raise PermissionDenied
        state = NavigationVisibility.objects.filter(pk=1).first()
        form = NavigationForm(request.POST if request.method == "POST" else None,
                              initial={"hidden_paths": state.hidden_paths if state else []})
        if request.method == "POST" and form.is_valid():
            NavigationVisibility.objects.update_or_create(pk=1, defaults={"hidden_paths": form.cleaned_data["hidden_paths"]})
            return redirect(reverse("admin:index"))
        return render(request, "admin/atlas_settings_form.html", {
            **self.each_context(request), "title": "Menu visibility", "form": form,
            "description": "Check the tabs or individual pages you want to hide from the portal navigation.",
            "submit_label": "Save menu visibility",
        })
