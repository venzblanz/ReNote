from django.apps import AppConfig


class MobileApiConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.mobile_api'
    verbose_name = 'Mobile API & Delta Sync'

    def ready(self):
        from . import signals  # noqa: F401
