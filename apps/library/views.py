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
from django.utils import timezone
from django.utils.http import url_has_allowed_host_and_scheme
from django.db import IntegrityError, transaction
from django.db.models import Count, F, Prefetch, Q, Subquery, Case, When, Value, IntegerField, Window
from django.db.models.functions import Greatest, Least, RowNumber
from apps.media_catalog.models import Media
from apps.user_library_log.models import UserLibraryLog, LibraryFolder, FolderItem
from renote.security import clamp_int, is_rate_limited, sanitize_genre_list, sanitize_image_url
from apps.library.recommendations import get_suggested_titles
from apps.library.secret_mode import is_secret_mode_active
from apps.library.watch_links import get_legal_watch_links
from .api import enrich_media_tags_if_sparse, search_media_page

logger = logging.getLogger(__name__)

ALLOWED_MEDIA_TYPES = {'anime', 'manga', 'movie', 'novel', 'music'}
ALLOWED_STATUSES = {
    'watching', 'reading', 'listening', 'plan to watch', 'plan to read',
    'plan to listen', 'completed', 'on hold', 'dropped',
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
        'Action', 'Adventure', 'Animation', 'Avant Garde', 'Award Winning', 'Biography',
        'Boys Love', 'Comedy', 'Crime', 'Cyberpunk', 'Dark Fantasy', 'Documentary',
        'Drama', 'Dystopian', 'Ecchi', 'Family', 'Fantasy', 'Girls Love', 'Gourmet',
        'Harem', 'Historical', 'Horror', 'Isekai', 'Josei', 'LitRPG', 'Mahou Shoujo',
        'Martial Arts', 'Mecha', 'Medical', 'Military', 'Music', 'Musical', 'Mystery',
        'Non-Fiction', 'Parody', 'Philosophy', 'Psychological', 'Romance', 'School',
        'Sci-Fi', 'Seinen', 'Shoujo', 'Shounen', 'Slice of Life', 'Space', 'Sports',
        'Super Power', 'Supernatural', 'Suspense', 'Thriller', 'Tragedy', 'Vampire',
        'War', 'Western',
    ],
    'anime': [
        'Action', 'Adventure', 'Avant Garde', 'Award Winning', 'Boys Love', 'Comedy',
        'Cyberpunk', 'Demons', 'Drama', 'Ecchi', 'Fantasy', 'Game', 'Girls Love',
        'Gore', 'Gourmet', 'Harem', 'Historical', 'Horror', 'Idol', 'Isekai', 'Josei',
        'Kids', 'Magic', 'Mahou Shoujo', 'Martial Arts', 'Mecha', 'Medical', 'Military',
        'Music', 'Mystery', 'Mythology', 'Parody', 'Police', 'Post-Apocalyptic',
        'Psychological', 'Reincarnation', 'Reverse Harem', 'Romance', 'Samurai',
        'School', 'Sci-Fi', 'Seinen', 'Shoujo', 'Shounen', 'Slice of Life', 'Space',
        'Sports', 'Super Power', 'Supernatural', 'Survival', 'Suspense', 'Thriller',
        'Time Manipulation', 'Tragedy', 'Vampire', 'Video Games',
    ],
    'manga': [
        'Action', 'Adventure', 'Avant Garde', 'Award Winning', 'Boys Love', 'Comedy',
        'Crime', 'Cyberpunk', 'Demons', 'Doujinshi', 'Drama', 'Ecchi', 'Fantasy',
        'Gender Bender', 'Girls Love', 'Gore', 'Gourmet', 'Harem', 'Historical',
        'Horror', 'Isekai', 'Josei', 'Magic', 'Mahou Shoujo', 'Martial Arts', 'Mecha',
        'Medical', 'Military', 'Music', 'Mystery', 'One-Shot', 'Parody', 'Police',
        'Post-Apocalyptic', 'Psychological', 'Reincarnation', 'Reverse Harem',
        'Romance', 'Samurai', 'School', 'Sci-Fi', 'Seinen', 'Shoujo', 'Shounen',
        'Slice of Life', 'Space', 'Sports', 'Super Power', 'Supernatural', 'Survival',
        'Suspense', 'Thriller', 'Tragedy', 'Vampire', 'Webtoon',
    ],
    'movie': [
        'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime',
        'Cyberpunk', 'Documentary', 'Drama', 'Dystopian', 'Family', 'Fantasy',
        'Film Noir', 'History', 'Horror', 'Martial Arts', 'Music', 'Musical',
        'Mystery', 'Noir', 'Psychological', 'Romance', 'Sci-Fi', 'Short', 'Sport',
        'Superhero', 'Supernatural', 'Suspense', 'Thriller', 'TV Movie', 'War',
        'Western',
    ],
    'novel': [
        'Action', 'Adventure', 'Biography', 'Classics', 'Comedy', 'Crime', 'Cyberpunk',
        'Dark Fantasy', 'Drama', 'Dystopian', 'Fantasy', 'Folklore', 'Gothic', 'Harem',
        'Historical', 'Horror', 'Isekai', 'LitRPG', 'Magic', 'Martial Arts', 'Mecha',
        'Mystery', 'Mythology', 'Non-Fiction', 'Philosophy', 'Poetry', 'Political',
        'Post-Apocalyptic', 'Psychological', 'Reincarnation', 'Romance', 'Sci-Fi',
        'Slice of Life', 'Steampunk', 'Supernatural', 'Suspense', 'Thriller', 'Tragedy',
        'Urban Fantasy', 'Xianxia', 'Young Adult',
    ],
    'music': [
        'Acoustic', 'Alternative', 'Ambient', 'Anime OST', 'Blues', 'Chillhop',
        'City Pop', 'Classical', 'Country', 'Dance', 'Drum & Bass', 'Electronic',
        'Eurobeat', 'Folk', 'Funk', 'Game OST', 'Gospel', 'Hip-Hop', 'House', 'Indie',
        'Instrumental', 'Jazz', 'J-Pop', 'J-Rock', 'K-Pop', 'Latin', 'Lo-Fi', 'Metal',
        'Orchestral', 'Phonk', 'Pop', 'Punk', 'R&B', 'Rap', 'Reggae', 'Rock', 'Shoegaze',
        'Soul', 'Soundtrack', 'Synthwave', 'Techno', 'Trap', 'Vocaloid',
    ],
}

