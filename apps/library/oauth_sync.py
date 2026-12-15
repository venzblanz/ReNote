import logging
import os
import secrets
from urllib.parse import urlencode

import requests
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect
from django.urls import reverse
from django.views.decorators.http import require_GET

from apps.library.api import _clean_html, _merge_anilist_genres_and_tags, _parse_date
from apps.library.importer import (
    ANILIST_URL,
    MAX_IMPORT_ITEMS,
    _normalize_status,
    _parse_rating_value,
    recover_stale_import_jobs,
    start_import_job,
)
from apps.library.secret_mode import is_secret_mode_active
from apps.user_library_log.models import ImportJob
from renote.security import sanitize_genre_list, sanitize_image_url

logger = logging.getLogger(__name__)

MAL_AUTH_URL = 'https://myanimelist.net/v1/oauth2/authorize'
MAL_TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token'
MAL_API_BASE = 'https://api.myanimelist.net/v2'

ANILIST_AUTH_URL = 'https://anilist.co/api/v2/oauth/authorize'
ANILIST_TOKEN_URL = 'https://anilist.co/api/v2/oauth/token'


def is_mal_oauth_configured() -> bool:
    return bool((os.environ.get('MAL_CLIENT_ID') or '').strip())


def is_anilist_oauth_configured() -> bool:
    return bool(
        (os.environ.get('ANILIST_CLIENT_ID') or '').strip()
        and (os.environ.get('ANILIST_CLIENT_SECRET') or '').strip()
    )


def fetch_mal_oauth_items(access_token: str, media_type: str = 'anime') -> list[dict]:
    """Fetch authenticated user's anime or manga list from MyAnimeList API v2."""
    is_manga = media_type == 'manga'
    endpoint = f"{MAL_API_BASE}/users/@me/{'mangalist' if is_manga else 'animelist'}"
    mtype_out = 'manga' if is_manga else 'anime'
    headers = {'Authorization': f'Bearer {access_token}'}
    params = {
        'fields': 'list_status,mean,genres,synopsis,main_picture,start_date',
        'limit': 100,
    }
    items = []
    seen = set()
    next_url = endpoint

    for _ in range(3):
        resp = requests.get(
            next_url,
            headers=headers,
            params=params if next_url == endpoint else None,
            timeout=(4.0, 12.0),
        )
        if resp.status_code != 200:
            raise ValueError(f'MyAnimeList API returned status {resp.status_code}.')
        payload = resp.json() or {}
        for row in payload.get('data') or []:
            node = row.get('node') or {}
            ls = row.get('list_status') or {}
            mal_id = str(node.get('id') or '').strip()
            title = (node.get('title') or '').strip()[:255]
            if not title:
                continue
            key = (mtype_out, mal_id or title.lower())
            if key in seen:
                continue
            seen.add(key)
            pic = (node.get('main_picture') or {}).get('large') or (node.get('main_picture') or {}).get('medium') or ''
            genres = [g.get('name', '') for g in (node.get('genres') or []) if isinstance(g, dict)]
            items.append({
                'title': title,
                'media_type': mtype_out,
                'status': _normalize_status(ls.get('status') or '', mtype_out),
                'personal_rate': _parse_rating_value(ls.get('score')),
                'rewatch_count': int(ls.get('num_times_rewatched') or ls.get('num_times_reread') or 0),
                'media_note': (ls.get('comments') or '').strip()[:5000],
                'is_favorite': False,
                'direct_media': {
                    'external_id': f'mal-{mal_id}' if mal_id else f'mal-oauth-{len(items)}',
                    'media_type': mtype_out,
                    'media_title': title,
                    'media_description': _clean_html(node.get('synopsis') or '')[:5000],
                    'media_image': sanitize_image_url(pic),
                    'media_release_date': _parse_date(node.get('start_date') or ''),
                    'media_rate': round(float(node['mean']), 2) if node.get('mean') else None,
                    'genre': sanitize_genre_list(genres),
                },
            })
            if len(items) >= MAX_IMPORT_ITEMS:
                return items
        next_url = (payload.get('paging') or {}).get('next')
        if not next_url:
            break
    return items


