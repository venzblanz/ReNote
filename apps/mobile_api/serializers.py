from apps.user_profile.models import Profile, DEFAULT_AVATAR, AVAILABLE_AVATARS
from apps.user_settings.models import UserSettings


def iso(dt) -> str | None:
    if not dt:
        return None
    return dt.isoformat()


def serialize_user(user) -> dict:
    return {
        'id': user.pk,
        'username': user.username,
        'email': user.email,
        'date_joined': iso(user.date_joined),
        'is_staff': bool(user.is_staff),
    }


def serialize_profile(profile: Profile) -> dict:
    return {
        'user_id': profile.user_id,
        'username': profile.user.username,
        'profile_name': profile.profile_name or profile.user.username,
        'bio': profile.bio or '',
        'profile_image': profile.profile_image or DEFAULT_AVATAR,
        'is_public': bool(profile.is_public),
        'share_token': profile.share_token or '',
        'updated_at': iso(profile.updated_at),
        'available_avatars': list(AVAILABLE_AVATARS),
    }


def serialize_settings(settings_obj: UserSettings, *, incognito_unlocked: bool = False) -> dict:
    return {
        'dark_mode': bool(settings_obj.dark_mode),
        'email_notification': bool(settings_obj.email_notification),
        'has_secret_pin': bool(settings_obj.secret_pin_hash),
        'incognito_unlocked': bool(incognito_unlocked),
        'updated_at': iso(settings_obj.updated_at),
    }


def serialize_media(media) -> dict:
    return {
        'id': media.pk,
        'external_id': media.external_id,
        'media_type': media.media_type,
        'media_title': media.media_title,
        'media_description': media.media_description or '',
        'media_image': media.media_image or '',
        'media_release_date': media.media_release_date.isoformat() if media.media_release_date else None,
        'media_rate': float(media.media_rate) if media.media_rate is not None else None,
        'genre': list(media.genre or []),
    }


def serialize_log(log) -> dict:
    return {
        'id': log.pk,
        'media_id': log.media_id,
        'personal_rate': log.personal_rate,
        'status': log.status,
        'rewatch_count': log.rewatch_count,
        'media_note': log.media_note or '',
        'is_favorite': bool(log.is_favorite),
        'is_secret': bool(log.is_secret),
        'date_added': iso(log.date_added),
        'updated_at': iso(log.updated_at),
        'is_deleted': bool(log.is_deleted),
    }


def serialize_folder(folder) -> dict:
    return {
        'id': folder.pk,
        'name': folder.name,
        'description': folder.description or '',
        'visibility': folder.visibility,
        'share_token': folder.share_token or '',
        'is_secret': bool(folder.is_secret),
        'created_at': iso(folder.created_at),
        'updated_at': iso(folder.updated_at),
        'is_deleted': bool(folder.is_deleted),
    }


def serialize_folder_item(item) -> dict:
    return {
        'id': item.pk,
        'folder_id': item.folder_id,
        'library_log_id': item.library_log_id,
        'added_at': iso(item.added_at),
        'updated_at': iso(item.updated_at),
        'is_deleted': bool(item.is_deleted),
    }


def serialize_import_job(job) -> dict:
    folder_name = ''
    folder_id = None
    if job.source == 'folder_import':
        # Extract folder metadata from added/skipped snapshot or current_label if available
        for snap in (job.added_items_snapshot or []):
            if isinstance(snap, dict) and snap.get('folder_id'):
                folder_id = snap.get('folder_id')
                folder_name = snap.get('folder_name') or ''
                break
        if not folder_name and job.current_label:
            label = job.current_label
            if '→' in label:
                folder_name = label.split('→', 1)[1].strip()
    return {
        'id': job.pk,
        'source': job.source,
        'media_type': job.media_type,
        'status': job.status,
        'total_items': job.total_items,
        'processed_items': job.processed_items,
        'added_items': job.added_items,
        'skipped_items': job.skipped_items,
        'failed_items': job.failed_items,
        'current_label': job.current_label or '',
        'folder_id': folder_id,
        'folder_name': folder_name,
        'unresolved_titles': list(job.unresolved_titles or []),
        'added_items_snapshot': list(job.added_items_snapshot or []),
        'skipped_items_snapshot': list(job.skipped_items_snapshot or []),
        'error_message': job.error_message or '',
        'is_secret': bool(job.is_secret),
        'undone_at': iso(job.undone_at),
        'created_at': iso(job.created_at),
        'updated_at': iso(job.updated_at),
    }
