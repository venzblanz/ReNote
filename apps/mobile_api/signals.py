from django.db.models.signals import post_delete
from django.dispatch import receiver
from apps.user_library_log.models import UserLibraryLog, LibraryFolder, FolderItem
from .models import SyncTombstone


def _record_tombstone(user_id: int | None, entity_type: str, entity_id: int | None):
    if not user_id or not entity_id:
        return
    try:
        SyncTombstone.objects.create(
            user_id=user_id,
            entity_type=entity_type,
            entity_id=entity_id,
        )
    except Exception:
        # Never block cascading User deletes when the parent user row is being removed.
        pass


@receiver(post_delete, sender=UserLibraryLog)
def record_log_tombstone(sender, instance, **kwargs):
    _record_tombstone(instance.user_id, SyncTombstone.ENTITY_LOG, instance.pk)


@receiver(post_delete, sender=LibraryFolder)
def record_folder_tombstone(sender, instance, **kwargs):
    _record_tombstone(instance.user_id, SyncTombstone.ENTITY_FOLDER, instance.pk)


@receiver(post_delete, sender=FolderItem)
def record_folder_item_tombstone(sender, instance, **kwargs):
    user_id = None
    try:
        user_id = instance.folder.user_id
    except Exception:
        user_id = None
    _record_tombstone(user_id, SyncTombstone.ENTITY_FOLDER_ITEM, instance.pk)
