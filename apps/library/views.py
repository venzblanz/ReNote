from datetime import datetime
from urllib.parse import urlencode, urlparse
import json
import logging
import math
import uuid

from django.shortcuts import render, redirect, get_object_or_404
from django.contrib.auth.decorators import login_required
from django.contrib import messages
from django.http import JsonResponse
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme
from django.db import IntegrityError, transaction
from django.db.models import Count, F, Prefetch, Subquery, Case, When, Value, IntegerField
from django.db.models.functions import Greatest, Least
from apps.media_catalog.models import Media
from apps.user_library_log.models import UserLibraryLog, LibraryFolder, FolderItem
from renote.security import clamp_int, is_rate_limited, sanitize_genre_list, sanitize_image_url
from .api import search_media_page

logger = logging.getLogger(__name__)

ALLOWED_MEDIA_TYPES = {'anime', 'manga', 'movie', 'novel'}
ALLOWED_STATUSES = {
    'watching', 'reading', 'plan to watch', 'plan to read',
    'completed', 'on hold', 'dropped',
}
MAX_REWATCH_COUNT = 10000
MAX_NOTE_LENGTH = 5000
MAX_CUSTOM_FOLDERS = 100
MAX_BATCH_IDS = 200
LIBRARY_PAGE_SIZE = 24
SEASON_MONTHS = {
    'winter': (1, 2, 3),
    'spring': (4, 5, 6),
    'summer': (7, 8, 9),
    'fall': (10, 11, 12),
}

MEDIA_GENRES = {
    'all': [
        'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror',
        'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life',
        'Supernatural', 'Thriller',
    ],
    'anime': [
        'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror',
        'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological',
        'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
    ],
    'manga': [
        'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror',
        'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life',
        'Sports', 'Supernatural', 'Thriller',
    ],
    'movie': [
        'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary',
        'Drama', 'Family', 'Fantasy', 'Horror', 'Music', 'Mystery',
        'Romance', 'Sci-Fi', 'Thriller', 'War',
    ],
    'novel': [
        'Action', 'Adventure', 'Fantasy', 'Historical', 'Horror',
        'Mystery', 'Non-Fiction', 'Romance', 'Sci-Fi', 'Thriller',
    ],
}

