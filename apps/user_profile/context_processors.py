from django.conf import settings
from django.core.cache import cache
from apps.library.secret_mode import has_secret_pin, is_secret_mode_active
from renote.cache_utils import (
    AVATAR_CACHE_TTL,
    user_avatar_cache_key,
    user_display_name_cache_key,
)
from .models import AVAILABLE_AVATARS, DEFAULT_AVATAR, Profile


def user_avatar_processor(request):
    avatar = DEFAULT_AVATAR
    display_name = ''
    if getattr(request, 'user', None) and request.user.is_authenticated:
        display_name = request.user.username
        av_key = user_avatar_cache_key(request.user.pk)
        name_key = user_display_name_cache_key(request.user.pk)
        cached_avatar = cache.get(av_key)
        cached_name = cache.get(name_key)
        if cached_avatar in AVAILABLE_AVATARS and cached_name is not None:
            avatar = cached_avatar
            display_name = cached_name or request.user.username
        else:
            try:
                profile, _ = Profile.objects.get_or_create(user=request.user)
                av_str = str(profile.profile_image or '').strip()
                avatar = av_str if av_str in AVAILABLE_AVATARS else DEFAULT_AVATAR
                prof_name = str(profile.profile_name or '').strip()
                display_name = prof_name or request.user.username
                cache.set(av_key, avatar, timeout=AVATAR_CACHE_TTL)
                cache.set(name_key, prof_name, timeout=AVATAR_CACHE_TTL)
            except Exception:
                avatar = DEFAULT_AVATAR
                display_name = request.user.username

    return {
        'user_avatar': avatar,
        'user_display_name': display_name,
        'available_avatars': AVAILABLE_AVATARS,
        'app_version': getattr(settings, 'APP_VERSION', '3.0.0'),
        'secret_mode_active': is_secret_mode_active(request),
        'has_secret_pin': has_secret_pin(getattr(request, 'user', None)),
    }
