import hashlib
import secrets
from datetime import timedelta
from django.db import models
from django.utils import timezone
from apps.accounts.models import User


class MobileAuthToken(models.Model):
    """Per-device SHA-256 hashed Bearer token for Android & iOS mobile clients."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='mobile_tokens')
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    device_name = models.CharField(max_length=120, blank=True, default='')
    platform = models.CharField(max_length=24, blank=True, default='mobile')  # android | ios | mobile
    incognito_unlocked_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(auto_now=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=['user', 'revoked_at'], name='mat_user_revoked_idx'),
        ]

    @staticmethod
    def hash_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()

    @classmethod
    def issue(cls, user: User, *, device_name: str = '', platform: str = 'mobile', days: int = 90):
        raw_token = f"rn_{secrets.token_urlsafe(36)}"
        token_obj = cls.objects.create(
            user=user,
            token_hash=cls.hash_token(raw_token),
            device_name=(device_name or '')[:120],
            platform=(platform or 'mobile')[:24].lower(),
            expires_at=timezone.now() + timedelta(days=days),
        )
        return raw_token, token_obj

    def is_valid(self) -> bool:
        if self.revoked_at is not None:
            return False
        if self.expires_at and self.expires_at <= timezone.now():
            return False
        return bool(self.user and self.user.is_active)

    def is_incognito_unlocked(self) -> bool:
        return bool(
            self.incognito_unlocked_until
            and self.incognito_unlocked_until > timezone.now()
        )


class SyncTombstone(models.Model):
    """Tracks hard-deleted entities per user so offline mobile SQLite clients remove them."""

    ENTITY_LOG = 'log'
    ENTITY_FOLDER = 'folder'
    ENTITY_FOLDER_ITEM = 'folder_item'
    ENTITY_CHOICES = [
        (ENTITY_LOG, 'Library Log'),
        (ENTITY_FOLDER, 'Library Folder'),
        (ENTITY_FOLDER_ITEM, 'Folder Item'),
    ]

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='sync_tombstones')
    entity_type = models.CharField(max_length=24, choices=ENTITY_CHOICES)
    entity_id = models.IntegerField()
    deleted_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=['user', 'deleted_at'], name='st_user_deleted_idx'),
        ]
