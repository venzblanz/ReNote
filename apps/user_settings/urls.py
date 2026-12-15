from django.urls import path
from . import views
from apps.library.secret_mode import secret_mode_view

app_name = "user_settings"

urlpatterns = [
    path("", views.settings_view, name="settings"),
    path("sync/", views.sync_database_view, name="sync"),
    path("deactivate/", views.deactivate_account_view, name="deactivate"),
    path("delete/", views.delete_account_view, name="delete"),
    path("secret-mode/", secret_mode_view, name="secret_mode"),
]
