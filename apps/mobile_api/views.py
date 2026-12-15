import json
import logging
import re
from datetime import timedelta, timezone as dt_timezone
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from apps.accounts.models import User
from apps.library.api import (
    enrich_media_tags_if_sparse,
    search_media_page,
)
from apps.library.importer import (
    build_library_export,
    build_shared_folder_export,
    parse_csv_bytes,
    parse_json_import_bytes,
    parse_mal_xml_bytes,
    parse_markdown_text,
    parse_notes_lines,
    recover_stale_import_jobs,
    start_import_job,
    undo_import_job,
)
from apps.library.recommendations import get_suggested_titles
from apps.library.watch_links import get_legal_watch_links
from apps.login.forms import CustomPasswordResetForm
from apps.media_catalog.models import Media
from apps.user_library_log.models import FolderItem, ImportJob, LibraryFolder, UserLibraryLog
from apps.user_profile.models import AVAILABLE_AVATARS, DEFAULT_AVATAR, Profile
from apps.user_settings.models import UserSettings
from renote.security import is_rate_limited

from .auth import mobile_auth_optional, mobile_auth_required
from .models import MobileAuthToken, SyncTombstone
from .serializers import (
    iso,
    serialize_folder,
    serialize_folder_item,
    serialize_import_job,
    serialize_log,
    serialize_media,
    serialize_profile,
    serialize_settings,
    serialize_user,
)

logger = logging.getLogger(__name__)

VALID_MEDIA_TYPES = {'anime', 'manga', 'novel', 'movie', 'music'}
VALID_STATUSES = {
    'Watching', 'Reading', 'Listening',
    'Completed', 'On-Hold', 'Dropped',
    'Plan To Watch', 'Plan To Read', 'Plan To Listen',
}
VALID_VISIBILITIES = {
    LibraryFolder.VISIBILITY_PRIVATE,
    LibraryFolder.VISIBILITY_UNLISTED,
    LibraryFolder.VISIBILITY_PUBLIC,
}
USERNAME_RE = re.compile(r'^[A-Za-z0-9_.-]{3,30}$')
INCOGNITO_UNLOCK_MINUTES = 60


def _parse_json(request):
    if not request.body:
        return {}
    try:
        data = json.loads(request.body.decode('utf-8'))
        return data if isinstance(data, dict) else {}
    except (ValueError, UnicodeDecodeError):
        return None


def _ensure_user_scaffolding(user: User):
    profile, _ = Profile.objects.get_or_create(
        user=user,
        defaults={'profile_name': user.username, 'profile_image': DEFAULT_AVATAR},
    )
    profile.ensure_share_token()
    settings_obj, _ = UserSettings.objects.get_or_create(user=user)
    LibraryFolder.objects.get_or_create(
        user=user,
        name='Favorites',
        is_secret=False,
        is_deleted=False,
        defaults={
            'description': 'Your favorite titles across all formats.',
            'visibility': LibraryFolder.VISIBILITY_PRIVATE,
        },
    )
    return profile, settings_obj


def _default_status_for_type(media_type: str) -> str:
    if media_type in ('manga', 'novel'):
        return 'Plan To Read'
    if media_type == 'music':
        return 'Plan To Listen'
    return 'Plan To Watch'


# ---------------------------------------------------------------------------
# Health & Wake-Up
# ---------------------------------------------------------------------------
@csrf_exempt
@require_GET
def health_view(request):
    return JsonResponse({
        'status': 'ok',
        'version': getattr(settings, 'APP_VERSION', '3.0.0'),
        'server_time': iso(timezone.now()),
    })


