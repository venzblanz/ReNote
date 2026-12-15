from django.urls import path
from . import views
from . import share_views

app_name = "user_profile"

urlpatterns = [
    path("", views.profile_view, name="profile"),
    path("share/", share_views.profile_share_settings_view, name="share_settings"),
    path("qr.png", share_views.owner_profile_qr_png_view, name="qr_png"),
]