@login_required
def library_view(request):
    status_filter = (request.GET.get('status') or 'all').strip().lower()
    type_filter = (request.GET.get('type') or request.GET.get('tab') or 'all').strip().lower()
    season_filter = (request.GET.get('season') or 'all').strip().lower()
    year_filter = (request.GET.get('year') or 'all').strip().lower()
    sort_by = (request.GET.get('sort') or 'last_added').strip().lower()
    query_filter = (request.GET.get('q') or '').strip()[:120]
    genres_raw = (request.GET.get('genres') or '').strip()
    selected_genres = [g.strip().lower() for g in genres_raw.split(',') if g.strip()][:15]
    page = clamp_int(request.GET.get('page', 1), 1, 10000, default=1)

    qs = UserLibraryLog.objects.filter(user=request.user).select_related('media')
    has_filters = False

    if status_filter == 'in_progress':
        qs = qs.filter(status__in=('watching', 'reading', 'in_progress'))
        has_filters = True
    elif status_filter == 'planned':
        qs = qs.filter(status__in=('plan to watch', 'plan to read', 'planned'))
        has_filters = True
    elif status_filter == 'completed':
        qs = qs.filter(status='completed')
        has_filters = True
    elif status_filter in ('on hold', 'on-hold'):
        qs = qs.filter(status__in=('on hold', 'on-hold'))
        status_filter = 'on hold'
        has_filters = True
    elif status_filter == 'dropped':
        qs = qs.filter(status='dropped')
        has_filters = True
    else:
        status_filter = 'all'

    if type_filter in ALLOWED_MEDIA_TYPES:
        if type_filter == 'novel':
            qs = qs.filter(media__media_type__in=('novel', 'light novel'))
        else:
            qs = qs.filter(media__media_type__iexact=type_filter)
        has_filters = True
    else:
        type_filter = 'all'

    if season_filter in SEASON_MONTHS:
        qs = qs.filter(media__media_release_date__month__in=SEASON_MONTHS[season_filter])
        has_filters = True
    else:
        season_filter = 'all'

    if year_filter == 'older':
        qs = qs.filter(media__media_release_date__year__lt=2020)
        has_filters = True
    elif year_filter.isdigit() and len(year_filter) == 4:
        qs = qs.filter(media__media_release_date__year=int(year_filter))
        has_filters = True
    else:
        year_filter = 'all'

    if query_filter:
        qs = qs.filter(media__media_title__icontains=query_filter)
        has_filters = True

    if sort_by == 'rating_desc':
        qs = qs.order_by(F('personal_rate').desc(nulls_last=True), '-date_added')
    elif sort_by == 'rating_asc':
        qs = qs.order_by(F('personal_rate').asc(nulls_last=True), '-date_added')
    elif sort_by == 'name_asc':
        qs = qs.order_by('media__media_title', '-date_added')
    elif sort_by == 'name_desc':
        qs = qs.order_by('-media__media_title', '-date_added')
    else:
        sort_by = 'last_added'
        qs = qs.order_by('-date_added')

    start = (page - 1) * LIBRARY_PAGE_SIZE
    end = start + LIBRARY_PAGE_SIZE

    if selected_genres:
        has_filters = True
        all_candidates = list(qs)
        matched = []
        for log in all_candidates:
            card_genres = [str(g).strip().lower() for g in (log.media.genre or []) if g]
            if all(any(cg == g or g in cg or cg in g for cg in card_genres) for g in selected_genres):
                matched.append(log)
        total_matching = len(matched)
        logs_page = matched[start:end]
        has_next = end < total_matching
    else:
        total_matching = qs.count()
        logs_page = list(qs[start:end])
        has_next = end < total_matching

    for log in logs_page:
        log.safe_image = sanitize_image_url(log.media.media_image)

    total_library_count = (
        UserLibraryLog.objects.filter(user=request.user).count() if has_filters else total_matching
    )
    loaded_through = min(start + len(logs_page), total_matching)
    next_page = page + 1 if has_next else None

    is_json = (
        request.GET.get('format') == 'json'
        or request.headers.get('x-requested-with') == 'XMLHttpRequest'
    )
    if is_json:
        items_payload = []
        for log in logs_page:
            items_payload.append({
                'log_id': log.id,
                'media_id': log.media.id,
                'title': log.media.media_title,
                'media_type': (log.media.media_type or '').strip().lower(),
                'media_type_display': (log.media.media_type or '').title(),
                'status': (log.status or '').strip().lower(),
                'status_display': (log.status or '').title(),
                'status_slug': (log.status or '').strip().lower().replace(' ', '-'),
                'image': log.safe_image,
                'personal_rate': log.personal_rate,
                'rewatch_count': log.rewatch_count or 0,
                'detail_url': reverse('library:detail', kwargs={'media_id': log.media.id}),
            })
        return JsonResponse({
            'items': items_payload,
            'page': page,
            'page_size': LIBRARY_PAGE_SIZE,
            'total_matching': total_matching,
            'total_library_count': total_library_count,
            'loaded_through': loaded_through,
            'has_next': has_next,
            'next_page': next_page,
        })

    return render(request, 'library/library.html', {
        'logs': logs_page,
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'page': page,
        'page_size': LIBRARY_PAGE_SIZE,
        'total_matching': total_matching,
        'total_library_count': total_library_count,
        'loaded_through': loaded_through,
        'has_next': has_next,
        'next_page': next_page,
        'active_status': status_filter,
        'active_type': type_filter,
        'active_season': season_filter,
        'active_year': year_filter,
        'active_sort': sort_by,
        'active_query': query_filter,
        'active_genres': selected_genres,
    })

def _serialize_search_item(item, default_media_type):
    """Serialize a normalized catalog search result for JSON API or JS hydration."""
    rel_date = item.get('media_release_date')
    if isinstance(rel_date, str):
        date_str = rel_date[:10]
        year_str = rel_date[:4] if len(rel_date) >= 4 else ''
    elif rel_date:
        date_str = rel_date.strftime('%Y-%m-%d')
        year_str = str(rel_date.year)
    else:
        date_str = ''
        year_str = ''

    return {
        'external_id': str(item.get('external_id') or ''),
        'media_type': item.get('media_type') or default_media_type,
        'media_title': item.get('media_title') or '',
        'media_description': item.get('media_description') or '',
        'media_image': item.get('media_image') or '',
        'media_release_date': date_str,
        'media_year': year_str,
        'media_rate': item.get('media_rate'),
        'genre': item.get('genre') or [],
    }


