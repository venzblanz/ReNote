import secrets
from django.db import models
from apps.accounts.models import User
from apps.media_catalog.models import Media

class UserLibraryLog(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    media = models.ForeignKey(Media, on_delete=models.CASCADE)
    personal_rate = models.SmallIntegerField(null=True, blank=True)
    status = models.CharField(max_length=20)
    rewatch_count = models.IntegerField(default=0)
    media_note = models.TextField(blank=True)
    is_favorite = models.BooleanField(default=False)
    is_secret = models.BooleanField(default=False)
    date_added = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)
    is_deleted = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['user', 'media'], name='unique_user_media')
        ]
        indexes = [
            models.Index(fields=['user', '-date_added'], name='ull_user_date_idx'),
            models.Index(fields=['user', 'status'], name='ull_user_status_idx'),
            models.Index(fields=['user', 'is_favorite'], name='ull_user_fav_idx'),
            models.Index(fields=['user', 'is_secret', '-date_added'], name='ull_user_secret_idx'),
        ]

    def __str__(self):
        return f"{self.user.username} — {self.media.media_title}"

class LibraryFolder(models.Model):
    VISIBILITY_PRIVATE = 'private'
    VISIBILITY_UNLISTED = 'unlisted'
    VISIBILITY_PUBLIC = 'public'
    VISIBILITY_CHOICES = [
        (VISIBILITY_PRIVATE, 'Private'),
        (VISIBILITY_UNLISTED, 'Unlisted'),
        (VISIBILITY_PUBLIC, 'Public'),
    ]

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='folders')
    name = models.CharField(max_length=60)
    description = models.CharField(max_length=200, blank=True)
    visibility = models.CharField(max_length=12, choices=VISIBILITY_CHOICES, default=VISIBILITY_PRIVATE)
    share_token = models.CharField(max_length=48, blank=True, default='', db_index=True)
    is_secret = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)
    is_deleted = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['user', 'name', 'is_secret'],
                condition=models.Q(is_deleted=False),
                name='uniq_active_folder_user_name_secret',
            )
        ]
        indexes = [
            models.Index(fields=['user', '-created_at'], name='lf_user_created_idx'),
            models.Index(fields=['user', 'is_secret', '-created_at'], name='lf_user_secret_idx'),
        ]
        ordering = ['name']

    def ensure_share_token(self):
        if not self.share_token:
            self.share_token = secrets.token_urlsafe(18)
            self.save(update_fields=['share_token', 'updated_at'])
        return self.share_token

    def __str__(self):
        return f"{self.user.username} — {self.name}"


class FolderItem(models.Model):
    folder = models.ForeignKey(LibraryFolder, on_delete=models.CASCADE, related_name='items')
    library_log = models.ForeignKey(UserLibraryLog, on_delete=models.CASCADE, related_name='folder_items')
    added_at = models.DateTimeField(auto_now_add=True)

    updated_at = models.DateTimeField(auto_now=True)
    is_deleted = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['folder', 'library_log'], name='unique_folder_item')
        ]
        indexes = [
            models.Index(fields=['folder', '-added_at'], name='fi_folder_added_idx'),
        ]
        ordering = ['-added_at']

    def __str__(self):
        return f"{self.folder.name} — {self.library_log.media.media_title}"


class ImportJob(models.Model):
    STATUS_QUEUED = 'queued'
    STATUS_RUNNING = 'running'
    STATUS_COMPLETED = 'completed'
    STATUS_FAILED = 'failed'
    STATUS_CANCELLED = 'cancelled'
    STATUS_UNDONE = 'undone'

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='import_jobs')
    source = models.CharField(max_length=24)  # notes, txt, csv, tmdb_csv, anilist, anilist_oauth, mal_xml, mal_oauth
    media_type = models.CharField(max_length=16, default='anime')
    status = models.CharField(max_length=16, default=STATUS_QUEUED)
    total_items = models.IntegerField(default=0)
    processed_items = models.IntegerField(default=0)
    added_items = models.IntegerField(default=0)
    skipped_items = models.IntegerField(default=0)
    failed_items = models.IntegerField(default=0)
    current_label = models.CharField(max_length=180, blank=True, default='')
    unresolved_titles = models.JSONField(default=list, blank=True)
    added_log_ids = models.JSONField(default=list, blank=True)
    added_items_snapshot = models.JSONField(default=list, blank=True)
    skipped_items_snapshot = models.JSONField(default=list, blank=True)
    error_message = models.CharField(max_length=255, blank=True, default='')
    is_secret = models.BooleanField(default=False)
    undone_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=['user', '-created_at'], name='ij_user_created_idx'),
            models.Index(fields=['user', 'status'], name='ij_user_status_idx'),
        ]
        ordering = ['-created_at']

    def __str__(self):
        return f"ImportJob #{self.pk} ({self.source}) - {self.status}"