from django.contrib.auth.signals import user_logged_in, user_logged_out
from django.dispatch import receiver

from .models import PortalLoginEvent


@receiver(user_logged_in)
def record_login(sender, user, **kwargs):
    PortalLoginEvent.objects.create(user=user, action="login")


@receiver(user_logged_out)
def record_logout(sender, user, **kwargs):
    if user and user.is_authenticated:
        PortalLoginEvent.objects.create(user=user, action="logout")
