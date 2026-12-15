import logging
from datetime import datetime
from xml.sax.saxutils import escape as xml_escape
from django.shortcuts import render
from django.http import HttpResponse, JsonResponse
from django.contrib.auth.decorators import login_required
from django.db import connection
from django.db.models import Count, Q
from apps.library.secret_mode import is_secret_mode_active
from apps.user_library_log.models import FolderItem, LibraryFolder, UserLibraryLog
from renote.security import sanitize_image_url

logger = logging.getLogger(__name__)


@login_required
def home_view(request):
    secret_active = is_secret_mode_active(request)
    logs_list = list(
        UserLibraryLog.objects
        .filter(user=request.user, is_deleted=False, is_secret=secret_active)
        .select_related('media')
        .order_by('-date_added')
    )

    user_folders = list(
        LibraryFolder.objects.filter(
            user=request.user,
            is_deleted=False,
            is_secret=secret_active,
        )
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
        .order_by('name')
    )
    fav_folder_name = 'secret favorites' if secret_active else 'favorites'
    fav_folder_id = None
    for f in user_folders:
        if f.name.strip().lower() == fav_folder_name:
            fav_folder_id = f.id
            break

    log_folders_map = {}
    for lid, fid in FolderItem.objects.filter(
        folder__user=request.user,
        folder__is_deleted=False,
        folder__is_secret=secret_active,
        is_deleted=False,
    ).values_list('library_log_id', 'folder_id'):
        log_folders_map.setdefault(lid, []).append(fid)

    folder_counts_live = {}
    for log in logs_list:
        fids = list(log_folders_map.get(log.id, []))
        if log.is_favorite and fav_folder_id and fav_folder_id not in fids:
            fids.append(fav_folder_id)
            log_folders_map[log.id] = fids
        for fid in fids:
            folder_counts_live[fid] = folder_counts_live.get(fid, 0) + 1

    # Put Favorites first, then custom folders alphabetically (always show all user folders)
    sorted_folders = sorted(
        user_folders,
        key=lambda f: (0 if f.id == fav_folder_id else 1, f.name.lower()),
    )
    picker_folders_data = [
        {
            'id': f.id,
            'name': f.name,
            'count': folder_counts_live.get(f.id, f.item_count),
            'is_fav': f.id == fav_folder_id,
        }
        for f in sorted_folders
    ]

    total_count = len(logs_list)
    anime_count = 0
    manga_count = 0
    movie_count = 0
    novel_count = 0
    music_count = 0
    genre_counts = {}
    rewatch_logs = []
    favorites_count = 0
    in_progress_count = 0
    per_type_buckets = {'anime': [], 'manga': [], 'movie': [], 'novel': [], 'music': []}
    picker_items_data = []

    for log in logs_list:
        log.safe_image = sanitize_image_url(log.media.media_image)
        mtype = (log.media.media_type or '').strip().lower()
        normalized_type = 'novel' if mtype in ('novel', 'light novel') else mtype
        if normalized_type == 'anime':
            anime_count += 1
        elif normalized_type == 'manga':
            manga_count += 1
        elif normalized_type == 'movie':
            movie_count += 1
        elif normalized_type == 'novel':
            novel_count += 1
        elif normalized_type == 'music':
            music_count += 1

        if normalized_type in per_type_buckets and len(per_type_buckets[normalized_type]) < 12:
            per_type_buckets[normalized_type].append(log)

        if (log.rewatch_count or 0) > 0:
            rewatch_logs.append(log)
        if log.is_favorite:
            favorites_count += 1
        if (log.status or '').strip().lower() in ('watching', 'reading', 'listening'):
            in_progress_count += 1

        for g in (log.media.genre or []):
            if g:
                genre_counts[g] = genre_counts.get(g, 0) + 1

        picker_items_data.append({
            'title': log.media.media_title,
            'type': (log.media.media_type or 'Title').title(),
            'typeRaw': normalized_type,
            'status': (log.status or '').strip().lower(),
            'folderIds': log_folders_map.get(log.id, []),
            'img': log.safe_image,
            'url': f'/library/media/{log.media.id}/',
        })

    if total_count > 0:
        anime_pct = round((anime_count / total_count) * 100)
        manga_pct = round((manga_count / total_count) * 100)
        movie_pct = round((movie_count / total_count) * 100)
        novel_pct = round((novel_count / total_count) * 100)
        music_pct = round((music_count / total_count) * 100)
    else:
        anime_pct = manga_pct = movie_pct = novel_pct = music_pct = 0

    top_genres_raw = sorted(genre_counts.items(), key=lambda x: x[1], reverse=True)[:4]
    top_genres = []
    for gname, count in top_genres_raw:
        pct = round((count / total_count) * 100) if total_count > 0 else 0
        top_genres.append({'name': gname, 'count': count, 'percent': pct})

    rewatched_media_count = len(rewatch_logs)

    # Top Favorites sorted by highest personal rate, rewatches, and recent date_added (stable sort)
    fav_candidates = [l for l in logs_list if l.is_favorite]
    if fav_candidates:
        fav_logs = sorted(
            fav_candidates,
            key=lambda x: ((x.personal_rate if x.personal_rate is not None else -1), (x.rewatch_count or 0)),
            reverse=True,
        )
    else:
        rated_candidates = [l for l in logs_list if (l.personal_rate or 0) >= 4]
        if rated_candidates:
            fav_logs = sorted(
                rated_candidates,
                key=lambda x: ((x.personal_rate if x.personal_rate is not None else -1), (x.rewatch_count or 0)),
                reverse=True,
            )
        elif logs_list:
            fav_logs = sorted(logs_list, key=lambda x: (x.rewatch_count or 0), reverse=True)
        else:
            fav_logs = []

    featured_log = fav_logs[0] if fav_logs else None
    featured_image = featured_log.safe_image if featured_log else ''
    top_favorites = fav_logs[:6]

    top_favorites_data = []
    for idx, f in enumerate(top_favorites):
        genres_str = ' / '.join([str(g).title() for g in (f.media.genre or [])[:3]]) if f.media.genre else ''
        media_type_lower = (f.media.media_type or 'media').strip().lower()
        media_type_upper = media_type_lower.upper()
        status_upper = (f.status or 'Completed').upper()
        rc = int(f.rewatch_count or 0)
        if rc > 0:
            if media_type_lower == 'music':
                rc_noun = 'REPLAY' if rc == 1 else 'REPLAYS'
            elif media_type_lower in ('manga', 'novel', 'light novel'):
                rc_noun = 'REREAD' if rc == 1 else 'REREADS'
            else:
                rc_noun = 'REWATCH' if rc == 1 else 'REWATCHES'
            rewatches_str = f"{rc} {rc_noun}"
        else:
            rewatches_str = status_upper
        top_favorites_data.append({
            'id': f.media.id,
            'title': f.media.media_title,
            'type': (f.media.media_type or '').title(),
            'type_upper': media_type_upper,
            'image': f.safe_image,
            'rate': f.personal_rate or 0,
            'status': (f.status or '').title(),
            'status_upper': status_upper,
            'status_slug': (f.status or '').lower().replace(' ', '-'),
            'rewatches': f.rewatch_count or 0,
            'rewatches_str': rewatches_str,
            'genres': genres_str,
            'description': f.media.media_description or '',
            'detail_url': f'/library/media/{f.media.id}/',
            'num_str': f"{idx + 1:02d}",
        })

    rewatch_logs.sort(key=lambda x: x.rewatch_count or 0, reverse=True)
    leaderboard = rewatch_logs[:5]

    # Cap rendered DOM cards on Dashboard to <=12 per format while keeping exact format totals
    home_log_ids = {l.id for bucket in per_type_buckets.values() for l in bucket}
    home_logs = [l for l in logs_list if l.id in home_log_ids]
    home_counts = {
        'all': total_count,
        'anime': anime_count,
        'manga': manga_count,
        'movie': movie_count,
        'novel': novel_count,
        'music': music_count,
    }

    show_onboarding_import = bool(request.session.pop('show_onboarding_import', False)) or (
        total_count == 0 and not secret_active
    )

    context = {
        'logs': home_logs,
        'show_onboarding_import': show_onboarding_import,
        'home_counts': home_counts,
        'picker_items_data': picker_items_data,
        'picker_folders_data': picker_folders_data,
        'spotlight_log': featured_log,
        'featured_log': featured_log,
        'featured_image': featured_image,
        'top_favorites': top_favorites,
        'top_favorites_data': top_favorites_data,
        'total_count': total_count,
        'in_progress_count': in_progress_count,
        'rewatched_media_count': rewatched_media_count,
        'favorites_count': favorites_count,
        'anime_count': anime_count,
        'manga_count': manga_count,
        'movie_count': movie_count,
        'novel_count': novel_count,
        'music_count': music_count,
        'anime_pct': anime_pct,
        'manga_pct': manga_pct,
        'movie_pct': movie_pct,
        'novel_pct': novel_pct,
        'music_pct': music_pct,
        'top_genres': top_genres,
        'leaderboard': leaderboard,
    }
    return render(request, 'home/home.html', context)