@login_required
def library_view(request):
    secret_active = is_secret_mode_active(request)
    status_filter = (request.GET.get('status') or 'all').strip().lower()
    type_filter = (request.GET.get('type') or request.GET.get('tab') or 'all').strip().lower()
    season_filter = (request.GET.get('season') or 'all').strip().lower()
    year_filter = (request.GET.get('year') or 'all').strip().lower()
    sort_by = (request.GET.get('sort') or 'last_added').strip().lower()
    query_filter = (request.GET.get('q') or '').strip()[:120]
    genres_raw = (request.GET.get('genres') or '').strip()
    selected_genres = [g.strip().lower() for g in genres_raw.split(',') if g.strip()][:15]
    page = clamp_int(request.GET.get('page', 1), 1, 10000, default=1)

    qs = UserLibraryLog.objects.filter(
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    ).select_related('media')
    has_filters = False

    if status_filter == 'in_progress':
        qs = qs.filter(status__in=('watching', 'reading', 'listening', 'in_progress'))
        has_filters = True
    elif status_filter == 'planned':
        qs = qs.filter(status__in=('plan to watch', 'plan to read', 'plan to listen', 'planned'))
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
        total_pages = max(1, math.ceil(total_matching / LIBRARY_PAGE_SIZE)) if total_matching else 1
        if page > total_pages:
            page = total_pages
            start = (page - 1) * LIBRARY_PAGE_SIZE
            end = start + LIBRARY_PAGE_SIZE
        logs_page = matched[start:end]
        has_next = page < total_pages
    else:
        total_matching = qs.count()
        total_pages = max(1, math.ceil(total_matching / LIBRARY_PAGE_SIZE)) if total_matching else 1
        if page > total_pages:
            page = total_pages
            start = (page - 1) * LIBRARY_PAGE_SIZE
            end = start + LIBRARY_PAGE_SIZE
        logs_page = list(qs[start:end])
        has_next = page < total_pages

    for log in logs_page:
        log.safe_image = sanitize_image_url(log.media.media_image)

    total_library_count = (
        UserLibraryLog.objects.filter(
            user=request.user,
            is_deleted=False,
            is_secret=secret_active,
        ).count()
        if has_filters
        else total_matching
    )
    start_index = start + 1 if logs_page else 0
    end_index = start + len(logs_page)
    loaded_through = min(end_index, total_matching)
    has_prev = page > 1
    prev_page = page - 1 if has_prev else None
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
                'added_ts': int(log.date_added.timestamp()) if log.date_added else 0,
                'detail_url': reverse('library:detail', kwargs={'media_id': log.media.id}),
            })
        return JsonResponse({
            'items': items_payload,
            'page': page,
            'total_pages': total_pages,
            'page_size': LIBRARY_PAGE_SIZE,
            'total_matching': total_matching,
            'total_library_count': total_library_count,
            'start_index': start_index,
            'end_index': end_index,
            'loaded_through': loaded_through,
            'has_prev': has_prev,
            'prev_page': prev_page,
            'has_next': has_next,
            'next_page': next_page,
        })

    return render(request, 'library/library.html', {
        'logs': logs_page,
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'page': page,
        'total_pages': total_pages,
        'page_size': LIBRARY_PAGE_SIZE,
        'total_matching': total_matching,
        'total_library_count': total_library_count,
        'start_index': start_index,
        'end_index': end_index,
        'loaded_through': loaded_through,
        'has_prev': has_prev,
        'prev_page': prev_page,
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

    secret_active = is_secret_mode_active(request)
    suggestions_bundle = get_suggested_titles(
        request.user,
        is_secret=secret_active,
        limit=12,
    )

    return render(request, 'library/add_title.html', {
        'results': results,
        'media_type': media_type,
        'query': query,
        'genre': genre,
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'available_genres': MEDIA_GENRES.get(media_type, MEDIA_GENRES['anime']),
        'initial_search_state': response_payload,
        'suggested_titles': suggestions_bundle['suggestions'],
        'taste_profile': suggestions_bundle['taste'],
        'error': error,
    })

def _build_add_back_url(query, media_type, genre, page=1):
    """Build a safe return URL back to the Add Title page with active search filters and page."""
    mtype = (media_type or 'anime').strip().lower()
    if mtype not in ('anime', 'manga', 'movie', 'novel', 'music'):
        mtype = 'anime'

    params = {'media_type': mtype}
    if query:
        params['q'] = query
    if genre and genre.lower() != 'all':
        params['genre'] = genre
    try:
        p = int(page)
    except (TypeError, ValueError):
        p = 1
    if p > 1:
        params['page'] = p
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
            request.POST.get('search_page', '1'),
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
                is_deleted=False,
                is_secret=is_secret_mode_active(request),
            ).first()

    mtype_preview = (media_data.get('media_type') or 'anime').strip().lower()
    return render(request, 'library/media_preview.html', {
        'media': media_data,
        'back_url': raw_item.get('back_url') or reverse('library:add'),
        'is_in_library': existing_log is not None,
        'existing_media': existing_media,
        'existing_log': existing_log,
        'is_reading': mtype_preview in ('manga', 'novel', 'light novel'),
        'is_music': mtype_preview == 'music',
        'legal_watch_links': get_legal_watch_links(media_data),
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

    secret_active = is_secret_mode_active(request)
    mtype = (media.media_type or '').strip().lower()
    if mtype == 'music':
        default_status = 'plan to listen'
    elif mtype in ('manga', 'novel', 'light novel'):
        default_status = 'plan to read'
    else:
        default_status = 'plan to watch'

    try:
        with transaction.atomic():
            log_entry, created = UserLibraryLog.objects.get_or_create(
                user=request.user,
                media=media,
                defaults={'status': default_status, 'is_secret': secret_active}
            )
            if not created and log_entry.is_deleted:
                log_entry.is_deleted = False
                log_entry.is_secret = secret_active
                log_entry.status = default_status
                log_entry.save(update_fields=['is_deleted', 'is_secret', 'status', 'updated_at'])
                created = True
    except IntegrityError:
        log_entry = UserLibraryLog.objects.get(user=request.user, media=media)
        created = False

    if created:
        message = f'Added "{media.media_title}" to your library!'
    elif secret_active and not log_entry.is_secret:
        message = f'"{media.media_title}" is already in your Normal library — open it there to move it to Incognito Mode.'
    else:
        message = f'"{media.media_title}" is already in your library.'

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
    """Return a validated internal return URL preserving query filters and pagination state."""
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
    path = parsed.path or '/'
    allowed_exact = {'/', library_url, '/library/add/', '/profile/'}
    allowed_prefixes = ('/library/folders', '/library/import-history', '/library/import-export', '/library/notifications')
    if path not in allowed_exact and not path.startswith(allowed_prefixes):
        return library_url
    # Preserve relative path + query so filters/page never get lost
    return f"{path}?{parsed.query}" if parsed.query else path


def _back_label_for_url(back_url: str) -> str:
    path = urlparse(back_url or '/library/').path or '/library/'
    if path == '/':
        return 'Back to Dashboard'
    if path.startswith('/library/folders'):
        return 'Back to Folder'
    if path.startswith('/library/add'):
        return 'Back to Search'
    if path.startswith('/library/import-history'):
        return 'Back to Import Job'
    if path.startswith('/library/notifications'):
        return 'Back to Notifications'
    if path.startswith('/profile'):
        return 'Back to Profile'
    return 'Back to Library'

def _build_detail_redirect_url(media_id, back_url):
    detail_url = reverse('library:detail', kwargs={'media_id': media_id})
    if back_url and back_url != reverse('library:list'):
        return f"{detail_url}?{urlencode({'back': back_url})}"
    return detail_url

def attach_folder_preview_items(folders, *, secret_active: bool, per_folder: int = 4):
    """Attach at most `per_folder` active preview FolderItems per folder in one bounded query."""
    folder_list = list(folders)
    if not folder_list:
        return folder_list
    folder_ids = [f.id for f in folder_list]
    ranked = (
        FolderItem.objects.filter(
            folder_id__in=folder_ids,
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=secret_active,
        )
        .annotate(
            _rn=Window(
                expression=RowNumber(),
                partition_by=[F('folder_id')],
                order_by=F('added_at').desc(),
            )
        )
        .filter(_rn__lte=per_folder)
        .select_related('library_log__media')
        .order_by('folder_id', '-added_at')
    )
    by_folder = {}
    for fi in ranked:
        fi.safe_image = sanitize_image_url(fi.library_log.media.media_image)
        by_folder.setdefault(fi.folder_id, []).append(fi)
    for f in folder_list:
        f.preview_items = by_folder.get(f.id, [])
    return folder_list


def get_or_create_favorites_folder(user, is_secret=False):
    folder_name = 'Secret Favorites' if is_secret else 'Favorites'
    folder_desc = (
        'Your incognito favorited titles.'
        if is_secret
        else 'Your favorited anime, manga, movies, novels, and music.'
    )
    try:
        with transaction.atomic():
            fav_folder, _ = LibraryFolder.objects.get_or_create(
                user=user,
                name=folder_name,
                is_secret=is_secret,
                is_deleted=False,
                defaults={'description': folder_desc}
            )
    except IntegrityError:
        fav_folder = LibraryFolder.objects.get(user=user, name=folder_name, is_secret=is_secret, is_deleted=False)
    if fav_folder.is_secret != is_secret:
        fav_folder.is_secret = is_secret
        fav_folder.save(update_fields=['is_secret', 'updated_at'])

    fav_logs = UserLibraryLog.objects.filter(
        user=user,
        is_deleted=False,
        is_secret=is_secret,
        is_favorite=True,
    )
    fav_log_ids = set(fav_logs.values_list('id', flat=True))

    now = timezone.now()
    existing_rows = list(FolderItem.objects.filter(folder=fav_folder).values_list('library_log_id', 'is_deleted'))
    all_existing_ids = {lid for lid, _ in existing_rows}
    soft_deleted_ids = {lid for lid, is_del in existing_rows if is_del}

    restore_ids = fav_log_ids & soft_deleted_ids
    if restore_ids:
        FolderItem.objects.filter(folder=fav_folder, library_log_id__in=restore_ids).update(
            is_deleted=False,
            added_at=now,
            updated_at=now,
        )

    missing_log_ids = fav_log_ids - all_existing_ids
    if missing_log_ids:
        FolderItem.objects.bulk_create([
            FolderItem(folder=fav_folder, library_log_id=lid)
            for lid in missing_log_ids
        ], ignore_conflicts=True)
    # Soft-delete any active items no longer in the same mode or unfavorited
    active_ids = {lid for lid, is_del in existing_rows if not is_del}
    stale_ids = active_ids - fav_log_ids
    if stale_ids:
        FolderItem.objects.filter(folder=fav_folder, library_log_id__in=stale_ids).update(
            is_deleted=True,
            updated_at=now,
        )
    return fav_folder


def _sync_user_log_to_favorites_folder(user_log):
    fav_folder = get_or_create_favorites_folder(user_log.user, is_secret=user_log.is_secret)
    opposite_name = 'Favorites' if user_log.is_secret else 'Secret Favorites'
    now = timezone.now()
    FolderItem.objects.filter(
        folder__user=user_log.user,
        folder__name=opposite_name,
        library_log=user_log,
        is_deleted=False,
    ).update(is_deleted=True, updated_at=now)
    if user_log.is_favorite and not user_log.is_deleted:
        fi, created = FolderItem.objects.get_or_create(folder=fav_folder, library_log=user_log)
        if not created and fi.is_deleted:
            fi.is_deleted = False
            fi.added_at = now
            fi.save(update_fields=['is_deleted', 'added_at', 'updated_at'])
    else:
        FolderItem.objects.filter(folder=fav_folder, library_log=user_log, is_deleted=False).update(
            is_deleted=True,
            updated_at=now,
        )

@login_required
def media_detail_view(request, media_id):
    secret_active = is_secret_mode_active(request)
    from apps.library.secret_mode import has_secret_pin
    pin_configured = has_secret_pin(request.user)
    media = get_object_or_404(Media, id=media_id)
    enrich_media_tags_if_sparse(media)
    user_log = UserLibraryLog.objects.filter(user=request.user, media=media, is_deleted=False).first()
    if user_log and user_log.is_secret and not secret_active:
        messages.info(request, 'Unlock Incognito Mode to view this hidden title.')
        return redirect('library:list')
    back_url = _get_safe_library_back_url(
        request,
        request.POST.get('back') or request.GET.get('back') or request.META.get('HTTP_REFERER'),
    )

    mtype = (media.media_type or '').strip().lower()
    is_reading = mtype in ('manga', 'novel', 'light novel')
    is_music = mtype == 'music'
    if is_music:
        status_options = [
            ('listening', 'Listening'),
            ('plan to listen', 'Plan to Listen'),
            ('completed', 'Completed'),
            ('on hold', 'On Hold'),
            ('dropped', 'Dropped'),
        ]
        rewatch_label = 'Replays'
        rewatch_noun = 'replay'
        default_status = 'plan to listen'
    elif is_reading:
        status_options = [
            ('reading', 'Reading'),
            ('plan to read', 'Plan to Read'),
            ('completed', 'Completed'),
            ('on hold', 'On Hold'),
            ('dropped', 'Dropped'),
        ]
        rewatch_label = 'Rereads'
        rewatch_noun = 'reread'
        default_status = 'plan to read'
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
        default_status = 'plan to watch'

    if request.method == 'POST':
        action = request.POST.get('action', 'save_all')
        if action == 'add_to_library':
            user_log, created = UserLibraryLog.objects.get_or_create(
                user=request.user,
                media=media,
                defaults={'status': default_status, 'is_secret': secret_active}
            )
            if not created and user_log.is_deleted:
                user_log.is_deleted = False
                user_log.is_secret = secret_active
                user_log.status = default_status
                user_log.save(update_fields=['is_deleted', 'is_secret', 'status', 'updated_at'])
            messages.success(request, f'Added "{media.media_title}" to your library!')
            return redirect(_build_detail_redirect_url(media.id, back_url))

        elif action == 'remove_from_library':
            if user_log:
                now = timezone.now()
                user_log.is_deleted = True
                user_log.is_favorite = False
                user_log.save(update_fields=['is_deleted', 'is_favorite', 'updated_at'])
                FolderItem.objects.filter(library_log=user_log).update(
                    is_deleted=True,
                    updated_at=now,
                )
                messages.info(request, f'Removed "{media.media_title}" from your library.')
            return redirect(back_url)

        elif action == 'toggle_secret':
            if not user_log:
                return redirect(_build_detail_redirect_url(media.id, back_url))
            if not pin_configured:
                messages.error(request, 'Set an Incognito Mode PIN in Settings before hiding titles.')
                return redirect(_build_detail_redirect_url(media.id, back_url))
            user_log.is_secret = not user_log.is_secret
            user_log.save(update_fields=['is_secret', 'updated_at'])
            FolderItem.objects.filter(
                library_log=user_log,
                folder__user=request.user,
            ).exclude(folder__is_secret=user_log.is_secret).update(
                is_deleted=True,
                updated_at=timezone.now(),
            )
            _sync_user_log_to_favorites_folder(user_log)
            if user_log.is_secret:
                messages.success(request, f'Moved "{media.media_title}" to Incognito Mode.')
                if not secret_active:
                    return redirect('library:list')
            else:
                messages.success(request, f'Moved "{media.media_title}" back to Normal Library.')
                if secret_active:
                    return redirect('library:list')
            return redirect(_build_detail_redirect_url(media.id, back_url))

        elif action == 'save_all':
            if not user_log:
                user_log, created = UserLibraryLog.objects.get_or_create(
                    user=request.user,
                    media=media,
                    defaults={
                        'status': default_status,
                        'is_secret': secret_active,
                    },
                )
                if not created and user_log.is_deleted:
                    user_log.is_deleted = False
                    user_log.is_secret = secret_active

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
        'is_music': is_music,
        'rewatch_label': rewatch_label,
        'rewatch_noun': rewatch_noun,
        'back_url': back_url,
        'back_label': _back_label_for_url(back_url),
        'legal_watch_links': get_legal_watch_links(media),
        'has_secret_pin': pin_configured,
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

    secret_active = is_secret_mode_active(request)
    media = get_object_or_404(Media, id=media_id)
    user_log = UserLibraryLog.objects.filter(user=request.user, media=media, is_deleted=False).first()
    if user_log and user_log.is_secret and not secret_active:
        return JsonResponse({'error': 'Title is locked in Incognito Mode.'}, status=403)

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
    mtype = (media.media_type or '').strip().lower()
    is_reading = mtype in ('manga', 'novel', 'light novel')
    if mtype == 'music':
        default_status = 'plan to listen'
    elif is_reading:
        default_status = 'plan to read'
    else:
        default_status = 'plan to watch'
    req_status = (str(data.get('status') or '').strip().lower())
    initial_status = req_status if req_status in ALLOWED_STATUSES else default_status

    with transaction.atomic():
        if not user_log:
            try:
                with transaction.atomic():
                    user_log, created = UserLibraryLog.objects.get_or_create(
                        user=request.user,
                        media=media,
                        defaults={'status': initial_status, 'is_secret': secret_active},
                    )
            except IntegrityError:
                user_log = UserLibraryLog.objects.get(user=request.user, media=media)
                created = False
            if not created and user_log.is_deleted:
                user_log.is_deleted = False
                user_log.is_secret = secret_active
                user_log.status = initial_status
                user_log.save(update_fields=['is_deleted', 'is_secret', 'status', 'updated_at'])
            elif not created and user_log.is_secret and not secret_active:
                return JsonResponse({'error': 'Title is locked in Incognito Mode.'}, status=403)

        if action == 'toggle_favorite':
            user_log.is_favorite = not user_log.is_favorite
            user_log.save(update_fields=['is_favorite', 'updated_at'])
            _sync_user_log_to_favorites_folder(user_log)

        elif action == 'set_status':
            new_status = str(data.get('status') or '').strip().lower()
            if new_status in ALLOWED_STATUSES:
                user_log.status = new_status
                user_log.save(update_fields=['status', 'updated_at'])

        elif action == 'set_rate':
            rate_val = data.get('personal_rate')
            if rate_val in (None, '', '0', 0):
                user_log.personal_rate = None
            else:
                clamped_rate = clamp_int(rate_val, 1, 5)
                if clamped_rate is not None:
                    user_log.personal_rate = clamped_rate
            user_log.save(update_fields=['personal_rate', 'updated_at'])

        elif action == 'increment_rewatch':
            UserLibraryLog.objects.filter(pk=user_log.pk).update(
                rewatch_count=Least(MAX_REWATCH_COUNT, F('rewatch_count') + 1),
                updated_at=timezone.now(),
            )
            user_log.refresh_from_db(fields=['rewatch_count', 'updated_at'])

        elif action == 'decrement_rewatch':
            UserLibraryLog.objects.filter(pk=user_log.pk).update(
                rewatch_count=Greatest(0, F('rewatch_count') - 1),
                updated_at=timezone.now(),
            )
            user_log.refresh_from_db(fields=['rewatch_count', 'updated_at'])

        elif action == 'save_note':
            raw_note = data.get('media_note', '')
            user_log.media_note = (raw_note if isinstance(raw_note, str) else str(raw_note or '')).strip()[:MAX_NOTE_LENGTH]
            user_log.save(update_fields=['media_note', 'updated_at'])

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
    secret_active = is_secret_mode_active(request)
    get_or_create_favorites_folder(request.user, is_secret=secret_active)

    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'folder_create', limit=20, window_seconds=60)
        if limited:
            messages.error(request, 'Too many folder creation requests. Please wait a moment.')
            return redirect('library:folder_list')

        if LibraryFolder.objects.filter(user=request.user, is_deleted=False, is_secret=secret_active).count() >= MAX_CUSTOM_FOLDERS:
            messages.error(request, f'You have reached the maximum limit of {MAX_CUSTOM_FOLDERS} folders.')
            return redirect('library:folder_list')

        name = request.POST.get('name', '').strip()
        description = request.POST.get('description', '').strip()[:200]
        raw_visibility = (request.POST.get('visibility') or LibraryFolder.VISIBILITY_PRIVATE).strip().lower()
        if raw_visibility not in (LibraryFolder.VISIBILITY_PRIVATE, LibraryFolder.VISIBILITY_UNLISTED, LibraryFolder.VISIBILITY_PUBLIC):
            raw_visibility = LibraryFolder.VISIBILITY_PRIVATE
        if secret_active:
            raw_visibility = LibraryFolder.VISIBILITY_PRIVATE

        if not name:
            messages.error(request, 'Folder name is required.')
            return redirect('library:folder_list')

        if len(name) > 60:
            messages.error(request, 'Folder name cannot exceed 60 characters.')
            return redirect('library:folder_list')

        if name.lower() in ('favorites', 'secret favorites') or LibraryFolder.objects.filter(
            user=request.user,
            is_deleted=False,
            is_secret=secret_active,
            name__iexact=name,
        ).exists():
            messages.error(request, f'A folder named "{name}" already exists.')
            return redirect('library:folder_list')

        try:
            folder = LibraryFolder.objects.create(
                user=request.user,
                name=name,
                description=description,
                visibility=raw_visibility,
                is_secret=secret_active,
            )
            if folder.visibility != LibraryFolder.VISIBILITY_PRIVATE:
                folder.ensure_share_token()
        except IntegrityError:
            messages.error(request, f'A folder named "{name}" already exists.')
            return redirect('library:folder_list')
        messages.success(request, f'Folder "{folder.name}" created successfully!')
        return redirect('library:folder_detail', folder_id=folder.id)

    fav_name = 'secret favorites' if secret_active else 'favorites'
    folders = list(
        LibraryFolder.objects
        .filter(user=request.user, is_deleted=False, is_secret=secret_active)
        .annotate(
            item_count=Count(
                'items',
                filter=Q(
                    items__is_deleted=False,
                    items__library_log__is_deleted=False,
                    items__library_log__is_secret=secret_active,
                ),
            )
        )
        .order_by(
            Case(
                When(name__iexact=fav_name, then=Value(0)),
                default=Value(1),
                output_field=IntegerField(),
            ),
            '-created_at',
        )
    )
    attach_folder_preview_items(folders, secret_active=secret_active, per_folder=4)

    return render(request, 'library/folder_list.html', {
        'folders': folders,
    })


@login_required
def folder_detail_view(request, folder_id):
    secret_active = is_secret_mode_active(request)
    folder = LibraryFolder.objects.filter(
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    ).first()
    if not folder:
        opposite_exists = LibraryFolder.objects.filter(
            id=folder_id,
            user=request.user,
            is_deleted=False,
            is_secret=not secret_active,
        ).exists()
        if opposite_exists:
            messages.info(
                request,
                'Switched modes — redirected to your current collections.'
                if secret_active
                else 'Unlock Incognito Mode to view that hidden folder.',
            )
            return redirect('library:folder_list')
        folder = get_object_or_404(
            LibraryFolder,
            id=folder_id,
            user=request.user,
            is_deleted=False,
            is_secret=secret_active,
        )
    is_favorites_folder = folder.name.lower() in ('favorites', 'secret favorites')
    if is_favorites_folder:
        get_or_create_favorites_folder(request.user, is_secret=secret_active)

    items = list(
        folder.items.filter(
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=secret_active,
        )
        .select_related('library_log__media')
        .order_by('-added_at')
    )
    for fi in items:
        fi.safe_image = sanitize_image_url(fi.library_log.media.media_image)

    if is_favorites_folder:
        existing_log_ids = [item.library_log_id for item in items]
        available_logs = list(
            UserLibraryLog.objects
            .filter(user=request.user, is_deleted=False, is_secret=secret_active)
            .exclude(id__in=existing_log_ids)
            .select_related('media')
            .order_by('media__media_title')
        )
    else:
        other_custom_log_ids = set(
            FolderItem.objects
            .filter(folder__user=request.user, folder__is_secret=secret_active, is_deleted=False)
            .exclude(folder__name__in=('Favorites', 'Secret Favorites'))
            .values_list('library_log_id', flat=True)
        )
        available_logs = list(
            UserLibraryLog.objects
            .filter(user=request.user, is_deleted=False, is_secret=secret_active)
            .exclude(id__in=other_custom_log_ids)
            .select_related('media')
            .order_by('media__media_title')
        )
    for lg in available_logs:
        lg.safe_image = sanitize_image_url(lg.media.media_image)

    if folder.visibility in (LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED) and not folder.is_secret:
        folder.ensure_share_token()
        folder_share_url = request.build_absolute_uri(reverse('shared_folder', args=[folder.share_token]))
        folder_qr_png_url = reverse('shared_folder_qr', args=[folder.share_token])
    else:
        folder_share_url = ''
        folder_qr_png_url = ''

    return render(request, 'library/folder_detail.html', {
        'folder': folder,
        'items': items,
        'available_logs': available_logs,
        'media_genres': MEDIA_GENRES,
        'media_genres_json': json.dumps(MEDIA_GENRES),
        'is_favorites_folder': is_favorites_folder,
        'folder_share_url': folder_share_url,
        'folder_qr_png_url': folder_qr_png_url,
    })


@login_required
def folder_delete_view(request, folder_id):
    secret_active = is_secret_mode_active(request)
    folder = get_object_or_404(
        LibraryFolder,
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    )
    if folder.name.lower() in ('favorites', 'secret favorites'):
        messages.error(request, 'The Favorites collection is a default collection and cannot be deleted.')
        return redirect('library:folder_list')

    if request.method == 'POST':
        name = folder.name
        now = timezone.now()
        folder.is_deleted = True
        folder.save(update_fields=['is_deleted', 'updated_at'])
        FolderItem.objects.filter(folder=folder, is_deleted=False).update(
            is_deleted=True,
            updated_at=now,
        )
        messages.success(request, f'Folder "{name}" was deleted.')
        return redirect('library:folder_list')
    return redirect('library:folder_detail', folder_id=folder_id)


@login_required
def folder_add_items_view(request, folder_id):
    secret_active = is_secret_mode_active(request)
    folder = get_object_or_404(
        LibraryFolder,
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    )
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

        is_favorites_folder = folder.name.lower() in ('favorites', 'secret favorites')
        now = timezone.now()
        if is_favorites_folder:
            logs_to_add = UserLibraryLog.objects.filter(
                user=request.user,
                is_deleted=False,
                is_secret=secret_active,
                id__in=log_ids,
            )
            added_count = 0
            for log in logs_to_add:
                try:
                    with transaction.atomic():
                        fi, created = FolderItem.objects.get_or_create(folder=folder, library_log=log)
                        if not created and fi.is_deleted:
                            fi.is_deleted = False
                            fi.added_at = now
                            fi.save(update_fields=['is_deleted', 'added_at', 'updated_at'])
                            created = True
                except IntegrityError:
                    created = False
                if created:
                    added_count += 1
                if not log.is_favorite:
                    log.is_favorite = True
                    log.save(update_fields=['is_favorite', 'updated_at'])
        else:
            other_custom_log_ids = set(
                FolderItem.objects
                .filter(folder__user=request.user, folder__is_secret=secret_active, is_deleted=False)
                .exclude(folder__name__in=('Favorites', 'Secret Favorites'))
                .values_list('library_log_id', flat=True)
            )
            valid_log_ids = [lid for lid in log_ids if lid not in other_custom_log_ids]
            logs_to_add = UserLibraryLog.objects.filter(
                user=request.user,
                is_deleted=False,
                is_secret=secret_active,
                id__in=valid_log_ids,
            )
            added_count = 0
            for log in logs_to_add:
                try:
                    with transaction.atomic():
                        fi, created = FolderItem.objects.get_or_create(folder=folder, library_log=log)
                        if not created and fi.is_deleted:
                            fi.is_deleted = False
                            fi.added_at = now
                            fi.save(update_fields=['is_deleted', 'added_at', 'updated_at'])
                            created = True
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
    secret_active = is_secret_mode_active(request)
    folder = get_object_or_404(
        LibraryFolder,
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    )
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
        items_to_delete = FolderItem.objects.filter(folder=folder, id__in=item_ids, is_deleted=False)
        is_favorites_folder = folder.name.lower() in ('favorites', 'secret favorites')
        now = timezone.now()
        if is_favorites_folder:
            removed_log_ids = list(items_to_delete.values_list('library_log_id', flat=True))
            deleted_count = items_to_delete.update(is_deleted=True, updated_at=now)
            if removed_log_ids:
                UserLibraryLog.objects.filter(user=request.user, id__in=removed_log_ids).update(
                    is_favorite=False,
                    updated_at=now,
                )
        else:
            deleted_count = items_to_delete.update(is_deleted=True, updated_at=now)

        if is_ajax:
            return JsonResponse({'success': True, 'deleted_count': deleted_count})

        messages.success(request, f'Removed {deleted_count} title{"s" if deleted_count != 1 else ""} from "{folder.name}".')
        return redirect('library:folder_detail', folder_id=folder.id)

    return redirect('library:folder_detail', folder_id=folder.id)

