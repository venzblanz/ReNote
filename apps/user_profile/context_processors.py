from django.core.cache import cache
from renote.cache_utils import AVATAR_CACHE_TTL, user_avatar_cache_key
from .models import AVAILABLE_AVATARS, DEFAULT_AVATAR, Profile


def user_avatar_processor(request):
    avatar = DEFAULT_AVATAR
    if getattr(request, 'user', None) and request.user.is_authenticated:
        cache_key = user_avatar_cache_key(request.user.pk)
        cached_avatar = cache.get(cache_key)
        if cached_avatar in AVAILABLE_AVATARS:
            avatar = cached_avatar
        else:
            try:
                profile, _ = Profile.objects.get_or_create(user=request.user)
                av_str = str(profile.profile_image or '').strip()
                avatar = av_str if av_str in AVAILABLE_AVATARS else DEFAULT_AVATAR
                cache.set(cache_key, avatar, timeout=AVATAR_CACHE_TTL)
            except Exception:
                avatar = DEFAULT_AVATAR

    return {
        'user_avatar': avatar,
        'available_avatars': AVAILABLE_AVATARS,
    }