def healthz_view(request):
    """Lightweight liveness/readiness probe for uptime monitors."""
    if request.method not in ('GET', 'HEAD'):
        return JsonResponse({'status': 'method_not_allowed'}, status=405)
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
    except Exception:
        logger.exception('Health check database connectivity failure')
        resp = JsonResponse({'status': 'degraded', 'database': 'error'}, status=503)
        resp['Cache-Control'] = 'no-store'
        return resp
    resp = JsonResponse({'status': 'ok', 'database': 'ok'}, status=200)
    resp['Cache-Control'] = 'no-store'
    return resp


def custom_404_view(request, exception=None):
    return render(request, '404.html', status=404)


def custom_500_view(request):
    return render(request, '500.html', status=500)


def custom_403_view(request, exception=None):
    return render(request, '403.html', status=403)


def custom_400_view(request, exception=None):
    return render(request, '400.html', status=400)


def robots_txt_view(request):
    """
    Directives for search engine web crawlers. Allows public discovery pages while
    instructing bots to keep private user dashboards and account routes unindexed.
    """
    sitemap_url = request.build_absolute_uri('/sitemap.xml')
    content = f"""User-agent: *
Allow: /login/
Allow: /register/
Allow: /terms/
Allow: /privacy/
Disallow: /admin/
Disallow: /library/
Disallow: /profile/
Disallow: /settings/
Disallow: /s/
Disallow: /healthz/
Disallow: /login/reset/
Disallow: /login/password-reset/
Disallow: /400/
Disallow: /403/
Disallow: /404/
Disallow: /500/

Sitemap: {sitemap_url}
"""
    return HttpResponse(content.strip() + "\n", content_type="text/plain; charset=utf-8")


