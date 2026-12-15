"""Shared security, validation, and rate-limiting helpers for ReNote."""

import hashlib
import ipaddress
import re
import time
import unicodedata
from urllib.parse import urlparse

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError


_USERNAME_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$')
_UNSAFE_URL_CHARS_RE = re.compile(r'[\s"\'<>()`\\\x00-\x1f\x7f]')
_BIDI_AND_INVISIBLE_CHARS = frozenset(
    list(range(0x200B, 0x2010))
    + list(range(0x202A, 0x202F))
    + list(range(0x2066, 0x206A))
    + [0x00AD, 0x061C, 0xFEFF]
)


def get_client_ip(request):
    """Return the client IP using configured TRUSTED_PROXY_COUNT without trusting spoofed headers."""
    remote_addr = (request.META.get('REMOTE_ADDR') or '0.0.0.0').strip()
    trusted_proxies = getattr(settings, 'TRUSTED_PROXY_COUNT', 0)
    if trusted_proxies > 0:
        xff = request.META.get('HTTP_X_FORWARDED_FOR', '')
        if xff:
            hops = [h.strip() for h in xff.split(',') if h.strip()]
            if hops:
                idx = max(0, len(hops) - trusted_proxies)
                return hops[idx]
    return remote_addr


def _rate_limit_key(scope, bucket, identifier):
    digest = hashlib.sha256(f'{scope}:{bucket}:{identifier}'.encode('utf-8')).hexdigest()
    return f'renote:rl:{digest}'


def check_rate_limit(scope, identifier, limit, window_seconds):
    """
    Fixed-window cache-backed counter.
    Returns (allowed: bool, retry_after: int).
    """
    now = int(time.time())
    window_slot = now // window_seconds
    retry_after = max(1, (window_slot + 1) * window_seconds - now)
    key = _rate_limit_key(scope, window_slot, str(identifier))

    if cache.add(key, 1, timeout=window_seconds + 5):
        return True, 0
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, timeout=window_seconds + 5)
        return True, 0

    if count > limit:
        return False, retry_after
    return True, 0


def is_rate_limited(request, scope, limit, window_seconds, include_user=True, extra_identifier=None):
    """
    Enforce per-IP and (when authenticated) per-user rate limits so neither
    session rotation nor IP rotation trivially bypasses limits.
    Returns (limited: bool, retry_after: int).
    """
    ip = get_client_ip(request)
    allowed_ip, retry_ip = check_rate_limit(scope, f'ip:{ip}', limit, window_seconds)
    if not allowed_ip:
        return True, retry_ip

    if include_user and getattr(request, 'user', None) and request.user.is_authenticated:
        allowed_user, retry_user = check_rate_limit(scope, f'u:{request.user.pk}', limit, window_seconds)
        if not allowed_user:
            return True, retry_user

    if extra_identifier:
        allowed_extra, retry_extra = check_rate_limit(scope, f'id:{extra_identifier}', limit, window_seconds)
        if not allowed_extra:
            return True, retry_extra

    return False, 0


def normalize_and_validate_username(username):
    """
    Normalize username via NFKC and reject control/bidi/invisible/confusable Unicode,
    whitespace, and out-of-range lengths (enforcing 3..30 ASCII handle chars).
    """
    if not isinstance(username, str):
        raise ValidationError('Username must be text.')

    for ch in username:
        if ord(ch) in _BIDI_AND_INVISIBLE_CHARS or unicodedata.category(ch).startswith('C'):
            raise ValidationError('Username contains invalid or invisible control characters.')

    normalized = unicodedata.normalize('NFKC', username).strip()
    if len(normalized) < 3:
        raise ValidationError('Username must be at least 3 characters long.')
    if len(normalized) > 30:
        raise ValidationError('Username cannot exceed 30 characters.')
    if not _USERNAME_RE.match(normalized):
        raise ValidationError(
            'Username may only contain English letters, numbers, dots, underscores, and hyphens, '
            'and must start with a letter or number.'
        )
    return normalized


def _is_disallowed_ip_or_host(hostname):
    host = (hostname or '').strip().lower()
    if not host or host in ('localhost', 'localhost.localdomain') or host.endswith('.local'):
        return True
    try:
        ip = ipaddress.ip_address(host.strip('[]'))
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        )
    except ValueError:
        return False


def sanitize_image_url(url, max_length=500):
    """
    Validate an external image URL to allow only safe http(s) URLs with no CSS/HTML
    breakout characters, embedded credentials, or private/loopback IP hosts.
    """
    if not isinstance(url, str):
        return ''
    cleaned = url.strip()
    if not cleaned or len(cleaned) > max_length:
        return ''
    if _UNSAFE_URL_CHARS_RE.search(cleaned):
        return ''

    try:
        parsed = urlparse(cleaned)
    except ValueError:
        return ''

    if parsed.scheme.lower() not in ('http', 'https'):
        return ''
    if not parsed.netloc or '@' in parsed.netloc or not parsed.hostname:
        return ''
    if _is_disallowed_ip_or_host(parsed.hostname):
        return ''
    return cleaned


def sanitize_genre_list(raw_genres, max_items=35, max_item_len=40):
    """Deduplicate, clean, and bound a list of genre/tag strings."""
    if not isinstance(raw_genres, (list, tuple)):
        return []
    cleaned = []
    seen = set()
    for item in raw_genres:
        if not isinstance(item, str):
            continue
        val = item.strip()[:max_item_len]
        if not val:
            continue
        low = val.lower()
        if low in seen:
            continue
        seen.add(low)
        cleaned.append(val)
        if len(cleaned) >= max_items:
            break
    return cleaned


def clamp_int(val, min_val, max_val, default=None):
    """Parse val as int and clamp to [min_val, max_val], returning default if unparseable."""
    try:
        parsed = int(val)
    except (ValueError, TypeError):
        return default
    return max(min_val, min(max_val, parsed))
