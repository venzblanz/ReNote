from functools import wraps
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from .models import MobileAuthToken


def _extract_bearer_token(request) -> str:
    auth_header = (request.META.get('HTTP_AUTHORIZATION') or '').strip()
    if auth_header.lower().startswith('bearer '):
        return auth_header[7:].strip()
    return ''


def authenticate_mobile_request(request):
    raw_token = _extract_bearer_token(request)
    if not raw_token:
        return None, None
    token_hash = MobileAuthToken.hash_token(raw_token)
    token_obj = (
        MobileAuthToken.objects.select_related('user')
        .filter(token_hash=token_hash)
        .first()
    )
    if not token_obj or not token_obj.is_valid():
        return None, None
    now = timezone.now()
    if not token_obj.last_used_at or (now - token_obj.last_used_at).total_seconds() > 300:
        MobileAuthToken.objects.filter(pk=token_obj.pk).update(last_used_at=now)
    return token_obj.user, token_obj


def mobile_auth_required(view_func):
    @csrf_exempt
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        user, token_obj = authenticate_mobile_request(request)
        if not user:
            return JsonResponse(
                {'error': 'Authentication required.', 'code': 'unauthorized'},
                status=401,
            )
        request.mobile_user = user
        request.mobile_token = token_obj
        request.user = user
        return view_func(request, *args, **kwargs)

    return _wrapped


def mobile_auth_optional(view_func):
    @csrf_exempt
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        user, token_obj = authenticate_mobile_request(request)
        request.mobile_user = user
        request.mobile_token = token_obj
        if user:
            request.user = user
        return view_func(request, *args, **kwargs)

    return _wrapped