@login_required
def add_title_view(request):
    media_type = request.GET.get('media_type', 'anime').strip().lower()
    if media_type not in ALLOWED_MEDIA_TYPES:
        media_type = 'anime'

    query = request.GET.get('q', '').strip()[:120]
    genre = request.GET.get('genre', '').strip()[:40]
    if genre.lower() == 'all':
        genre = ''

    page = clamp_int(request.GET.get('page', 1), 1, 500, default=1)
    provider = (request.GET.get('provider') or '').strip().lower()[:30]

    is_json = (
        request.GET.get('format') == 'json'
        or request.headers.get('x-requested-with') == 'XMLHttpRequest'
        or 'application/json' in request.headers.get('Accept', '')
    )

    results = []
    error = None
    page_data = {
        'results': [],
        'page': page,
        'per_page': 50,
        'has_next_page': False,
        'next_page': None,
        'provider': provider or 'anilist',
        'total_count': None,
        'total_trusted': False,
        'depth_limit_reached': False,
        'error': None,
    }

    if query or genre:
        limited, _ = is_rate_limited(request, 'library_search', limit=30, window_seconds=60)
        if limited:
            error = 'Too many searches. Please wait a moment and try again.'
            if is_json:
                return JsonResponse({
                    'results': [],
                    'query': query,
                    'genre': genre,
                    'media_type': media_type,
                    'page': page,
                    'has_next_page': page > 1,
                    'next_page': page if page > 1 else None,
                    'provider': provider or 'anilist',
                    'total_count': None,
                    'total_trusted': False,
                    'depth_limit_reached': False,
                    'error': error,
                }, status=429)
        else:
            try:
                page_data = search_media_page(
                    query,
                    media_type,
                    genre=genre,
                    page=page,
                    preferred_provider=provider,
                )
                results = page_data.get('results') or []
                error = page_data.get('error')
            except Exception:
                logger.exception("add_title_view search failed (media_type=%s, page=%s)", media_type, page)
                error = "Couldn't reach the search service right now. Try again in a moment."
                page_data['has_next_page'] = page > 1
                page_data['next_page'] = page if page > 1 else None

    serialized = [_serialize_search_item(item, media_type) for item in results]
    response_payload = {
        'results': serialized,
        'query': query,
        'genre': genre,
        'media_type': media_type,
        'page': page_data.get('page', page),
        'has_next_page': bool(page_data.get('has_next_page', False)),
        'next_page': page_data.get('next_page'),
        'provider': page_data.get('provider') or '',
        'total_count': page_data.get('total_count'),
        'total_trusted': bool(page_data.get('total_trusted', False)),
        'depth_limit_reached': bool(page_data.get('depth_limit_reached', False)),
        'error': error,
    }

    if is_json:
        return JsonResponse(response_payload)

    return render(request, 'library/add_title.html', {
        'results': results,
        'media_type': media_type,
        'query': query,
        'genre': genre,
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'available_genres': MEDIA_GENRES.get(media_type, MEDIA_GENRES['anime']),
        'initial_search_state': response_payload,
        'error': error,
    })

def _build_add_back_url(query, media_type, genre):
    """Build a safe return URL back to the Add Title page with active search filters."""
    mtype = (media_type or 'anime').strip().lower()
    if mtype not in ('anime', 'manga', 'movie', 'novel'):
        mtype = 'anime'

    params = {'media_type': mtype}
    if query:
        params['q'] = query
    if genre and genre.lower() != 'all':
        params['genre'] = genre
    return f"{reverse('library:add')}?{urlencode(params)}"

def _parse_preview_date(date_str):
    """Parse YYYY-MM-DD strings into date objects so template date filters work."""
    if not date_str:
        return None
    try:
        return datetime.strptime(date_str.strip(), '%Y-%m-%d').date()
    except ValueError:
        return None

def _parse_media_rate(raw_rate):
    """Parse and clamp external catalog rating into 0.0..10.0, rejecting NaN/Inf."""
    if raw_rate in (None, ''):
        return None
    val_str = str(raw_rate).strip()
    if val_str.lower() in ('', 'none', 'null', 'nan', 'inf', '-inf'):
        return None
    try:
        val = float(val_str)
    except (ValueError, TypeError):
        return None
    if not math.isfinite(val):
        return None
    return round(max(0.0, min(10.0, val)), 2)

def _parse_positive_int_ids(raw_ids, limit=MAX_BATCH_IDS):
    """Parse an iterable of raw IDs into bounded unique positive ints."""
    if not isinstance(raw_ids, (list, tuple)):
        return []
    parsed = []
    seen = set()
    for raw in raw_ids:
        val_str = str(raw).strip()
        if not val_str.isdigit():
            continue
        num = int(val_str)
        if num <= 0 or num in seen:
            continue
        seen.add(num)
        parsed.append(num)
        if len(parsed) >= limit:
            break
    return parsed