# ---------------------------------------------------------------------------
# Authentication (Token-Based for Android & iOS)
# ---------------------------------------------------------------------------
@csrf_exempt
@require_POST
def auth_login_view(request):
    limited, _ = is_rate_limited(request, 'mobile_login', limit=15, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many login attempts. Please wait a few minutes.'}, status=429)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    username = (data.get('username') or '').strip()
    password = data.get('password') or ''
    device_name = (data.get('device_name') or '').strip()
    platform = (data.get('platform') or 'mobile').strip().lower()

    if not username or not password:
        return JsonResponse({'error': 'Username and password are required.'}, status=400)

    # Allow signing in with username or email (matching web convenience)
    auth_username = username
    if '@' in username:
        matched = User.objects.filter(email__iexact=username).first()
        if matched:
            auth_username = matched.username

    user = authenticate(request, username=auth_username, password=password)
    if not user:
        return JsonResponse({'error': 'Invalid username or password.'}, status=401)
    if not user.is_active:
        return JsonResponse({'error': 'This account is deactivated.'}, status=403)

    profile, settings_obj = _ensure_user_scaffolding(user)
    raw_token, token_obj = MobileAuthToken.issue(
        user,
        device_name=device_name,
        platform=platform,
    )
    return JsonResponse({
        'token': raw_token,
        'expires_at': iso(token_obj.expires_at),
        'user': serialize_user(user),
        'profile': serialize_profile(profile),
        'settings': serialize_settings(settings_obj, incognito_unlocked=False),
        'server_time': iso(timezone.now()),
    })


@csrf_exempt
@require_POST
def auth_register_view(request):
    limited, _ = is_rate_limited(request, 'mobile_register', limit=10, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many registration attempts. Please try again later.'}, status=429)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    username = (data.get('username') or '').strip()
    email = (data.get('email') or '').strip().lower()
    password = data.get('password') or ''
    device_name = (data.get('device_name') or '').strip()
    platform = (data.get('platform') or 'mobile').strip().lower()

    if not USERNAME_RE.match(username):
        return JsonResponse(
            {'error': 'Username must be 3–30 characters using letters, numbers, dots, hyphens, or underscores.'},
            status=400,
        )
    if not email or '@' not in email:
        return JsonResponse({'error': 'Please enter a valid email address.'}, status=400)
    if User.objects.filter(username__iexact=username).exists():
        return JsonResponse({'error': 'That username is already taken.'}, status=409)
    if User.objects.filter(email__iexact=email).exists():
        return JsonResponse({'error': 'An account with that email already exists.'}, status=409)

    try:
        validate_password(password)
    except ValidationError as exc:
        return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

    user = User.objects.create_user(username=username, email=email, password=password)
    profile, settings_obj = _ensure_user_scaffolding(user)
    raw_token, token_obj = MobileAuthToken.issue(
        user,
        device_name=device_name,
        platform=platform,
    )
    return JsonResponse({
        'token': raw_token,
        'expires_at': iso(token_obj.expires_at),
        'user': serialize_user(user),
        'profile': serialize_profile(profile),
        'settings': serialize_settings(settings_obj, incognito_unlocked=False),
        'server_time': iso(timezone.now()),
    }, status=201)


@mobile_auth_required
@require_POST
def auth_logout_view(request):
    token_obj = request.mobile_token
    if token_obj:
        token_obj.revoked_at = timezone.now()
        token_obj.incognito_unlocked_until = None
        token_obj.save(update_fields=['revoked_at', 'incognito_unlocked_until'])
    return JsonResponse({'success': True})


@csrf_exempt
@require_POST
def auth_password_reset_view(request):
    limited, _ = is_rate_limited(request, 'mobile_pw_reset', limit=5, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many password reset requests. Please wait a few minutes.'}, status=429)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    username = (data.get('username') or '').strip()
    if not username:
        return JsonResponse({'error': 'Please enter your username.'}, status=400)

    form = CustomPasswordResetForm(data={'username': username})
    if form.is_valid():
        try:
            form.save(
                request=request,
                use_https=request.is_secure(),
                email_template_name='login/password_reset_email.txt',
                html_email_template_name='login/password_reset_email.html',
                subject_template_name='login/password_reset_subject.txt',
            )
        except Exception:
            logger.exception('Mobile password reset email dispatch failed')

    # Always return generic message to avoid username enumeration
    return JsonResponse({
        'success': True,
        'message': 'If an account with that username exists, a password reset link has been sent to its linked email.',
    })


@mobile_auth_required
@require_GET
def auth_me_view(request):
    user = request.mobile_user
    profile, settings_obj = _ensure_user_scaffolding(user)
    return JsonResponse({
        'user': serialize_user(user),
        'profile': serialize_profile(profile),
        'settings': serialize_settings(
            settings_obj,
            incognito_unlocked=request.mobile_token.is_incognito_unlocked(),
        ),
        'server_time': iso(timezone.now()),
    })


# ---------------------------------------------------------------------------
# Local-First Delta Sync (Push Offline Mutations + Pull Changes Since Timestamp)
# ---------------------------------------------------------------------------
def _apply_mutation(
    user: User,
    token_obj: MobileAuthToken,
    mut: dict,
    id_map: dict,
    *,
    logs_cache: dict | None = None,
    fav_folders_cache: dict | None = None,
) -> dict:
    op = (mut.get('op') or '').strip()
    payload = mut.get('payload') or {}
    client_mut_id = mut.get('id')
    client_updated_at = parse_datetime(mut.get('updated_at') or '') if mut.get('updated_at') else None
    incognito_ok = token_obj.is_incognito_unlocked()

    def resolve_id(kind: str, raw_id):
        if raw_id is None:
            return None
        key = f"{kind}:{raw_id}"
        if key in id_map:
            return id_map[key]
        try:
            return int(raw_id)
        except (TypeError, ValueError):
            return None

    if op == 'upsert_log':
        log_id = resolve_id('log', payload.get('log_id'))
        media_id = resolve_id('media', payload.get('media_id'))
        log = None
        if log_id:
            if logs_cache is not None and log_id in logs_cache:
                log = logs_cache[log_id]
            else:
                log = UserLibraryLog.objects.filter(pk=log_id, user=user).first()
                if log and logs_cache is not None:
                    logs_cache[log.pk] = log
        elif media_id:
            log = UserLibraryLog.objects.filter(user=user, media_id=media_id).first()

        created_new_log = False
        if log is None:
            # Resolve or create Media from catalog payload if provided
            media = Media.objects.filter(pk=media_id).first() if media_id else None
            if media is None and payload.get('external_id') and payload.get('media_type'):
                mtype = str(payload.get('media_type')).lower()
                if mtype not in VALID_MEDIA_TYPES:
                    return {'id': client_mut_id, 'status': 'error', 'error': 'Invalid media type'}
                rel_date = parse_date(str(payload.get('media_release_date') or '')) if payload.get('media_release_date') else None
                rate_val = None
                if payload.get('media_rate') not in (None, ''):
                    try:
                        rate_val = Decimal(str(payload.get('media_rate'))).quantize(Decimal('0.1'))
                        if rate_val > Decimal('99.9'):
                            rate_val = (rate_val / Decimal('10')).quantize(Decimal('0.1'))
                        if rate_val > Decimal('99.9'):
                            rate_val = Decimal('99.9')
                        elif rate_val < Decimal('0.0'):
                            rate_val = Decimal('0.0')
                    except InvalidOperation:
                        rate_val = None
                clean_genres = [
                    str(g).strip()[:50]
                    for g in (payload.get('genre') or [])
                    if str(g).strip()
                ][:30]
                media, _ = Media.objects.get_or_create(
                    external_id=str(payload.get('external_id'))[:50],
                    media_type=mtype,
                    defaults={
                        'media_title': str(payload.get('media_title') or 'Untitled')[:255],
                        'media_description': str(payload.get('media_description') or ''),
                        'media_image': str(payload.get('media_image') or ''),
                        'media_release_date': rel_date,
                        'media_rate': rate_val,
                        'genre': clean_genres,
                    },
                )
            if media is None:
                return {'id': client_mut_id, 'status': 'error', 'error': 'Media not found'}

            want_secret = bool(payload.get('is_secret', False))
            if want_secret and not incognito_ok:
                return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}

            status_val = payload.get('status') or _default_status_for_type(media.media_type)
            if status_val not in VALID_STATUSES:
                status_val = _default_status_for_type(media.media_type)

            log, created_new_log = UserLibraryLog.objects.get_or_create(
                user=user,
                media=media,
                defaults={
                    'status': status_val,
                    'personal_rate': payload.get('personal_rate'),
                    'rewatch_count': max(0, int(payload.get('rewatch_count') or 0)),
                    'media_note': str(payload.get('media_note') or ''),
                    'is_favorite': bool(payload.get('is_favorite', False)),
                    'is_secret': want_secret,
                    'is_deleted': False,
                },
            )
            if logs_cache is not None:
                logs_cache[log.pk] = log
            if payload.get('client_log_id'):
                id_map[f"log:{payload['client_log_id']}"] = log.pk
            if payload.get('client_media_id'):
                id_map[f"media:{payload['client_media_id']}"] = media.pk
        else:
            if log.is_secret and not incognito_ok:
                return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
            if client_updated_at and log.updated_at and client_updated_at < log.updated_at:
                return {'id': client_mut_id, 'status': 'skipped_stale', 'server_id': log.pk}

            changed_fields = ['is_deleted', 'updated_at']
            if 'status' in payload and payload['status'] in VALID_STATUSES:
                log.status = payload['status']
                changed_fields.append('status')
            if 'personal_rate' in payload:
                pr = payload['personal_rate']
                log.personal_rate = int(pr) if pr in (1, 2, 3, 4, 5) else None
                changed_fields.append('personal_rate')
            if 'rewatch_count' in payload:
                try:
                    log.rewatch_count = max(0, min(999, int(payload['rewatch_count'])))
                    changed_fields.append('rewatch_count')
                except (TypeError, ValueError):
                    pass
            if 'media_note' in payload:
                log.media_note = str(payload['media_note'] or '')[:4000]
                changed_fields.append('media_note')
            if 'is_favorite' in payload:
                log.is_favorite = bool(payload['is_favorite'])
                changed_fields.append('is_favorite')
            if 'is_secret' in payload:
                target_secret = bool(payload['is_secret'])
                if target_secret and not incognito_ok:
                    return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
                log.is_secret = target_secret
                changed_fields.append('is_secret')
            log.is_deleted = False
            log.save(update_fields=changed_fields)

        # Only touch Favorites / Secret Favorites folder when favorite or secret status actually changed
        if ('is_favorite' in payload) or ('is_secret' in payload) or (created_new_log and log.is_favorite):
            fav_key = bool(log.is_secret)
            fav_folder = fav_folders_cache.get(fav_key) if fav_folders_cache is not None else None
            if fav_folder is None:
                fav_name = 'Secret Favorites' if fav_key else 'Favorites'
                fav_folder, _ = LibraryFolder.objects.get_or_create(
                    user=user,
                    name=fav_name,
                    is_secret=fav_key,
                    is_deleted=False,
                    defaults={'visibility': LibraryFolder.VISIBILITY_PRIVATE},
                )
                if fav_folders_cache is not None:
                    fav_folders_cache[fav_key] = fav_folder
            if log.is_favorite:
                FolderItem.objects.update_or_create(
                    folder=fav_folder,
                    library_log=log,
                    defaults={'is_deleted': False},
                )
            else:
                FolderItem.objects.filter(folder=fav_folder, library_log=log).delete()

        return {'id': client_mut_id, 'status': 'ok', 'server_id': log.pk, 'media_id': log.media_id}

    if op == 'delete_log':
        log_id = resolve_id('log', payload.get('log_id'))
        if log_id:
            log = UserLibraryLog.objects.filter(pk=log_id, user=user).first()
            if log:
                if log.is_secret and not incognito_ok:
                    return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
                log.delete()
        return {'id': client_mut_id, 'status': 'ok'}

    if op == 'create_folder':
        name = (payload.get('name') or '').strip()[:60]
        if not name:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Folder name required'}
        is_secret = bool(payload.get('is_secret', False))
        if is_secret and not incognito_ok:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
        vis = payload.get('visibility') or LibraryFolder.VISIBILITY_PRIVATE
        if vis not in VALID_VISIBILITIES or is_secret:
            vis = LibraryFolder.VISIBILITY_PRIVATE
        folder, _ = LibraryFolder.objects.get_or_create(
            user=user,
            name=name,
            is_secret=is_secret,
            is_deleted=False,
            defaults={
                'description': (payload.get('description') or '').strip()[:200],
                'visibility': vis,
            },
        )
        if vis != LibraryFolder.VISIBILITY_PRIVATE:
            folder.ensure_share_token()
        if payload.get('client_folder_id'):
            id_map[f"folder:{payload['client_folder_id']}"] = folder.pk
        return {'id': client_mut_id, 'status': 'ok', 'server_id': folder.pk}

    if op == 'update_folder':
        folder_id = resolve_id('folder', payload.get('folder_id'))
        folder = LibraryFolder.objects.filter(pk=folder_id, user=user, is_deleted=False).first()
        if not folder:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Folder not found'}
        if folder.is_secret and not incognito_ok:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
        if 'name' in payload and folder.name not in ('Favorites', 'Secret Favorites'):
            new_name = (payload.get('name') or '').strip()[:60]
            if new_name:
                folder.name = new_name
        if 'description' in payload:
            folder.description = (payload.get('description') or '').strip()[:200]
        if 'visibility' in payload and not folder.is_secret:
            vis = payload.get('visibility')
            if vis in VALID_VISIBILITIES:
                folder.visibility = vis
                if vis != LibraryFolder.VISIBILITY_PRIVATE and not folder.share_token:
                    folder.ensure_share_token()
        try:
            with transaction.atomic():
                folder.save()
        except IntegrityError:
            return {'id': client_mut_id, 'status': 'error', 'error': 'A folder with that name already exists'}
        return {'id': client_mut_id, 'status': 'ok', 'server_id': folder.pk}

    if op == 'delete_folder':
        folder_id = resolve_id('folder', payload.get('folder_id'))
        folder = LibraryFolder.objects.filter(pk=folder_id, user=user).first()
        if folder and folder.name not in ('Favorites', 'Secret Favorites'):
            if folder.is_secret and not incognito_ok:
                return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
            folder.delete()
        return {'id': client_mut_id, 'status': 'ok'}

    if op == 'add_folder_item':
        folder_id = resolve_id('folder', payload.get('folder_id'))
        log_id = resolve_id('log', payload.get('library_log_id'))
        folder = LibraryFolder.objects.filter(pk=folder_id, user=user, is_deleted=False).first()
        log = UserLibraryLog.objects.filter(pk=log_id, user=user, is_deleted=False).first()
        if not folder or not log:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Folder or log not found'}
        if (folder.is_secret or log.is_secret) and not incognito_ok:
            return {'id': client_mut_id, 'status': 'error', 'error': 'Incognito mode locked'}
        item, _ = FolderItem.objects.update_or_create(
            folder=folder,
            library_log=log,
            defaults={'is_deleted': False},
        )
        return {'id': client_mut_id, 'status': 'ok', 'server_id': item.pk}

    if op == 'remove_folder_item':
        folder_id = resolve_id('folder', payload.get('folder_id'))
        log_id = resolve_id('log', payload.get('library_log_id'))
        if folder_id and log_id:
            FolderItem.objects.filter(
                folder_id=folder_id,
                folder__user=user,
                library_log_id=log_id,
            ).delete()
        return {'id': client_mut_id, 'status': 'ok'}

    if op == 'update_profile':
        profile, _ = _ensure_user_scaffolding(user)
        if 'profile_name' in payload:
            profile.profile_name = (payload.get('profile_name') or '').strip()[:30] or user.username
        if 'bio' in payload:
            profile.bio = (payload.get('bio') or '').strip()[:500]
        if 'profile_image' in payload and payload.get('profile_image') in AVAILABLE_AVATARS:
            profile.profile_image = payload.get('profile_image')
        if 'is_public' in payload:
            profile.is_public = bool(payload.get('is_public'))
        profile.save()
        return {'id': client_mut_id, 'status': 'ok'}

    if op == 'update_settings':
        _, settings_obj = _ensure_user_scaffolding(user)
        if 'dark_mode' in payload:
            settings_obj.dark_mode = bool(payload.get('dark_mode'))
        if 'email_notification' in payload:
            settings_obj.email_notification = bool(payload.get('email_notification'))
        settings_obj.save()
        return {'id': client_mut_id, 'status': 'ok'}

    return {'id': client_mut_id, 'status': 'error', 'error': f'Unknown op: {op}'}


@mobile_auth_required
@require_POST
def delta_sync_view(request):
    try:
        return _delta_sync_impl(request)
    except Exception as exc:
        logger.exception('Mobile delta_sync_view failed')
        return JsonResponse(
            {'error': f'Sync error ({type(exc).__name__}): {str(exc)[:180]}'},
            status=500,
        )


def _delta_sync_impl(request):
    user = request.mobile_user
    token_obj = request.mobile_token
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    last_synced_raw = data.get('last_synced_at')
    last_synced_at = parse_datetime(str(last_synced_raw)) if last_synced_raw else None
    if last_synced_at and timezone.is_naive(last_synced_at):
        last_synced_at = timezone.make_aware(last_synced_at, dt_timezone.utc)
    mutations = data.get('mutations') or []
    if not isinstance(mutations, list):
        return JsonResponse({'error': 'mutations must be a list.'}, status=400)

    if last_synced_at is None:
        profile, settings_obj = _ensure_user_scaffolding(user)
    else:
        profile = Profile.objects.filter(user=user).first()
        settings_obj = UserSettings.objects.filter(user=user).first()
        if not profile or not settings_obj:
            profile, settings_obj = _ensure_user_scaffolding(user)
    profile.user = user

    id_map = {}
    mutation_results = []
    touched_profile = False
    touched_settings = False
    batch_muts = [m for m in mutations[:250] if isinstance(m, dict)]

    if batch_muts:
        # Preload referenced positive log_ids in ONE SQL query instead of N round trips
        preload_log_ids = {
            int(m['payload']['log_id'])
            for m in batch_muts
            if m.get('op') == 'upsert_log'
            and isinstance(m.get('payload'), dict)
            and isinstance(m['payload'].get('log_id'), int)
            and m['payload']['log_id'] > 0
        }
        logs_cache = (
            {l.pk: l for l in UserLibraryLog.objects.filter(user=user, pk__in=preload_log_ids)}
            if preload_log_ids
            else {}
        )
        fav_folders_cache = {}
        # Run each mutation inside its own atomic block so a single failed DB write
        # never aborts the PostgreSQL transaction for the rest of the batch.
        for mut in batch_muts:
            op_name = (mut.get('op') or '').strip()
            if op_name == 'update_profile':
                touched_profile = True
            elif op_name == 'update_settings':
                touched_settings = True
            try:
                with transaction.atomic():
                    mutation_results.append(
                        _apply_mutation(
                            user,
                            token_obj,
                            mut,
                            id_map,
                            logs_cache=logs_cache,
                            fav_folders_cache=fav_folders_cache,
                        )
                    )
            except Exception as exc:
                logger.warning('Mobile sync mutation %s (%s) failed: %s', mut.get('id'), op_name, exc)
                mutation_results.append({
                    'id': mut.get('id'),
                    'status': 'error',
                    'error': f'{type(exc).__name__}: {str(exc)[:120]}',
                })

    if touched_profile:
        profile.refresh_from_db()
        profile.user = user
    if touched_settings:
        settings_obj.refresh_from_db()
    incognito_unlocked = token_obj.is_incognito_unlocked()

    server_now = timezone.now()

    logs_qs = UserLibraryLog.objects.filter(user=user).select_related('media')
    folders_qs = LibraryFolder.objects.filter(user=user)
    items_qs = FolderItem.objects.filter(folder__user=user)

    if not incognito_unlocked:
        logs_qs = logs_qs.filter(is_secret=False)
        folders_qs = folders_qs.filter(is_secret=False)
        items_qs = items_qs.filter(folder__is_secret=False, library_log__is_secret=False)

    if last_synced_at:
        # Small 2-second safety buffer so boundary writes are never missed
        cutoff = last_synced_at - timedelta(seconds=2)
        logs_qs = logs_qs.filter(updated_at__gte=cutoff)
        folders_qs = folders_qs.filter(updated_at__gte=cutoff)
        items_qs = items_qs.filter(updated_at__gte=cutoff)
        tombstones = list(
            SyncTombstone.objects.filter(user=user, deleted_at__gte=cutoff)
            .values('entity_type', 'entity_id', 'deleted_at')
        )
        tombstones_out = [
            {
                'entity_type': t['entity_type'],
                'entity_id': t['entity_id'],
                'deleted_at': iso(t['deleted_at']),
            }
            for t in tombstones
        ]
    else:
        logs_qs = logs_qs.filter(is_deleted=False)
        folders_qs = folders_qs.filter(is_deleted=False)
        items_qs = items_qs.filter(is_deleted=False)
        tombstones_out = []

    logs_list = list(logs_qs)
    media_by_id = {}
    for log in logs_list:
        media_by_id[log.media_id] = serialize_media(log.media)

    return JsonResponse({
        'server_time': iso(server_now),
        'full_sync': last_synced_at is None,
        'incognito_unlocked': incognito_unlocked,
        'mutation_results': mutation_results,
        'user': serialize_user(user),
        'profile': serialize_profile(profile),
        'settings': serialize_settings(settings_obj, incognito_unlocked=incognito_unlocked),
        'media': list(media_by_id.values()),
        'logs': [serialize_log(l) for l in logs_list],
        'folders': [serialize_folder(f) for f in folders_qs],
        'folder_items': [serialize_folder_item(fi) for fi in items_qs],
        'tombstones': tombstones_out,
    })


# ---------------------------------------------------------------------------
# Catalog Search, Suggestions, Watch Links & Direct Save
# ---------------------------------------------------------------------------
@mobile_auth_required
@require_GET
def catalog_search_view(request):
    query = (request.GET.get('q') or '').strip()
    media_type = (request.GET.get('type') or 'anime').strip().lower()
    if media_type not in VALID_MEDIA_TYPES:
        media_type = 'anime'
    genre = (request.GET.get('genre') or '').strip()
    if genre.lower() in ('all', ''):
        genre = None
    try:
        page = max(1, int(request.GET.get('page') or 1))
    except ValueError:
        page = 1

    result = search_media_page(query=query, media_type=media_type, genre=genre, page=page)
    return JsonResponse(result)


@mobile_auth_required
@require_GET
def catalog_suggestions_view(request):
    is_secret = request.GET.get('secret') in ('1', 'true') and request.mobile_token.is_incognito_unlocked()
    try:
        limit = max(4, min(24, int(request.GET.get('limit') or 12)))
    except ValueError:
        limit = 12
    data = get_suggested_titles(request.mobile_user, is_secret=is_secret, limit=limit)
    return JsonResponse(data)


@mobile_auth_required
@require_GET
def watch_links_view(request, media_id: int):
    media = Media.objects.filter(pk=media_id).first()
    if not media:
        return JsonResponse({'error': 'Media not found.'}, status=404)
    try:
        enrich_media_tags_if_sparse(media)
    except Exception:
        pass
    links = get_legal_watch_links(media)
    return JsonResponse({
        'media': serialize_media(media),
        'watch_links': links,
    })


@mobile_auth_required
@require_POST
def catalog_save_view(request):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    ext_id = str(data.get('external_id') or '').strip()[:50]
    mtype = str(data.get('media_type') or 'anime').strip().lower()
    if not ext_id or mtype not in VALID_MEDIA_TYPES:
        return JsonResponse({'error': 'Valid external_id and media_type are required.'}, status=400)

    want_secret = bool(data.get('is_secret', False))
    if want_secret and not request.mobile_token.is_incognito_unlocked():
        return JsonResponse({'error': 'Incognito mode is locked.'}, status=403)

    rel_date = parse_date(str(data.get('media_release_date') or '')) if data.get('media_release_date') else None
    rate_val = None
    if data.get('media_rate') not in (None, ''):
        try:
            rate_val = Decimal(str(data.get('media_rate'))).quantize(Decimal('0.1'))
        except InvalidOperation:
            rate_val = None

    media, _ = Media.objects.get_or_create(
        external_id=ext_id,
        media_type=mtype,
        defaults={
            'media_title': str(data.get('media_title') or 'Untitled')[:255],
            'media_description': str(data.get('media_description') or ''),
            'media_image': str(data.get('media_image') or ''),
            'media_release_date': rel_date,
            'media_rate': rate_val,
            'genre': list(data.get('genre') or []),
        },
    )

    status_val = data.get('status') or _default_status_for_type(mtype)
    if status_val not in VALID_STATUSES:
        status_val = _default_status_for_type(mtype)

    log, created = UserLibraryLog.objects.get_or_create(
        user=request.mobile_user,
        media=media,
        defaults={
            'status': status_val,
            'is_secret': want_secret,
            'is_deleted': False,
        },
    )
    if not created and log.is_deleted:
        log.is_deleted = False
        log.status = status_val
        log.is_secret = want_secret
        log.save()
        created = True

    return JsonResponse({
        'created': created,
        'media': serialize_media(media),
        'log': serialize_log(log),
    }, status=201 if created else 200)


# ---------------------------------------------------------------------------
# Incognito Mode PIN Management (Per-Device Unlock)
# ---------------------------------------------------------------------------
@mobile_auth_required
@require_POST
def incognito_view(request):
    limited, _ = is_rate_limited(request, 'mobile_incognito', limit=10, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many attempts. Please wait a few minutes.'}, status=429)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    action = (data.get('action') or '').strip().lower()
    pin = (data.get('pin') or '').strip()
    new_pin = (data.get('new_pin') or '').strip()
    user = request.mobile_user
    token_obj = request.mobile_token
    _, settings_obj = _ensure_user_scaffolding(user)

    if action == 'lock':
        token_obj.incognito_unlocked_until = None
        token_obj.save(update_fields=['incognito_unlocked_until'])
        return JsonResponse({
            'unlocked': False,
            'has_pin': bool(settings_obj.secret_pin_hash),
        })

    if action == 'setup_pin':
        if settings_obj.secret_pin_hash:
            return JsonResponse({'error': 'Incognito PIN is already configured.'}, status=400)
        if len(pin) < 4 or len(pin) > 32:
            return JsonResponse({'error': 'PIN must be 4–32 characters.'}, status=400)
        settings_obj.secret_pin_hash = make_password(pin)
        settings_obj.save(update_fields=['secret_pin_hash', 'updated_at'])
        token_obj.incognito_unlocked_until = timezone.now() + timedelta(minutes=INCOGNITO_UNLOCK_MINUTES)
        token_obj.save(update_fields=['incognito_unlocked_until'])
        return JsonResponse({'unlocked': True, 'has_pin': True})

    if action == 'verify_pin':
        if not settings_obj.secret_pin_hash:
            return JsonResponse({'error': 'No Incognito PIN is set yet.'}, status=400)
        if not pin or not check_password(pin, settings_obj.secret_pin_hash):
            return JsonResponse({'error': 'Incorrect PIN.'}, status=403)
        token_obj.incognito_unlocked_until = timezone.now() + timedelta(minutes=INCOGNITO_UNLOCK_MINUTES)
        token_obj.save(update_fields=['incognito_unlocked_until'])
        return JsonResponse({'unlocked': True, 'has_pin': True})

    if action == 'change_pin':
        if not settings_obj.secret_pin_hash:
            return JsonResponse({'error': 'No Incognito PIN is set yet.'}, status=400)
        if not pin or not check_password(pin, settings_obj.secret_pin_hash):
            return JsonResponse({'error': 'Current PIN is incorrect.'}, status=403)
        if len(new_pin) < 4 or len(new_pin) > 32:
            return JsonResponse({'error': 'New PIN must be 4–32 characters.'}, status=400)
        settings_obj.secret_pin_hash = make_password(new_pin)
        settings_obj.save(update_fields=['secret_pin_hash', 'updated_at'])
        return JsonResponse({'unlocked': token_obj.is_incognito_unlocked(), 'has_pin': True})

    if action == 'remove_pin':
        if not settings_obj.secret_pin_hash:
            return JsonResponse({'unlocked': False, 'has_pin': False})
        if not pin or not check_password(pin, settings_obj.secret_pin_hash):
            return JsonResponse({'error': 'Current PIN is incorrect.'}, status=403)
        settings_obj.secret_pin_hash = ''
        settings_obj.save(update_fields=['secret_pin_hash', 'updated_at'])
        token_obj.incognito_unlocked_until = None
        token_obj.save(update_fields=['incognito_unlocked_until'])
        return JsonResponse({'unlocked': False, 'has_pin': False})

    return JsonResponse({'error': 'Unknown action.'}, status=400)


# ---------------------------------------------------------------------------
# Notifications Feed
# ---------------------------------------------------------------------------
@mobile_auth_required
@require_GET
def notifications_view(request):
    user = request.mobile_user
    incognito_ok = request.mobile_token.is_incognito_unlocked()
    recover_stale_import_jobs(user=user)

    items = []
    jobs_qs = ImportJob.objects.filter(user=user)
    if not incognito_ok:
        jobs_qs = jobs_qs.filter(is_secret=False)
    for job in jobs_qs.order_by('-updated_at')[:15]:
        ser = serialize_import_job(job)
        label = 'Folder Import' if job.source == 'folder_import' else f'{job.source.upper()} Import'
        if ser['folder_name']:
            label = f"Folder Import · {ser['folder_name']}"
        items.append({
            'id': f'job-{job.pk}',
            'kind': 'import',
            'status': job.status,
            'title': f"{label} ({job.status})",
            'subtitle': f"+{job.added_items} added · {job.skipped_items} skipped · {len(job.unresolved_titles or [])} unresolved",
            'job_id': job.pk,
            'timestamp': iso(job.updated_at or job.created_at),
        })

    logs_qs = UserLibraryLog.objects.filter(user=user, is_deleted=False).select_related('media')
    if not incognito_ok:
        logs_qs = logs_qs.filter(is_secret=False)
    for log in logs_qs.order_by('-updated_at')[:20]:
        items.append({
            'id': f'log-{log.pk}',
            'kind': 'library',
            'status': 'info',
            'title': log.media.media_title,
            'subtitle': f"{log.media.media_type.title()} · {log.status}",
            'log_id': log.pk,
            'timestamp': iso(log.updated_at or log.date_added),
        })

    items.sort(key=lambda x: x.get('timestamp') or '', reverse=True)
    return JsonResponse({'items': items[:30]})


# ---------------------------------------------------------------------------
# Import / Export & Folder Import
# ---------------------------------------------------------------------------
@mobile_auth_required
@require_GET
def import_jobs_list_view(request):
    user = request.mobile_user
    incognito_ok = request.mobile_token.is_incognito_unlocked()
    recover_stale_import_jobs(user=user)
    qs = ImportJob.objects.filter(user=user)
    if not incognito_ok:
        qs = qs.filter(is_secret=False)
    jobs = [serialize_import_job(j) for j in qs.order_by('-created_at')[:40]]
    return JsonResponse({'jobs': jobs})


@mobile_auth_required
@require_GET
def import_job_detail_view(request, job_id: int):
    job = ImportJob.objects.filter(pk=job_id, user=request.mobile_user).first()
    if not job:
        return JsonResponse({'error': 'Import job not found.'}, status=404)
    if job.is_secret and not request.mobile_token.is_incognito_unlocked():
        return JsonResponse({'error': 'Incognito mode is locked.'}, status=403)
    return JsonResponse({'job': serialize_import_job(job)})


@mobile_auth_required
@require_POST
def import_start_view(request):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    source = (data.get('source') or 'notes').strip().lower()
    media_type = (data.get('media_type') or 'anime').strip().lower()
    if media_type not in VALID_MEDIA_TYPES:
        media_type = 'anime'
    raw_text = data.get('text') or ''
    is_secret = bool(data.get('is_secret', False))
    if is_secret and not request.mobile_token.is_incognito_unlocked():
        return JsonResponse({'error': 'Incognito mode is locked.'}, status=403)

    if source in ('md', 'markdown'):
        parsed = parse_markdown_text(raw_text, default_media_type=media_type)
    elif source == 'csv':
        parsed = parse_csv_bytes(raw_text.encode('utf-8'), default_media_type=media_type)
    elif source == 'json':
        parsed = parse_json_import_bytes(raw_text.encode('utf-8'), default_media_type=media_type)
    elif source == 'mal_xml':
        parsed = parse_mal_xml_bytes(raw_text.encode('utf-8'))
    else:
        parsed = parse_notes_lines(raw_text, default_media_type=media_type)

    if not parsed:
        return JsonResponse({'error': 'No titles found in the provided text.'}, status=400)

    job, err = start_import_job(
        user=request.mobile_user,
        source=source,
        media_type=media_type,
        parsed_items=parsed,
        is_secret=is_secret,
    )
    if err:
        return JsonResponse({'error': err}, status=409)
    return JsonResponse({'job': serialize_import_job(job)}, status=201)


@mobile_auth_required
@require_POST
def folder_import_start_view(request, folder_id: int):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)

    folder = LibraryFolder.objects.filter(
        pk=folder_id,
        user=request.mobile_user,
        is_deleted=False,
    ).first()
    if not folder:
        return JsonResponse({'error': 'Folder not found.'}, status=404)
    if folder.is_secret and not request.mobile_token.is_incognito_unlocked():
        return JsonResponse({'error': 'Incognito mode is locked.'}, status=403)

    media_type = (data.get('media_type') or 'anime').strip().lower()
    if media_type not in VALID_MEDIA_TYPES:
        media_type = 'anime'
    raw_text = data.get('text') or ''
    fmt = (data.get('format') or 'notes').strip().lower()
    skip_if_in_other = bool(data.get('skip_if_in_other_folder', True))

    if fmt in ('md', 'markdown'):
        parsed = parse_markdown_text(raw_text, default_media_type=media_type)
    elif fmt == 'csv':
        parsed = parse_csv_bytes(raw_text.encode('utf-8'), default_media_type=media_type)
    else:
        parsed = parse_notes_lines(raw_text, default_media_type=media_type)

    if not parsed:
        return JsonResponse({'error': 'No titles found to import into this folder.'}, status=400)

    job, err = start_import_job(
        user=request.mobile_user,
        source='folder_import',
        media_type=media_type,
        parsed_items=parsed,
        is_secret=folder.is_secret,
        target_folder_id=folder.pk,
        skip_if_in_other_folder=skip_if_in_other,
    )
    if err:
        return JsonResponse({'error': err}, status=409)
    return JsonResponse({'job': serialize_import_job(job)}, status=201)


@mobile_auth_required
@require_POST
def import_job_cancel_view(request, job_id: int):
    job = ImportJob.objects.filter(pk=job_id, user=request.mobile_user).first()
    if not job:
        return JsonResponse({'error': 'Import job not found.'}, status=404)
    if job.status in (ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING):
        job.status = ImportJob.STATUS_CANCELLED
        job.save(update_fields=['status', 'updated_at'])
    return JsonResponse({'job': serialize_import_job(job)})


@mobile_auth_required
@require_POST
def import_job_undo_view(request, job_id: int):
    job = ImportJob.objects.filter(pk=job_id, user=request.mobile_user).first()
    if not job:
        return JsonResponse({'error': 'Import job not found.'}, status=404)
    removed = undo_import_job(job)
    job.refresh_from_db()
    return JsonResponse({'removed': removed, 'job': serialize_import_job(job)})


@mobile_auth_required
@require_GET
def export_library_view(request):
    fmt = (request.GET.get('fmt') or 'csv').strip().lower()
    is_secret = request.GET.get('secret') in ('1', 'true') and request.mobile_token.is_incognito_unlocked()
    payload, content_type, filename = build_library_export(
        request.mobile_user,
        fmt=fmt,
        is_secret=is_secret,
    )
    resp = HttpResponse(payload, content_type=content_type)
    resp['Content-Disposition'] = f'attachment; filename="{filename}"'
    return resp


# ---------------------------------------------------------------------------
# Account Security Actions (Deactivate / Delete)
# ---------------------------------------------------------------------------
@mobile_auth_required
@require_POST
def account_deactivate_view(request):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)
    pw = data.get('current_password') or ''
    user = request.mobile_user
    if not pw or not user.check_password(pw):
        return JsonResponse({'error': 'Current password is incorrect.'}, status=403)
    user.is_active = False
    user.save(update_fields=['is_active'])
    MobileAuthToken.objects.filter(user=user, revoked_at__isnull=True).update(revoked_at=timezone.now())
    return JsonResponse({'success': True})


@mobile_auth_required
@require_POST
def account_delete_view(request):
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'error': 'Invalid JSON payload.'}, status=400)
    pw = data.get('current_password') or ''
    confirm = (data.get('confirm_delete') or '').strip()
    user = request.mobile_user
    if not pw or not user.check_password(pw):
        return JsonResponse({'error': 'Current password is incorrect.'}, status=403)
    if confirm != 'DELETE':
        return JsonResponse({'error': 'Type DELETE to confirm account deletion.'}, status=400)
    user.delete()
    return JsonResponse({'success': True})


