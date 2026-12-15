import json
from django.contrib.auth.decorators import login_required
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_POST
from renote.security import is_rate_limited, sanitize_image_url
from apps.library.importer import build_shared_folder_export
from apps.library.secret_mode import is_secret_mode_active
from apps.user_library_log.models import FolderItem, LibraryFolder
from apps.user_profile.qr_card import render_qr_card_png


def _build_folder_share_url(request, token: str) -> str:
    if not token:
        return ''
    return request.build_absolute_uri(reverse('shared_folder', args=[token]))


@login_required
@require_POST
def folder_update_view(request, folder_id):
    secret_active = is_secret_mode_active(request)
    folder = LibraryFolder.objects.filter(
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    ).first()
    if not folder:
        return JsonResponse({'ok': False, 'error': 'Folder not found.'}, status=404)

    if request.content_type and 'application/json' in request.content_type:
        try:
            data = json.loads(request.body.decode('utf-8') or '{}')
        except (ValueError, UnicodeDecodeError):
            data = {}
    else:
        data = request.POST

    is_reserved_fav = folder.name.strip().lower() in ('favorites', 'secret favorites')
    if 'name' in data:
        new_name = (data.get('name') or '').strip()[:60]
        if not new_name:
            return JsonResponse({'ok': False, 'error': 'Folder name cannot be empty.'}, status=400)
        if is_reserved_fav and new_name.lower() != folder.name.strip().lower():
            return JsonResponse({'ok': False, 'error': 'The Favorites folder cannot be renamed.'}, status=400)
        if new_name.lower() in ('favorites', 'secret favorites') and not is_reserved_fav:
            return JsonResponse({'ok': False, 'error': 'That folder name is reserved.'}, status=400)
        conflict = (
            LibraryFolder.objects.filter(
                user=request.user,
                is_deleted=False,
                is_secret=secret_active,
                name__iexact=new_name,
            )
            .exclude(id=folder.id)
            .exists()
        )
        if conflict:
            return JsonResponse({'ok': False, 'error': 'You already have a folder with that name.'}, status=409)
        folder.name = new_name

    if 'description' in data:
        folder.description = (data.get('description') or '').strip()[:200]

    if 'visibility' in data:
        vis = (data.get('visibility') or '').strip().lower()
        allowed_vis = {
            LibraryFolder.VISIBILITY_PRIVATE,
            LibraryFolder.VISIBILITY_UNLISTED,
            LibraryFolder.VISIBILITY_PUBLIC,
        }
        if vis not in allowed_vis:
            return JsonResponse({'ok': False, 'error': 'Invalid visibility option.'}, status=400)
        if folder.is_secret and vis != LibraryFolder.VISIBILITY_PRIVATE:
            return JsonResponse(
                {'ok': False, 'error': 'Incognito Mode folders cannot be shared publicly or unlisted.'},
                status=400,
            )
        folder.visibility = vis

    if folder.visibility in (LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED) and not folder.share_token:
        folder.ensure_share_token()

    folder.save()
    share_url = _build_folder_share_url(request, folder.share_token) if folder.visibility != LibraryFolder.VISIBILITY_PRIVATE else ''
    return JsonResponse({
        'ok': True,
        'id': folder.id,
        'name': folder.name,
        'description': folder.description,
        'visibility': folder.visibility,
        'share_url': share_url,
        'qr_png_url': reverse('shared_folder_qr', args=[folder.share_token]) if share_url else '',
    })


@require_GET
def shared_folder_view(request, token):
    folder = get_object_or_404(
        LibraryFolder.objects.select_related('user', 'user__profile'),
        share_token=token,
        is_deleted=False,
        is_secret=False,
        visibility__in=(LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED),
    )
    items_qs = (
        FolderItem.objects.filter(
            folder=folder,
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=False,
        )
        .select_related('library_log__media')
        .order_by('-added_at')
    )
    items = []
    for fi in items_qs:
        fi.safe_image = sanitize_image_url(fi.library_log.media.media_image)
        items.append(fi)

    from apps.library.views import MEDIA_GENRES

    owner_profile = getattr(folder.user, 'profile', None)
    owner_name = ((owner_profile.profile_name if owner_profile else '') or '').strip() or folder.user.username

    return render(request, 'library/shared_folder.html', {
        'folder': folder,
        'items': items,
        'media_genres': MEDIA_GENRES,
        'owner_username': folder.user.username,
        'owner_display_name': owner_name,
        'owner_public_url': reverse('public_profile', args=[folder.user.username]),
        'qr_png_url': reverse('shared_folder_qr', args=[folder.share_token]),
        'export_base_url': reverse('shared_folder_export', args=[folder.share_token]),
        'share_url': _build_folder_share_url(request, folder.share_token),
    })


@require_GET
def shared_folder_export_view(request, token):
    limited, _ = is_rate_limited(request, 'public_folder_export', limit=30, window_seconds=60, include_user=False)
    if limited:
        return HttpResponse(status=429)
    folder = get_object_or_404(
        LibraryFolder.objects.select_related('user'),
        share_token=token,
        is_deleted=False,
        is_secret=False,
        visibility__in=(LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED),
    )
    items = list(
        FolderItem.objects.filter(
            folder=folder,
            is_deleted=False,
            library_log__is_deleted=False,
            library_log__is_secret=False,
        )
        .select_related('library_log__media')
        .order_by('library_log__media__media_type', 'library_log__media__media_title')
    )
    fmt = (request.GET.get('fmt') or 'csv').strip().lower()
    if fmt not in ('csv', 'txt', 'md', 'markdown', 'json'):
        fmt = 'csv'
    content, content_type, filename = build_shared_folder_export(folder, items, fmt=fmt)
    resp = HttpResponse(content, content_type=content_type)
    resp['Content-Disposition'] = f'attachment; filename="{filename}"'
    resp['Cache-Control'] = 'no-store'
    return resp


@require_GET
def shared_folder_qr_png_view(request, token):
    limited, _ = is_rate_limited(request, 'public_qr_render', limit=30, window_seconds=60, include_user=False)
    if limited:
        return HttpResponse(status=429)
    folder = get_object_or_404(
        LibraryFolder.objects.select_related('user'),
        share_token=token,
        is_deleted=False,
        is_secret=False,
        visibility__in=(LibraryFolder.VISIBILITY_PUBLIC, LibraryFolder.VISIBILITY_UNLISTED),
    )
    share_url = _build_folder_share_url(request, folder.share_token)
    png_bytes = render_qr_card_png(
        url=share_url,
        handle_text=folder.name[:24],
        subtitle=f"@{folder.user.username}",
    )
    resp = HttpResponse(png_bytes, content_type='image/png')
    if request.GET.get('download') == '1':
        resp['Content-Disposition'] = f'attachment; filename="renote-folder-{folder.id}-qr.png"'
    cache_scope = 'public' if folder.visibility == LibraryFolder.VISIBILITY_PUBLIC else 'private'
    resp['Cache-Control'] = f'{cache_scope}, max-age=300'
    return resp