@login_required
def media_preview_view(request):
    """
    Preview a search result from Add Title without saving it to the user's library.
    Uses Post-Redirect-Get backed by session storage so refreshes and Back navigation stay clean.
    """
    if request.method == 'POST':
        external_id = request.POST.get('external_id', '').strip()[:100]
        media_title = request.POST.get('media_title', '').strip()[:255]
        media_type = (request.POST.get('media_type') or 'anime').strip().lower()
        if media_type not in ALLOWED_MEDIA_TYPES:
            media_type = 'anime'

        back_url = _build_add_back_url(
            request.POST.get('search_q', '').strip()[:120],
            request.POST.get('search_media_type', ''),
            request.POST.get('search_genre', '').strip()[:40],
        )
        if not external_id and not media_title:
            return redirect(back_url)

        parsed_rate = _parse_media_rate(request.POST.get('media_rate', ''))
        parsed_date = _parse_preview_date(request.POST.get('media_release_date', ''))

        preview_items = dict(request.session.get('preview_items') or {})
        key = uuid.uuid4().hex[:12]
        preview_items[key] = {
            'external_id': external_id,
            'media_type': media_type,
            'media_title': media_title,
            'media_description': request.POST.get('media_description', '').strip()[:5000],
            'media_image': sanitize_image_url(request.POST.get('media_image', '')),
            'media_release_date': parsed_date.strftime('%Y-%m-%d') if parsed_date else '',
            'media_rate': str(parsed_rate) if parsed_rate is not None else '',
            'genre': sanitize_genre_list(request.POST.getlist('genre')),
            'back_url': back_url,
        }
        if len(preview_items) > 10:
            for old_key in list(preview_items.keys())[:-10]:
                preview_items.pop(old_key, None)

        request.session['preview_items'] = preview_items
        request.session.modified = True
        return redirect(f"{reverse('library:preview')}?key={key}")

    key = request.GET.get('key', '').strip()
    preview_items = request.session.get('preview_items') or {}
    raw_item = preview_items.get(key)
    if not raw_item:
        return redirect('library:add')

    raw_rate = (raw_item.get('media_rate') or '').strip()
    media_data = {
        'external_id': raw_item.get('external_id', ''),
        'media_type': raw_item.get('media_type', 'anime'),
        'media_title': raw_item.get('media_title', ''),
        'media_description': raw_item.get('media_description', ''),
        'media_image': sanitize_image_url(raw_item.get('media_image', '')),
        'media_release_date': _parse_preview_date(raw_item.get('media_release_date', '')),
        'media_rate': _parse_media_rate(raw_rate),
        'genre': sanitize_genre_list(raw_item.get('genre') or []),
    }

    existing_media = None
    existing_log = None
    if media_data['external_id'] and media_data['media_type']:
        existing_media = Media.objects.filter(
            external_id=media_data['external_id'],
            media_type=media_data['media_type'],
        ).first()
        if existing_media:
            existing_log = UserLibraryLog.objects.filter(
                user=request.user,
                media=existing_media,
            ).first()

    return render(request, 'library/media_preview.html', {
        'media': media_data,
        'back_url': raw_item.get('back_url') or reverse('library:add'),
        'is_in_library': existing_log is not None,
        'existing_media': existing_media,
        'existing_log': existing_log,
    })

@login_required
def save_title_view(request):
    if request.method != 'POST':
        return redirect('library:add')

    is_json = (
        request.POST.get('format') == 'json'
        or request.headers.get('x-requested-with') == 'XMLHttpRequest'
        or 'application/json' in request.headers.get('Accept', '')
    )

    limited, _ = is_rate_limited(request, 'library_save', limit=30, window_seconds=60)
    if limited:
        err = 'Too many save requests. Please wait a moment and try again.'
        if is_json:
            return JsonResponse({'success': False, 'error': err}, status=429)
        messages.error(request, err)
        return redirect('library:add')

    media_type = (request.POST.get('media_type') or '').strip().lower()
    media_title = (request.POST.get('media_title') or '').strip()[:255]
    if media_type not in ALLOWED_MEDIA_TYPES or not media_title:
        err = 'Invalid media title or media type.'
        if is_json:
            return JsonResponse({'success': False, 'error': err}, status=400)
        messages.error(request, err)
        return redirect('library:add')

    external_id = (request.POST.get('external_id') or '').strip()[:100]
    if not external_id:
        external_id = f'manual-{uuid.uuid4().hex[:16]}'

    media_description = (request.POST.get('media_description') or '').strip()[:5000]
    media_image = sanitize_image_url(request.POST.get('media_image', ''))
    media_release_date = _parse_preview_date(request.POST.get('media_release_date', ''))
    media_rate = _parse_media_rate(request.POST.get('media_rate', ''))
    genres = sanitize_genre_list(request.POST.getlist('genre'))

    try:
        with transaction.atomic():
            media, _ = Media.objects.get_or_create(
                external_id=external_id,
                media_type=media_type,
                defaults={
                    'media_title': media_title,
                    'media_description': media_description,
                    'media_image': media_image,
                    'media_release_date': media_release_date,
                    'media_rate': media_rate,
                    'genre': genres,
                }
            )
    except IntegrityError:
        media = Media.objects.get(external_id=external_id, media_type=media_type)

    mtype = (media.media_type or '').strip().lower()
    default_status = 'plan to read' if mtype in ('manga', 'novel', 'light novel') else 'plan to watch'

    try:
        with transaction.atomic():
            log_entry, created = UserLibraryLog.objects.get_or_create(
                user=request.user,
                media=media,
                defaults={'status': default_status}
            )
    except IntegrityError:
        log_entry = UserLibraryLog.objects.get(user=request.user, media=media)
        created = False

    message = f'Added "{media.media_title}" to your library!' if created else f'"{media.media_title}" is already in your library.'

    if is_json:
        return JsonResponse({
            'success': True,
            'created': created,
            'message': message,
            'media_id': media.id,
            'media_title': media.media_title,
        })

    if created:
        messages.success(request, message)
    else:
        messages.info(request, message)

    if request.POST.get('next') == 'detail':
        return redirect('library:detail', media_id=media.id)

    return redirect('library:list')

