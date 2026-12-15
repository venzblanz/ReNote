from django.urls import path
from . import views

app_name = 'mobile_api'

urlpatterns = [
    path('health/', views.health_view, name='health'),
    path('auth/login/', views.auth_login_view, name='auth_login'),
    path('auth/register/', views.auth_register_view, name='auth_register'),
    path('auth/logout/', views.auth_logout_view, name='auth_logout'),
    path('auth/password-reset/', views.auth_password_reset_view, name='auth_password_reset'),
    path('auth/me/', views.auth_me_view, name='auth_me'),
    path('sync/', views.delta_sync_view, name='delta_sync'),
    path('catalog/search/', views.catalog_search_view, name='catalog_search'),
    path('catalog/suggestions/', views.catalog_suggestions_view, name='catalog_suggestions'),
    path('catalog/watch-links/<int:media_id>/', views.watch_links_view, name='watch_links'),
    path('catalog/save/', views.catalog_save_view, name='catalog_save'),
    path('incognito/', views.incognito_view, name='incognito'),
    path('notifications/', views.notifications_view, name='notifications'),
    path('imports/jobs/', views.import_jobs_list_view, name='import_jobs_list'),
    path('imports/jobs/<int:job_id>/', views.import_job_detail_view, name='import_job_detail'),
    path('imports/jobs/<int:job_id>/cancel/', views.import_job_cancel_view, name='import_job_cancel'),
    path('imports/jobs/<int:job_id>/undo/', views.import_job_undo_view, name='import_job_undo'),
    path('imports/start/', views.import_start_view, name='import_start'),
    path('folders/<int:folder_id>/import/', views.folder_import_start_view, name='folder_import_start'),
    path('export/', views.export_library_view, name='export_library'),
    path('account/deactivate/', views.account_deactivate_view, name='account_deactivate'),
    path('account/delete/', views.account_delete_view, name='account_delete'),
    path('public/profile/<str:username>/', views.public_profile_view, name='public_profile'),
    path('public/folder/<str:token>/', views.public_shared_folder_view, name='public_shared_folder'),
    path('public/folder/<str:token>/export/', views.public_shared_folder_export_view, name='public_shared_folder_export'),
]
