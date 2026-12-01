from django.contrib.admin.apps import AdminConfig


class AtlasAdminConfig(AdminConfig):
    default_site = "apps.content.admin_site.AtlasAdminSite"