def _get_safe_library_back_url(request, raw_url=None):
    """Return a validated URL pointing back to the library list or folder detail."""
    library_url = reverse('library:list')
    candidate = (raw_url or '').strip()
    if not candidate:
        return library_url
    if not url_has_allowed_host_and_scheme(
        candidate,
        allowed_hosts={request.get_host()},
        require_https=request.is_secure(),
    ):
        return library_url
    parsed = urlparse(candidate)
    if parsed.path != library_url and not parsed.path.startswith('/library/folders'):
        return library_url
    return candidate

def _build_detail_redirect_url(media_id, back_url):
    detail_url = reverse('library:detail', kwargs={'media_id': media_id})
    if back_url and back_url != reverse('library:list'):
        return f"{detail_url}?{urlencode({'back': back_url})}"
    return detail_url

def get_or_create_favorites_folder(user):
    try:
        with transaction.atomic():
            fav_folder, _ = LibraryFolder.objects.get_or_create(
                user=user,
                name='Favorites',
                defaults={'description': 'Your favorited anime, manga, and movies.'}
            )
    except IntegrityError:
        fav_folder = LibraryFolder.objects.get(user=user, name='Favorites')
    fav_logs = UserLibraryLog.objects.filter(user=user, is_favorite=True)
    fav_log_ids = set(fav_logs.values_list('id', flat=True))

    existing_items = FolderItem.objects.filter(folder=fav_folder)
    existing_log_ids = set(existing_items.values_list('library_log_id', flat=True))

    missing_log_ids = fav_log_ids - existing_log_ids
    if missing_log_ids:
        FolderItem.objects.bulk_create([
            FolderItem(folder=fav_folder, library_log_id=lid)
            for lid in missing_log_ids
        ], ignore_conflicts=True)

    extra_log_ids = existing_log_ids - fav_log_ids
    if extra_log_ids:
        FolderItem.objects.filter(folder=fav_folder, library_log_id__in=extra_log_ids).delete()

    return fav_folder

def _sync_user_log_to_favorites_folder(user_log):
    fav_folder = get_or_create_favorites_folder(user_log.user)
    if user_log.is_favorite:
        FolderItem.objects.get_or_create(folder=fav_folder, library_log=user_log)
    else:
        FolderItem.objects.filter(folder=fav_folder, library_log=user_log).delete()

@login_required
def media_detail_view(request, media_id):
    media = get_object_or_404(Media, id=media_id)
    user_log = UserLibraryLog.objects.filter(user=request.user, media=media).first()
    back_url = _get_safe_library_back_url(
        request,
        request.POST.get('back') or request.GET.get('back') or request.META.get('HTTP_REFERER'),
    )

    is_reading = (media.media_type or '').strip().lower() in ('manga', 'novel', 'light novel')
    if is_reading:
        status_options = [
            ('reading', 'Reading'),
            ('plan to read', 'Plan to Read'),
            ('completed', 'Completed'),
            ('on hold', 'On Hold'),
            ('dropped', 'Dropped'),
        ]
        rewatch_label = 'Rereads'
        rewatch_noun = 'reread'
    else:
        status_options = [
            ('watching', 'Watching'),
            ('plan to watch', 'Plan to Watch'),
            ('completed', 'Completed'),
            ('on hold', 'On Hold'),
            ('dropped', 'Dropped'),
        ]
        rewatch_label = 'Rewatches'
        rewatch_noun = 'rewatch'

    if request.method == 'POST':
        action = request.POST.get('action', 'save_all')
        if action == 'add_to_library':
            default_status = 'plan to read' if is_reading else 'plan to watch'
            user_log, created = UserLibraryLog.objects.get_or_create(
                user=request.user,
                media=media,
                defaults={'status': default_status}
            )
            messages.success(request, f'Added "{media.media_title}" to your library!')
            return redirect(_build_detail_redirect_url(media.id, back_url))

        elif action == 'remove_from_library':
            if user_log:
                user_log.delete()
                messages.info(request, f'Removed "{media.media_title}" from your library.')
            return redirect(back_url)

        elif action == 'save_all':
            if not user_log:
                default_status = 'plan to read' if is_reading else 'plan to watch'
                user_log = UserLibraryLog.objects.create(
                    user=request.user,
                    media=media,
                    status=default_status
                )

            status_val = (request.POST.get('status') or '').strip().lower()
            if status_val in ALLOWED_STATUSES:
                user_log.status = status_val

            rate_val = request.POST.get('personal_rate')
            if rate_val in (None, '', '0', 0):
                user_log.personal_rate = None
            else:
                clamped_rate = clamp_int(rate_val, 1, 5)
                if clamped_rate is not None:
                    user_log.personal_rate = clamped_rate

            rewatch_val = request.POST.get('rewatch_count')
            if rewatch_val is not None:
                clamped_rewatch = clamp_int(rewatch_val, 0, MAX_REWATCH_COUNT)
                if clamped_rewatch is not None:
                    user_log.rewatch_count = clamped_rewatch

            user_log.media_note = request.POST.get('media_note', '').strip()[:MAX_NOTE_LENGTH]
            user_log.is_favorite = ('is_favorite' in request.POST)
            user_log.save()
            _sync_user_log_to_favorites_folder(user_log)
            messages.success(request, f'Updated your log for "{media.media_title}".')
            return redirect(_build_detail_redirect_url(media.id, back_url))

    context = {
        'media': media,
        'safe_media_image': sanitize_image_url(media.media_image),
        'user_log': user_log,
        'is_in_library': user_log is not None,
        'status_options': status_options,
        'is_reading': is_reading,
        'rewatch_label': rewatch_label,
        'rewatch_noun': rewatch_noun,
        'back_url': back_url,
    }
    return render(request, 'library/media_detail.html', context)

