"""User-scoped cache key and invalidation helpers."""

from django.core.cache import cache

AVATAR_CACHE_TTL = 300


def user_avatar_cache_key(user_id):
    """Return a user-scoped cache key for the header/profile avatar filename."""
    return f'renote:u:{user_id}:avatar'


def invalidate_user_avatar_cache(user_id):
    """Invalidate cached avatar filename when a user updates their profile."""
    if user_id:
        cache.delete(user_avatar_cache_key(user_id))
