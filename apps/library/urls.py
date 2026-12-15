from django.urls import path
from . import folder_share_views, import_export_views, oauth_sync, views

app_name = "library"

urlpatterns = [
    path("", views.library_view, name="list"),
    path("add/", views.add_title_view, name="add"),
    path("preview/", views.media_preview_view, name="preview"),
    path("save/", views.save_title_view, name="save"),
    path("notifications/", import_export_views.notifications_feed_view, name="notifications"),
    path("notifications/all/", import_export_views.notifications_page_view, name="notifications_page"),
    path("suggestions/", import_export_views.suggestions_view, name="suggestions"),
    path("import-export/", import_export_views.import_export_view, name="import_export"),
    path("import-history/", import_export_views.import_history_view, name="import_history"),
    path("import-history/<int:job_id>/", import_export_views.import_history_detail_view, name="import_history_detail"),
    path("import/start/", import_export_views.import_start_view, name="import_start"),
    path("import/active/", import_export_views.import_active_view, name="import_active"),
    path("import/jobs/<int:job_id>/", import_export_views.import_job_detail_view, name="import_job_detail"),
    path("import/jobs/<int:job_id>/cancel/", import_export_views.import_job_cancel_view, name="import_job_cancel"),
    path("import/jobs/<int:job_id>/undo/", import_export_views.import_job_undo_view, name="import_job_undo"),
    path("sync/mal/connect/", oauth_sync.mal_oauth_connect_view, name="mal_oauth_connect"),
    path("sync/mal/callback/", oauth_sync.mal_oauth_callback_view, name="mal_oauth_callback"),
    path("sync/anilist/connect/", oauth_sync.anilist_oauth_connect_view, name="anilist_oauth_connect"),
    path("sync/anilist/callback/", oauth_sync.anilist_oauth_callback_view, name="anilist_oauth_callback"),
    path("export/", import_export_views.library_export_view, name="export"),
    path("media/<int:media_id>/", views.media_detail_view, name="detail"),
    path("media/<int:media_id>/log/", views.update_library_log_view, name="update_log"),
    path("folders/", views.folder_list_view, name="folder_list"),
    path("folders/<int:folder_id>/", views.folder_detail_view, name="folder_detail"),
    path("folders/<int:folder_id>/update/", folder_share_views.folder_update_view, name="folder_update"),
    path("folders/<int:folder_id>/delete/", views.folder_delete_view, name="folder_delete"),
    path("folders/<int:folder_id>/items/add/", views.folder_add_items_view, name="folder_add_items"),
    path("folders/<int:folder_id>/items/remove/", views.folder_remove_items_view, name="folder_remove_items"),
    path("folders/<int:folder_id>/import/", import_export_views.folder_import_start_view, name="folder_import_start"),
]