@login_required
def update_library_log_view(request, media_id):
    """
    Live API endpoint for instant client-side toggling:
    - Status toggle
    - Star rate toggle (1 to 5)
    - Rewatch count increment/decrement
    - Favorite heart toggle
    - Personal comments/notes save
    """
    if request.method != 'POST':
        return JsonResponse({'error': 'POST required'}, status=405)

    limited, _ = is_rate_limited(request, 'library_update', limit=60, window_seconds=60)
    if limited:
        return JsonResponse({'error': 'Rate limit exceeded. Please try again shortly.'}, status=429)

    media = get_object_or_404(Media, id=media_id)
    user_log = UserLibraryLog.objects.filter(user=request.user, media=media).first()

    data = {}
    if request.content_type == 'application/json':
        try:
            parsed = json.loads(request.body.decode('utf-8'))
        except Exception:
            return JsonResponse({'error': 'Invalid JSON payload'}, status=400)
        if not isinstance(parsed, dict):
            return JsonResponse({'error': 'JSON payload must be an object'}, status=400)
        data = parsed
    else:
        data = request.POST

    action = data.get('action')
    is_reading = (media.media_type or '').strip().lower() in ('manga', 'novel', 'light novel')
    default_status = 'plan to read' if is_reading else 'plan to watch'
    req_status = (str(data.get('status') or '').strip().lower())
    initial_status = req_status if req_status in ALLOWED_STATUSES else default_status

    with transaction.atomic():
        if not user_log:
            try:
                with transaction.atomic():
                    user_log, _ = UserLibraryLog.objects.get_or_create(
                        user=request.user,
                        media=media,
                        defaults={'status': initial_status},
                    )
            except IntegrityError:
                user_log = UserLibraryLog.objects.get(user=request.user, media=media)

        if action == 'toggle_favorite':
            user_log.is_favorite = not user_log.is_favorite
            user_log.save(update_fields=['is_favorite'])
            _sync_user_log_to_favorites_folder(user_log)

        elif action == 'set_status':
            new_status = str(data.get('status') or '').strip().lower()
            if new_status in ALLOWED_STATUSES:
                user_log.status = new_status
                user_log.save(update_fields=['status'])

        elif action == 'set_rate':
            rate_val = data.get('personal_rate')
            if rate_val in (None, '', '0', 0):
                user_log.personal_rate = None
            else:
                clamped_rate = clamp_int(rate_val, 1, 5)
                if clamped_rate is not None:
                    user_log.personal_rate = clamped_rate
            user_log.save(update_fields=['personal_rate'])

        elif action == 'increment_rewatch':
            UserLibraryLog.objects.filter(pk=user_log.pk).update(
                rewatch_count=Least(MAX_REWATCH_COUNT, F('rewatch_count') + 1)
            )
            user_log.refresh_from_db(fields=['rewatch_count'])

        elif action == 'decrement_rewatch':
            UserLibraryLog.objects.filter(pk=user_log.pk).update(
                rewatch_count=Greatest(0, F('rewatch_count') - 1)
            )
            user_log.refresh_from_db(fields=['rewatch_count'])

        elif action == 'save_note':
            raw_note = data.get('media_note', '')
            user_log.media_note = (raw_note if isinstance(raw_note, str) else str(raw_note or '')).strip()[:MAX_NOTE_LENGTH]
            user_log.save(update_fields=['media_note'])

        elif action == 'save_all' or not action:
            if 'status' in data and data.get('status'):
                new_status = str(data.get('status') or '').strip().lower()
                if new_status in ALLOWED_STATUSES:
                    user_log.status = new_status
            if 'personal_rate' in data:
                r = data.get('personal_rate')
                if r in (None, '', '0', 0):
                    user_log.personal_rate = None
                else:
                    clamped_rate = clamp_int(r, 1, 5)
                    if clamped_rate is not None:
                        user_log.personal_rate = clamped_rate
            if 'rewatch_count' in data:
                clamped_rewatch = clamp_int(data.get('rewatch_count', 0), 0, MAX_REWATCH_COUNT)
                if clamped_rewatch is not None:
                    user_log.rewatch_count = clamped_rewatch
            if 'media_note' in data:
                raw_note = data.get('media_note', '')
                user_log.media_note = (raw_note if isinstance(raw_note, str) else str(raw_note or '')).strip()[:MAX_NOTE_LENGTH]
            if 'is_favorite' in data:
                fav = data.get('is_favorite')
                user_log.is_favorite = (fav is True or str(fav).lower() in ('true', '1'))
            user_log.save()
            if 'is_favorite' in data:
                _sync_user_log_to_favorites_folder(user_log)

    return JsonResponse({
        'success': True,
        'is_in_library': True,
        'status': user_log.status,
        'status_display': user_log.status.title(),
        'personal_rate': user_log.personal_rate,
        'rewatch_count': user_log.rewatch_count,
        'media_note': user_log.media_note,
        'is_favorite': user_log.is_favorite,
    })