def fetch_anilist_oauth_items(access_token: str, media_type: str = 'anime') -> list[dict]:
    """Fetch authenticated user's own AniList library (including private entries) via Viewer query."""
    headers = {
        'Authorization': f'Bearer {access_token}',
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    }
    viewer_resp = requests.post(
        ANILIST_URL,
        headers=headers,
        json={'query': 'query { Viewer { id name } }'},
        timeout=(4.0, 10.0),
    )
    if viewer_resp.status_code != 200:
        raise ValueError(f'AniList authentication check failed ({viewer_resp.status_code}).')
    viewer = ((viewer_resp.json() or {}).get('data') or {}).get('Viewer') or {}
    user_id = viewer.get('id')
    if not user_id:
        raise ValueError('Could not verify your AniList account identity.')

    al_type = 'MANGA' if media_type in ('manga', 'novel') else 'ANIME'
    query = """
    query ($userId: Int!, $type: MediaType) {
      MediaListCollection(userId: $userId, type: $type) {
        lists {
          entries {
            status
            score
            repeat
            notes
            media {
              id
              title { english romaji native }
              description
              coverImage { large }
              averageScore
              genres
              tags { name rank isMediaSpoiler }
              startDate { year month day }
            }
          }
        }
      }
    }
    """
    resp = requests.post(
        ANILIST_URL,
        headers=headers,
        json={'query': query, 'variables': {'userId': int(user_id), 'type': al_type}},
        timeout=(4.0, 12.0),
    )
    if resp.status_code != 200:
        raise ValueError(f'AniList list fetch returned status {resp.status_code}.')
    lists = (((resp.json() or {}).get('data') or {}).get('MediaListCollection') or {}).get('lists') or []
    mtype_out = 'manga' if al_type == 'MANGA' else 'anime'
    items = []
    seen = set()
    for lst in lists:
        for entry in lst.get('entries') or []:
            media = entry.get('media') or {}
            title_obj = media.get('title') or {}
            title = (title_obj.get('english') or title_obj.get('romaji') or title_obj.get('native') or '').strip()[:255]
            ext_id = str(media.get('id') or '').strip()
            if not title:
                continue
            key = (mtype_out, ext_id or title.lower())
            if key in seen:
                continue
            seen.add(key)
            sd = media.get('startDate') or {}
            rel_date = None
            if sd.get('year'):
                rel_date = _parse_date(f"{sd['year']:04d}-{(sd.get('month') or 1):02d}-{(sd.get('day') or 1):02d}")
            items.append({
                'title': title,
                'media_type': mtype_out,
                'status': _normalize_status(entry.get('status') or '', mtype_out),
                'personal_rate': _parse_rating_value(entry.get('score')),
                'rewatch_count': max(0, int(entry.get('repeat') or 0)),
                'media_note': (entry.get('notes') or '').strip()[:5000],
                'is_favorite': False,
                'direct_media': {
                    'external_id': ext_id or f'al-oauth-{len(items)}',
                    'media_type': mtype_out,
                    'media_title': title,
                    'media_description': _clean_html(media.get('description') or '')[:5000],
                    'media_image': sanitize_image_url((media.get('coverImage') or {}).get('large') or ''),
                    'media_release_date': rel_date,
                    'media_rate': round(media['averageScore'] / 10.0, 2) if media.get('averageScore') else None,
                    'genre': _merge_anilist_genres_and_tags(media),
                },
            })
            if len(items) >= MAX_IMPORT_ITEMS:
                return items
    return items


@login_required
@require_GET
def mal_oauth_connect_view(request):
    client_id = (os.environ.get('MAL_CLIENT_ID') or '').strip()
    if not client_id:
        messages.error(
            request,
            'MyAnimeList sign-in is not enabled on this server yet. You can import immediately by uploading a MyAnimeList .xml.gz export.',
        )
        return redirect('library:import_export')

    media_type = 'manga' if (request.GET.get('media_type') or '').lower() == 'manga' else 'anime'
    state = secrets.token_urlsafe(24)
    # MAL OAuth2 PKCE uses code_challenge_method=plain with 43-128 char verifier
    code_verifier = secrets.token_urlsafe(48)[:64]
    request.session['mal_oauth_state'] = state
    request.session['mal_oauth_verifier'] = code_verifier
    request.session['mal_oauth_type'] = media_type
    request.session.modified = True

    redirect_uri = request.build_absolute_uri(reverse('library:mal_oauth_callback'))
    params = urlencode({
        'response_type': 'code',
        'client_id': client_id,
        'state': state,
        'redirect_uri': redirect_uri,
        'code_challenge': code_verifier,
        'code_challenge_method': 'plain',
    })
    return redirect(f'{MAL_AUTH_URL}?{params}')


