"""
URL configuration for renote project.
"""

from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static
from django.views.generic import RedirectView
from django.contrib.staticfiles.storage import staticfiles_storage

from apps.register import views as register_views
from apps.home import views as home_views

from apps.user_profile.share_views import public_profile_view, public_profile_qr_png_view
from apps.library.folder_share_views import (
    shared_folder_export_view,
    shared_folder_qr_png_view,
    shared_folder_view,
)

urlpatterns = [
    path('admin/', admin.site.urls),
    path('favicon.ico', RedirectView.as_view(url=staticfiles_storage.url('favicon.ico')), name='favicon'),

    path('', include('apps.home.urls')),
    path('login/', include('apps.login.urls')),
    path('register/', include('apps.register.urls')),
    path('terms/', register_views.terms_view, name='terms'),
    path('privacy/', register_views.privacy_view, name='privacy'),
    path('profile/', include('apps.user_profile.urls')),
    path('u/<str:username>/', public_profile_view, name='public_profile'),
    path('u/<str:username>/qr.png', public_profile_qr_png_view, name='public_profile_qr'),
    path('s/folder/<str:token>/', shared_folder_view, name='shared_folder'),
    path('s/folder/<str:token>/qr.png', shared_folder_qr_png_view, name='shared_folder_qr'),
    path('s/folder/<str:token>/export/', shared_folder_export_view, name='shared_folder_export'),
    path('settings/', include('apps.user_settings.urls')),
    path('library/', include('apps.library.urls')),
    path('api/v1/', include('apps.mobile_api.urls')),

    # Uptime health probe & SEO crawlers
    path('healthz/', home_views.healthz_view, name='healthz'),
    path('robots.txt', home_views.robots_txt_view, name='robots_txt'),
    path('sitemap.xml', home_views.sitemap_xml_view, name='sitemap_xml'),
    path('.well-known/assetlinks.json', home_views.assetlinks_json_view, name='assetlinks_json'),
    path('.well-known/apple-app-site-association', home_views.apple_app_site_association_view, name='apple_app_site_association'),
]

if settings.DEBUG:
    urlpatterns += [
        path('404/', home_views.custom_404_view, name='preview_404'),
        path('500/', home_views.custom_500_view, name='preview_500'),
        path('403/', home_views.custom_403_view, name='preview_403'),
        path('400/', home_views.custom_400_view, name='preview_400'),
    ]
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)

# Production error handlers (activated when DEBUG = False)
handler404 = 'apps.home.views.custom_404_view'
handler500 = 'apps.home.views.custom_500_view'
handler403 = 'apps.home.views.custom_403_view'
handler400 = 'apps.home.views.custom_400_view'