@login_required
def folder_list_view(request):
    get_or_create_favorites_folder(request.user)

    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'folder_create', limit=20, window_seconds=60)
        if limited:
            messages.error(request, 'Too many folder creation requests. Please wait a moment.')
            return redirect('library:folder_list')

        if LibraryFolder.objects.filter(user=request.user).count() >= MAX_CUSTOM_FOLDERS:
            messages.error(request, f'You have reached the maximum limit of {MAX_CUSTOM_FOLDERS} folders.')
            return redirect('library:folder_list')

        name = request.POST.get('name', '').strip()
        description = request.POST.get('description', '').strip()[:200]

        if not name:
            messages.error(request, 'Folder name is required.')
            return redirect('library:folder_list')

        if len(name) > 60:
            messages.error(request, 'Folder name cannot exceed 60 characters.')
            return redirect('library:folder_list')

        if name.lower() == 'favorites' or LibraryFolder.objects.filter(user=request.user, name__iexact=name).exists():
            messages.error(request, f'A folder named "{name}" already exists.')
            return redirect('library:folder_list')

        try:
            folder = LibraryFolder.objects.create(
                user=request.user,
                name=name,
                description=description,
            )
        except IntegrityError:
            messages.error(request, f'A folder named "{name}" already exists.')
            return redirect('library:folder_list')
        messages.success(request, f'Folder "{folder.name}" created successfully!')
        return redirect('library:folder_detail', folder_id=folder.id)

    folders = (
        LibraryFolder.objects
        .filter(user=request.user)
        .annotate(item_count=Count('items'))
        .prefetch_related(
            Prefetch(
                'items',
                queryset=FolderItem.objects.select_related('library_log__media').only(
                    'id',
                    'folder_id',
                    'added_at',
                    'library_log__id',
                    'library_log__media__id',
                    'library_log__media__media_image',
                    'library_log__media__media_title',
                ).order_by('-added_at'),
                to_attr='preview_items',
            )
        )
        .order_by(
            Case(
                When(name__iexact='favorites', then=Value(0)),
                default=Value(1),
                output_field=IntegerField(),
            ),
            '-created_at',
        )
    )

    return render(request, 'library/folder_list.html', {
        'folders': folders,
    })


@login_required
def folder_detail_view(request, folder_id):
    folder = get_object_or_404(LibraryFolder, id=folder_id, user=request.user)
    is_favorites_folder = (folder.name.lower() == 'favorites')
    if is_favorites_folder:
        get_or_create_favorites_folder(request.user)

    items = list(folder.items.select_related('library_log__media').order_by('-added_at'))

    if is_favorites_folder:
        existing_log_ids = [item.library_log_id for item in items]
        available_logs = (
            UserLibraryLog.objects
            .filter(user=request.user)
            .exclude(id__in=existing_log_ids)
            .select_related('media')
            .order_by('media__media_title')
        )
    else:
        other_custom_log_ids = set(
            FolderItem.objects
            .filter(folder__user=request.user)
            .exclude(folder__name__iexact='favorites')
            .values_list('library_log_id', flat=True)
        )
        available_logs = (
            UserLibraryLog.objects
            .filter(user=request.user)
            .exclude(id__in=other_custom_log_ids)
            .select_related('media')
            .order_by('media__media_title')
        )

    return render(request, 'library/folder_detail.html', {
        'folder': folder,
        'items': items,
        'available_logs': list(available_logs),
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'is_favorites_folder': is_favorites_folder,
    })


@login_required
def folder_delete_view(request, folder_id):
    folder = get_object_or_404(LibraryFolder, id=folder_id, user=request.user)
    if folder.name.lower() == 'favorites':
        messages.error(request, 'The Favorites collection is a default collection and cannot be deleted.')
        return redirect('library:folder_list')

    if request.method == 'POST':
        name = folder.name
        folder.delete()
        messages.success(request, f'Folder "{name}" was deleted.')
        return redirect('library:folder_list')
    return redirect('library:folder_detail', folder_id=folder_id)


