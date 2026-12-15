import json
from django.contrib.auth.decorators import login_required
from django.db.models import Count, Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_POST
from apps.accounts.models import User
from apps.library.views import attach_folder_preview_items
from apps.user_library_log.models import LibraryFolder, UserLibraryLog
from apps.user_profile.models import DEFAULT_AVATAR, Profile
from apps.user_profile.qr_card import render_qr_card_png
from renote.security import is_rate_limited, sanitize_image_url


def _build_public_profile_url(request, username: str) -> str:
    return request.build_absolute_uri(reverse('public_profile', args=[username]))


@login_required
@require_POST
def profile_share_settings_view(request):
    profile_obj, _ = Profile.objects.get_or_create(user=request.user)
    profile_obj.ensure_share_token()
    try:
        data = json.loads(request.body.decode('utf-8') or '{}')
    except (ValueError, UnicodeDecodeError):
        data = request.POST

    if 'is_public' in data:
        val = data.get('is_public')
        is_public = val if isinstance(val, bool) else str(val).lower() in ('1', 'true', 'yes', 'on')
        profile_obj.is_public = is_public
        profile_obj.save(update_fields=['is_public', 'updated_at'])

    return JsonResponse({
        'ok': True,
        'is_public': profile_obj.is_public,
        'share_url': _build_public_profile_url(request, request.user.username),
        'qr_png_url': reverse('user_profile:qr_png'),
    })


@login_required
@require_GET
def owner_profile_qr_png_view(request):
    profile_obj, _ = Profile.objects.get_or_create(user=request.user)
    profile_obj.ensure_share_token()
    share_url = _build_public_profile_url(request, request.user.username)
    png_bytes = render_qr_card_png(
        url=share_url,
        handle_text=f"@{request.user.username}",
    )
    resp = HttpResponse(png_bytes, content_type='image/png')
    if request.GET.get('download') == '1':
        resp['Content-Disposition'] = f'attachment; filename="renote-{request.user.username}-qr.png"'
    resp['Cache-Control'] = 'private, max-age=300'
    return resp


@require_GET
def public_profile_view(request, username):
    profile_user = get_object_or_404(User, username__iexact=username, is_active=True)
    profile_obj, _ = Profile.objects.get_or_create(user=profile_user)
    is_owner = request.user.is_authenticated and request.user.pk == profile_user.pk

    display_name = (profile_obj.profile_name or '').strip() or profile_user.username
    if not profile_obj.is_public and not is_owner:
        return render(request, 'user_profile/public_profile.html', {
            'profile_user': profile_user,
            'profile_obj': profile_obj,
            'profile_display_name': display_name,
            'profile_avatar': profile_obj.profile_image or DEFAULT_AVATAR,
            'profile_is_public': profile_obj.is_public,
            'is_owner': is_owner,
            'public_folders': [],
        })

    public_folders = list(
        LibraryFolder.objects.filter(
            user=profile_user,
            is_deleted=False,
            is_secret=False,
            visibility=LibraryFolder.VISIBILITY_PUBLIC,
        )
        .annotate(
            public_item_count=Count(
                'items',
                filter=Q(
                    items__is_deleted=False,
                    items__library_log__is_deleted=False,
                    items__library_log__is_secret=False,
                ),
            )
        )
        .order_by('-updated_at', 'name')
    )
    attach_folder_preview_items(public_folders, secret_active=False, per_folder=4)

    for folder in public_folders:
        folder.ensure_share_token()

    return render(request, 'user_profile/public_profile.html', {
        'profile_user': profile_user,
        'profile_obj': profile_obj,
        'profile_display_name': display_name,
        'profile_avatar': profile_obj.profile_image or DEFAULT_AVATAR,
        'profile_is_public': profile_obj.is_public,
        'is_owner': is_owner,
        'public_folders': public_folders,
    })


@require_GET
def public_profile_qr_png_view(request, username):
    limited, _ = is_rate_limited(request, 'public_qr_render', limit=30, window_seconds=60, include_user=False)
    if limited:
        return HttpResponse(status=429)
    profile_user = get_object_or_404(User, username__iexact=username, is_active=True)
    profile_obj, _ = Profile.objects.get_or_create(user=profile_user)
    is_owner = request.user.is_authenticated and request.user.pk == profile_user.pk
    if not profile_obj.is_public and not is_owner:
        return HttpResponse(status=404)
    share_url = _build_public_profile_url(request, profile_user.username)
    png_bytes = render_qr_card_png(url=share_url, handle_text=f"@{profile_user.username}")
    resp = HttpResponse(png_bytes, content_type='image/png')
    if request.GET.get('download') == '1':
        resp['Content-Disposition'] = f'attachment; filename="renote-{profile_user.username}-qr.png"'
    resp['Cache-Control'] = 'public, max-age=300' if profile_obj.is_public else 'private, max-age=300'
    return resp