@login_required
@require_GET
def mal_oauth_callback_view(request):
    expected_state = request.session.pop('mal_oauth_state', '')
    code_verifier = request.session.pop('mal_oauth_verifier', '')
    media_type = request.session.pop('mal_oauth_type', 'anime')
    request.session.modified = True

    incoming_state = (request.GET.get('state') or '').strip()
    code = (request.GET.get('code') or '').strip()
    if not expected_state or not incoming_state or not secrets.compare_digest(expected_state, incoming_state) or not code:
        messages.error(request, 'MyAnimeList login verification failed or was cancelled.')
        return redirect('library:import_export')

    client_id = (os.environ.get('MAL_CLIENT_ID') or '').strip()
    client_secret = (os.environ.get('MAL_CLIENT_SECRET') or '').strip()
    redirect_uri = request.build_absolute_uri(reverse('library:mal_oauth_callback'))
    token_data = {
        'client_id': client_id,
        'code': code,
        'code_verifier': code_verifier,
        'grant_type': 'authorization_code',
        'redirect_uri': redirect_uri,
    }
    if client_secret:
        token_data['client_secret'] = client_secret

    try:
        token_resp = requests.post(MAL_TOKEN_URL, data=token_data, timeout=(4.0, 12.0))
        if token_resp.status_code != 200:
            raise ValueError('Failed to exchange MyAnimeList authorization code.')
        access_token = (token_resp.json() or {}).get('access_token') or ''
        if not access_token:
            raise ValueError('MyAnimeList did not return an access token.')
        items = fetch_mal_oauth_items(access_token, media_type=media_type)
    except Exception as exc:
        logger.warning('MAL OAuth sync failed: %s', exc)
        messages.error(request, f'Could not sync from MyAnimeList: {exc}')
        return redirect('library:import_export')

    if not items:
        messages.info(request, f'Your verified MyAnimeList {media_type} list was empty.')
        return redirect('library:import_export')

    recover_stale_import_jobs(request.user)
    if ImportJob.objects.filter(
        user=request.user,
        status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
    ).exists():
        messages.info(request, 'Another import is already running. Wait for it to finish before starting a new sync.')
        return redirect('library:import_history')

    job = start_import_job(
        user=request.user,
        source='mal_oauth',
        media_type=media_type,
        items=items,
        is_secret=is_secret_mode_active(request),
        run_sync=False,
    )
    messages.success(request, f'Authenticated with MyAnimeList! Importing {len(items)} {media_type} titles in the background.')
    return redirect('library:import_history_detail', job_id=job.id)


@login_required
@require_GET
def anilist_oauth_connect_view(request):
    client_id = (os.environ.get('ANILIST_CLIENT_ID') or '').strip()
    client_secret = (os.environ.get('ANILIST_CLIENT_SECRET') or '').strip()
    if not client_id or not client_secret:
        messages.error(
            request,
            'AniList sign-in is not enabled on this server yet. You can sync immediately using your public AniList username.',
        )
        return redirect('library:import_export')

    media_type = 'manga' if (request.GET.get('media_type') or '').lower() == 'manga' else 'anime'
    state = secrets.token_urlsafe(24)
    request.session['anilist_oauth_state'] = state
    request.session['anilist_oauth_type'] = media_type
    request.session.modified = True

    redirect_uri = request.build_absolute_uri(reverse('library:anilist_oauth_callback'))
    params = urlencode({
        'client_id': client_id,
        'redirect_uri': redirect_uri,
        'response_type': 'code',
        'state': state,
    })
    return redirect(f'{ANILIST_AUTH_URL}?{params}')


@login_required
@require_GET
def anilist_oauth_callback_view(request):
    expected_state = request.session.pop('anilist_oauth_state', '')
    media_type = request.session.pop('anilist_oauth_type', 'anime')
    request.session.modified = True

    incoming_state = (request.GET.get('state') or '').strip()
    code = (request.GET.get('code') or '').strip()
    if not expected_state or not incoming_state or not secrets.compare_digest(expected_state, incoming_state) or not code:
        messages.error(request, 'AniList login verification failed or was cancelled.')
        return redirect('library:import_export')

    client_id = (os.environ.get('ANILIST_CLIENT_ID') or '').strip()
    client_secret = (os.environ.get('ANILIST_CLIENT_SECRET') or '').strip()
    redirect_uri = request.build_absolute_uri(reverse('library:anilist_oauth_callback'))

    try:
        token_resp = requests.post(
            ANILIST_TOKEN_URL,
            json={
                'grant_type': 'authorization_code',
                'client_id': client_id,
                'client_secret': client_secret,
                'redirect_uri': redirect_uri,
                'code': code,
            },
            timeout=(4.0, 12.0),
        )
        if token_resp.status_code != 200:
            raise ValueError('Failed to exchange AniList authorization code.')
        access_token = (token_resp.json() or {}).get('access_token') or ''
        if not access_token:
            raise ValueError('AniList did not return an access token.')
        items = fetch_anilist_oauth_items(access_token, media_type=media_type)
    except Exception as exc:
        logger.warning('AniList OAuth sync failed: %s', exc)
        messages.error(request, f'Could not sync from AniList: {exc}')
        return redirect('library:import_export')

    if not items:
        messages.info(request, f'Your verified AniList {media_type} list was empty.')
        return redirect('library:import_export')

    recover_stale_import_jobs(request.user)
    if ImportJob.objects.filter(
        user=request.user,
        status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
    ).exists():
        messages.info(request, 'Another import is already running. Wait for it to finish before starting a new sync.')
        return redirect('library:import_history')

    job = start_import_job(
        user=request.user,
        source='anilist_oauth',
        media_type=media_type,
        items=items,
        is_secret=is_secret_mode_active(request),
        run_sync=False,
    )
    messages.success(request, f'Authenticated with AniList! Importing {len(items)} {media_type} titles in the background.')
    return redirect('library:import_history_detail', job_id=job.id)
