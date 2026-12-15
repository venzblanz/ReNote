import json
from django.contrib.auth.decorators import login_required
from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.http import require_POST
from apps.user_settings.models import UserSettings
from renote.security import is_rate_limited

SECRET_MODE_SESSION_KEY = 'renote_secret_mode_unlocked'
SECRET_MODE_USER_KEY = 'renote_secret_mode_user_id'
_PIN_EXISTS_CACHE_TTL = 300


def _pin_cache_key(user_id: int) -> str:
    return f"renote:secret_pin_exists:v1:{user_id}"


def invalidate_secret_pin_cache(user_id: int) -> None:
    cache.delete(_pin_cache_key(user_id))


def has_secret_pin(user) -> bool:
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    ck = _pin_cache_key(user.pk)
    cached = cache.get(ck)
    if cached is not None:
        return bool(cached)
    pin_hash = (
        UserSettings.objects.filter(user=user)
        .values_list('secret_pin_hash', flat=True)
        .first()
    )
    exists = bool(pin_hash)
    cache.set(ck, exists, timeout=_PIN_EXISTS_CACHE_TTL)
    return exists


def is_secret_mode_active(request) -> bool:
    user = getattr(request, 'user', None)
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    session = getattr(request, 'session', None)
    if session is None:
        return False
    if session.get(SECRET_MODE_SESSION_KEY) is not True:
        return False
    if session.get(SECRET_MODE_USER_KEY) != user.pk:
        return False
    return has_secret_pin(user)


def activate_secret_mode(request) -> None:
    request.session[SECRET_MODE_SESSION_KEY] = True
    request.session[SECRET_MODE_USER_KEY] = request.user.pk
    request.session.modified = True


def deactivate_secret_mode(request) -> None:
    changed = False
    if SECRET_MODE_SESSION_KEY in request.session:
        del request.session[SECRET_MODE_SESSION_KEY]
        changed = True
    if SECRET_MODE_USER_KEY in request.session:
        del request.session[SECRET_MODE_USER_KEY]
        changed = True
    if changed:
        request.session.modified = True


def _parse_payload(request):
    if request.content_type and 'application/json' in request.content_type:
        try:
            data = json.loads(request.body.decode('utf-8') or '{}')
            if isinstance(data, dict):
                return data
        except (ValueError, UnicodeDecodeError):
            return {}
    return request.POST


def _validate_pin(pin_raw: str) -> str:
    pin = (pin_raw or '').strip()
    if len(pin) < 4 or len(pin) > 24:
        return ''
    return pin


@login_required
@require_POST
def secret_mode_view(request):
    data = _parse_payload(request)
    action = (data.get('action') or '').strip().lower()
    settings_obj, _ = UserSettings.objects.get_or_create(user=request.user)

    if action == 'setup_pin':
        new_pin = _validate_pin(data.get('pin'))
        if not new_pin:
            return JsonResponse(
                {'ok': False, 'error': 'PIN / passcode must be 4 to 24 characters.'},
                status=400,
            )
        if settings_obj.secret_pin_hash:
            limited, retry_after = is_rate_limited(
                request, scope='secret_mode_unlock', limit=8, window_seconds=300
            )
            if limited:
                return JsonResponse(
                    {'ok': False, 'error': f'Too many attempts. Try again in {retry_after}s.'},
                    status=429,
                )
            current_pin = (data.get('current_pin') or '').strip()
            if not current_pin or not check_password(current_pin, settings_obj.secret_pin_hash):
                return JsonResponse(
                    {'ok': False, 'error': 'Current PIN is incorrect.'},
                    status=403,
                )
        settings_obj.secret_pin_hash = make_password(new_pin)
        settings_obj.save(update_fields=['secret_pin_hash', 'updated_at'])
        invalidate_secret_pin_cache(request.user.pk)
        if str(data.get('unlock_now', '1')).lower() in ('1', 'true', 'yes'):
            activate_secret_mode(request)
        return JsonResponse({
            'ok': True,
            'has_pin': True,
            'unlocked': is_secret_mode_active(request),
            'message': 'Incognito Mode passcode updated.',
        })

    if action == 'unlock':
        if not settings_obj.secret_pin_hash:
            return JsonResponse(
                {'ok': False, 'needs_setup': True, 'error': 'Set an Incognito Mode PIN in Settings first.'},
                status=400,
            )
        limited, retry_after = is_rate_limited(
            request, scope='secret_mode_unlock', limit=8, window_seconds=300
        )
        if limited:
            return JsonResponse(
                {'ok': False, 'error': f'Too many attempts. Try again in {retry_after}s.'},
                status=429,
            )
        pin = (data.get('pin') or '').strip()
        if not pin or not check_password(pin, settings_obj.secret_pin_hash):
            return JsonResponse({'ok': False, 'error': 'Incorrect PIN or passcode.'}, status=403)
        activate_secret_mode(request)
        return JsonResponse({
            'ok': True,
            'has_pin': True,
            'unlocked': True,
            'message': 'Incognito Mode unlocked.',
        })

    if action == 'lock':
        deactivate_secret_mode(request)
        return JsonResponse({
            'ok': True,
            'has_pin': bool(settings_obj.secret_pin_hash),
            'unlocked': False,
            'message': 'Returned to Normal Mode.',
        })

    if action == 'disable':
        if not settings_obj.secret_pin_hash:
            deactivate_secret_mode(request)
            return JsonResponse({'ok': True, 'has_pin': False, 'unlocked': False})
        limited, retry_after = is_rate_limited(
            request, scope='secret_mode_unlock', limit=8, window_seconds=300
        )
        if limited:
            return JsonResponse(
                {'ok': False, 'error': f'Too many attempts. Try again in {retry_after}s.'},
                status=429,
            )
        current_pin = (data.get('current_pin') or '').strip()
        if not current_pin or not check_password(current_pin, settings_obj.secret_pin_hash):
            return JsonResponse({'ok': False, 'error': 'Current PIN is required to remove the lock.'}, status=403)
        settings_obj.secret_pin_hash = ''
        settings_obj.save(update_fields=['secret_pin_hash', 'updated_at'])
        invalidate_secret_pin_cache(request.user.pk)
        deactivate_secret_mode(request)
        return JsonResponse({
            'ok': True,
            'has_pin': False,
            'unlocked': False,
            'message': 'Incognito Mode lock removed.',
        })

    return JsonResponse({'ok': False, 'error': 'Unsupported Incognito Mode action.'}, status=400)