def sitemap_xml_view(request):
    """
    Standard XML Sitemap listing only public crawlable routes.
    """
    base_url = f"{request.scheme}://{request.get_host()}"
    today = datetime.now().strftime("%Y-%m-%d")

    routes = [
        {"loc": f"{base_url}/login/", "changefreq": "monthly", "priority": "1.0"},
        {"loc": f"{base_url}/register/", "changefreq": "monthly", "priority": "0.9"},
        {"loc": f"{base_url}/terms/", "changefreq": "yearly", "priority": "0.4"},
        {"loc": f"{base_url}/privacy/", "changefreq": "yearly", "priority": "0.4"},
    ]

    xml_lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]

    for r in routes:
        xml_lines.append("  <url>")
        xml_lines.append(f"    <loc>{xml_escape(r['loc'])}</loc>")
        xml_lines.append(f"    <lastmod>{today}</lastmod>")
        xml_lines.append(f"    <changefreq>{r['changefreq']}</changefreq>")
        xml_lines.append(f"    <priority>{r['priority']}</priority>")
        xml_lines.append("  </url>")

    xml_lines.append("</urlset>")
    return HttpResponse("\n".join(xml_lines), content_type="application/xml; charset=utf-8")


def assetlinks_json_view(request):
    """Android App Links verification manifest for QR deep links (/u/* and /s/folder/*)."""
    import os
    package_name = (os.environ.get('ANDROID_APP_PACKAGE') or 'com.renote.app').strip()
    raw_fps = (os.environ.get('ANDROID_SHA256_FINGERPRINTS') or '').strip()
    fingerprints = [fp.strip() for fp in raw_fps.split(',') if fp.strip()]
    payload = []
    if fingerprints:
        payload.append({
            'relation': ['delegate_permission/common.handle_all_urls'],
            'target': {
                'namespace': 'android_app',
                'package_name': package_name,
                'sha256_cert_fingerprints': fingerprints,
            },
        })
    return JsonResponse(payload, safe=False)


def apple_app_site_association_view(request):
    """iOS Universal Links verification manifest for QR deep links (/u/* and /s/folder/*)."""
    import os
    raw_ids = (os.environ.get('APPLE_APP_IDS') or '').strip()
    app_ids = [aid.strip() for aid in raw_ids.split(',') if aid.strip()]
    payload = {
        'applinks': {
            'apps': [],
            'details': [
                {
                    'appIDs': app_ids,
                    'components': [
                        {'/': '/u/*', 'comment': 'Public user profile QR links'},
                        {'/': '/s/folder/*', 'comment': 'Shared folder QR links'},
                    ],
                }
            ] if app_ids else [],
        }
    }
    return JsonResponse(payload)
