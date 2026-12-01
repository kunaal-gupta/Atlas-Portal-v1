from django.apps import AppConfig


class ContentConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.content"
    verbose_name = "Portal content"
    def ready(self):
        from . import login_activity  # noqa: F401