@login_required
def folder_add_items_view(request, folder_id):
    folder = get_object_or_404(LibraryFolder, id=folder_id, user=request.user)
    if request.method == 'POST':
        is_json = (
            request.content_type == 'application/json'
            or request.headers.get('x-requested-with') == 'XMLHttpRequest'
        )
        limited, _ = is_rate_limited(request, 'folder_items_mutate', limit=30, window_seconds=60)
        if limited:
            err = 'Too many requests. Please wait a moment and try again.'
            if is_json:
                return JsonResponse({'success': False, 'error': err}, status=429)
            messages.error(request, err)
            return redirect('library:folder_detail', folder_id=folder.id)

        if request.content_type == 'application/json' and request.body:
            try:
                body_data = json.loads(request.body)
            except json.JSONDecodeError:
                return JsonResponse({'success': False, 'error': 'Invalid JSON payload.'}, status=400)
            if not isinstance(body_data, dict):
                return JsonResponse({'success': False, 'error': 'JSON payload must be an object.'}, status=400)
            raw_log_ids = body_data.get('log_ids', [])
            if not isinstance(raw_log_ids, list):
                return JsonResponse({'success': False, 'error': 'log_ids must be a list.'}, status=400)
        else:
            raw_log_ids = request.POST.getlist('log_ids')

        log_ids = _parse_positive_int_ids(raw_log_ids, limit=MAX_BATCH_IDS)

        is_favorites_folder = (folder.name.lower() == 'favorites')
        if is_favorites_folder:
            logs_to_add = UserLibraryLog.objects.filter(user=request.user, id__in=log_ids)
            added_count = 0
            for log in logs_to_add:
                try:
                    with transaction.atomic():
                        _, created = FolderItem.objects.get_or_create(folder=folder, library_log=log)
                except IntegrityError:
                    created = False
                if created:
                    added_count += 1
                if not log.is_favorite:
                    log.is_favorite = True
                    log.save(update_fields=['is_favorite'])
        else:
            other_custom_log_ids = set(
                FolderItem.objects
                .filter(folder__user=request.user)
                .exclude(folder__name__iexact='favorites')
                .values_list('library_log_id', flat=True)
            )
            valid_log_ids = [lid for lid in log_ids if lid not in other_custom_log_ids]
            logs_to_add = UserLibraryLog.objects.filter(user=request.user, id__in=valid_log_ids)
            added_count = 0
            for log in logs_to_add:
                try:
                    with transaction.atomic():
                        _, created = FolderItem.objects.get_or_create(folder=folder, library_log=log)
                except IntegrityError:
                    created = False
                if created:
                    added_count += 1

        if is_json:
            return JsonResponse({'success': True, 'added_count': added_count})

        if added_count > 0:
            messages.success(request, f'Added {added_count} title{"s" if added_count != 1 else ""} to "{folder.name}".')
        else:
            messages.info(request, 'No new titles were added.')

        return redirect('library:folder_detail', folder_id=folder.id)

    return redirect('library:folder_detail', folder_id=folder.id)


@login_required
def folder_remove_items_view(request, folder_id):
    folder = get_object_or_404(LibraryFolder, id=folder_id, user=request.user)
    if request.method == 'POST':
        is_ajax = (
            request.headers.get('x-requested-with') == 'XMLHttpRequest'
            or request.content_type == 'application/json'
            or request.POST.get('format') == 'json'
        )
        limited, _ = is_rate_limited(request, 'folder_items_mutate', limit=30, window_seconds=60)
        if limited:
            err = 'Too many requests. Please wait a moment and try again.'
            if is_ajax:
                return JsonResponse({'success': False, 'error': err}, status=429)
            messages.error(request, err)
            return redirect('library:folder_detail', folder_id=folder.id)

        if request.content_type == 'application/json' and request.body:
            try:
                body_data = json.loads(request.body)
            except json.JSONDecodeError:
                return JsonResponse({'success': False, 'error': 'Invalid JSON payload.'}, status=400)
            if not isinstance(body_data, dict):
                return JsonResponse({'success': False, 'error': 'JSON payload must be an object.'}, status=400)
            raw_item_ids = body_data.get('item_ids', [])
            if not isinstance(raw_item_ids, list):
                return JsonResponse({'success': False, 'error': 'item_ids must be a list.'}, status=400)
        else:
            raw_item_ids = request.POST.getlist('item_ids')

        item_ids = _parse_positive_int_ids(raw_item_ids, limit=MAX_BATCH_IDS)
        items_to_delete = FolderItem.objects.filter(folder=folder, id__in=item_ids)
        is_favorites_folder = (folder.name.lower() == 'favorites')
        if is_favorites_folder:
            removed_log_ids = list(items_to_delete.values_list('library_log_id', flat=True))
            deleted_count, _ = items_to_delete.delete()
            if removed_log_ids:
                UserLibraryLog.objects.filter(user=request.user, id__in=removed_log_ids).update(is_favorite=False)
        else:
            deleted_count, _ = items_to_delete.delete()

        if is_ajax:
            return JsonResponse({'success': True, 'deleted_count': deleted_count})

        messages.success(request, f'Removed {deleted_count} title{"s" if deleted_count != 1 else ""} from "{folder.name}".')
        return redirect('library:folder_detail', folder_id=folder.id)

    return redirect('library:folder_detail', folder_id=folder.id)