# ---------------------------------------------------------------------------
# Public Guest Endpoints (For Deep Links & QR Scanning)
# ---------------------------------------------------------------------------
@mobile_auth_optional
@require_GET
def public_profile_view(request, username: str):
    limited, _ = is_rate_limited(request, 'mobile_pub_profile', limit=60, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many requests.'}, status=429)

    user = User.objects.filter(username__iexact=username, is_active=True).first()
    if not user:
        return JsonResponse({'error': 'Profile not found.'}, status=404)
    profile = Profile.objects.filter(user=user).first()
    if not profile or not profile.is_public:
        return JsonResponse({'error': 'This profile is private.'}, status=404)

    public_folders = (
        LibraryFolder.objects.filter(
            user=user,
            is_secret=False,
            is_deleted=False,
            visibility=LibraryFolder.VISIBILITY_PUBLIC,
        )
        .order_by('name')
    )

    folders_out = []
    for f in public_folders:
        f.ensure_share_token()
        items = list(
            FolderItem.objects.filter(
                folder=f,
                is_deleted=False,
                library_log__is_deleted=False,
                library_log__is_secret=False,
            )
            .select_related('library_log__media')
            .order_by('-added_at')
        )
        folders_out.append({
            'id': f.pk,
            'name': f.name,
            'description': f.description or '',
            'visibility': f.visibility,
            'share_token': f.share_token,
            'item_count': len(items),
            'covers': [
                it.library_log.media.media_image
                for it in items[:4]
                if it.library_log.media.media_image
            ],
        })

    return JsonResponse({
        'profile': {
            'username': user.username,
            'profile_name': profile.profile_name or user.username,
            'bio': profile.bio or '',
            'profile_image': profile.profile_image or DEFAULT_AVATAR,
            'date_joined': iso(user.date_joined),
            'public_collection_count': len(folders_out),
        },
        'collections': folders_out,
    })


@mobile_auth_optional
@require_GET
def public_shared_folder_view(request, token: str):
    limited, _ = is_rate_limited(request, 'mobile_pub_folder', limit=60, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many requests.'}, status=429)

    folder = (
        LibraryFolder.objects.select_related('user')
        .filter(
            share_token=token,
            is_secret=False,
            is_deleted=False,
            visibility__in=[LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED],
        )
        .first()
    )
    if not folder or not folder.user.is_active:
        return JsonResponse({'error': 'Shared collection not found.'}, status=404)

    items = list(
        FolderItem.objects.filter(
            folder=folder,
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=False,
        )
        .select_related('library_log__media')
        .order_by('-added_at')
    )
    owner_profile = Profile.objects.filter(user=folder.user).first()

    return JsonResponse({
        'folder': {
            'name': folder.name,
            'description': folder.description or '',
            'visibility': folder.visibility,
            'share_token': folder.share_token,
            'owner_username': folder.user.username,
            'owner_name': (owner_profile.profile_name if owner_profile and owner_profile.profile_name else folder.user.username),
            'owner_is_public': bool(owner_profile and owner_profile.is_public),
            'item_count': len(items),
        },
        'items': [
            {
                'id': it.pk,
                'status': it.library_log.status,
                'personal_rate': it.library_log.personal_rate,
                'rewatch_count': it.library_log.rewatch_count,
                'media': serialize_media(it.library_log.media),
                'added_at': iso(it.added_at),
            }
            for it in items
        ],
    })


@mobile_auth_optional
@require_GET
def public_shared_folder_export_view(request, token: str):
    limited, _ = is_rate_limited(request, 'mobile_pub_folder_export', limit=30, window_seconds=300)
    if limited:
        return JsonResponse({'error': 'Too many requests.'}, status=429)

    folder = (
        LibraryFolder.objects.select_related('user')
        .filter(
            share_token=token,
            is_secret=False,
            is_deleted=False,
            visibility__in=[LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED],
        )
        .first()
    )
    if not folder or not folder.user.is_active:
        return JsonResponse({'error': 'Shared collection not found.'}, status=404)

    items = list(
        FolderItem.objects.filter(
            folder=folder,
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=False,
        )
        .select_related('library_log__media')
        .order_by('-added_at')
    )
    fmt = (request.GET.get('fmt') or 'csv').strip().lower()
    payload, content_type, filename = build_shared_folder_export(folder, items, fmt=fmt)
    resp = HttpResponse(payload, content_type=content_type)
    resp['Content-Disposition'] = f'attachment; filename="{filename}"'
    return resp
