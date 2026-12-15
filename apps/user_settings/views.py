import logging
from django.shortcuts import render, redirect
from django.contrib.auth.decorators import login_required
from django.contrib import messages
from django.contrib.auth import update_session_auth_hash, logout
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.validators import validate_email
from django.core.exceptions import ValidationError
from .models import UserSettings
from apps.user_profile.models import Profile, AVAILABLE_AVATARS
from apps.accounts.models import User
from django.http import JsonResponse
from django.conf import settings
from apps.library.management.commands.sync_db import run_database_sync
from renote.cache_utils import invalidate_user_avatar_cache
from renote.security import is_rate_limited, normalize_and_validate_username

logger = logging.getLogger(__name__)

@login_required
def settings_view(request):
    settings_obj, _ = UserSettings.objects.get_or_create(user=request.user)
    profile, _ = Profile.objects.get_or_create(user=request.user)

    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'settings_post', limit=10, window_seconds=300)
        if limited:
            messages.error(request, 'Too many settings updates. Please wait a few minutes and try again.')
            return redirect('user_settings:settings')

        user = request.user
        updated_any = False

        raw_new_username = request.POST.get('username', '').strip()
        if raw_new_username and raw_new_username != user.username:
            try:
                new_username = normalize_and_validate_username(raw_new_username)
            except ValidationError as exc:
                messages.error(request, exc.messages[0])
                return redirect('user_settings:settings')

            if User.objects.filter(username__iexact=new_username).exclude(pk=user.pk).exists():
                messages.error(request, f'Username "{new_username}" is already taken.')
                return redirect('user_settings:settings')
            user.username = new_username
            updated_any = True

        current_pw = request.POST.get('current_password', '')
        new_email = request.POST.get('email', '').strip().lower()
        if new_email and new_email != (user.email or '').lower():
            if not current_pw or not user.check_password(current_pw):
                messages.error(request, 'Please enter your current password below to change your email address.')
                return redirect('user_settings:settings')
            try:
                validate_email(new_email)
            except ValidationError:
                messages.error(request, 'Please enter a valid email address.')
                return redirect('user_settings:settings')

            if User.objects.filter(email__iexact=new_email).exclude(pk=user.pk).exists():
                messages.error(request, f'Email "{new_email}" is already in use by another account.')
                return redirect('user_settings:settings')
            user.email = new_email
            updated_any = True

        new_pw = request.POST.get('new_password', '')
        confirm_pw = request.POST.get('confirm_password', '')

        if new_pw or confirm_pw:
            if not current_pw or not user.check_password(current_pw):
                messages.error(request, 'Current password is incorrect.')
                return redirect('user_settings:settings')
            if new_pw != confirm_pw:
                messages.error(request, 'New passwords do not match.')
                return redirect('user_settings:settings')
            try:
                validate_password(new_pw, user=user)
            except ValidationError as exc:
                for msg in exc.messages:
                    messages.error(request, msg)
                return redirect('user_settings:settings')

            user.set_password(new_pw)
            user.save()
            update_session_auth_hash(request, user)
            messages.success(request, 'Password changed successfully!')
            updated_any = True
        elif updated_any:
            user.save()

        profile.profile_name = request.POST.get('profile_name', '').strip()[:30]
        profile.bio = request.POST.get('bio', '').strip()[:200]
        profile.data_privacy_consent = request.POST.get('data_privacy_consent') == 'on'
        selected_avatar = request.POST.get('profile_image', '').strip()
        if selected_avatar and selected_avatar in AVAILABLE_AVATARS:
            profile.profile_image = selected_avatar
        profile.save()
        invalidate_user_avatar_cache(request.user.pk)

        messages.success(request, 'Settings saved successfully!')
        return redirect('user_settings:settings')

    can_cloud_sync = getattr(settings, 'IS_OFFLINE_CLIENT', False) and (
        request.user.is_staff or request.user.is_superuser
    )

    return render(request, 'user_settings/settings.html', {
        'settings_obj': settings_obj,
        'profile': profile,
        'is_offline_client': can_cloud_sync,
        'active_db_mode': getattr(settings, 'ACTIVE_DB_MODE', 'sqlite'),
    })

@login_required
def deactivate_account_view(request):
    """Deactivate user account (sets is_active=False; requires current password)."""
    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'account_deactivate', limit=10, window_seconds=300)
        if limited:
            messages.error(request, 'Too many requests. Please wait a few minutes.')
            return redirect('user_settings:settings')
        current_pw = request.POST.get('current_password', '')
        if not current_pw or not request.user.check_password(current_pw):
            messages.error(request, 'Please enter your current password to deactivate your account.')
            return redirect('user_settings:settings')
        user = request.user
        user.is_active = False
        user.save(update_fields=['is_active'])
        invalidate_user_avatar_cache(user.pk)
        logout(request)
        messages.info(request, 'Your account has been deactivated. Contact support or an administrator to reactivate it.')
        return redirect('login:login')
    return redirect('user_settings:settings')

@login_required
def delete_account_view(request):
    """Permanently delete user account and associated data (requires DELETE + current password)."""
    if request.method == 'POST':
        limited, _ = is_rate_limited(request, 'account_delete', limit=10, window_seconds=300)
        if limited:
            messages.error(request, 'Too many requests. Please wait a few minutes.')
            return redirect('user_settings:settings')
        current_pw = request.POST.get('current_password', '')
        confirm_text = request.POST.get('confirm_delete', '').strip()
        if not current_pw or not request.user.check_password(current_pw):
            messages.error(request, 'Current password is incorrect. Account deletion cancelled.')
            return redirect('user_settings:settings')
        if confirm_text == 'DELETE':
            user = request.user
            user_pk = user.pk
            username = user.username
            logout(request)
            invalidate_user_avatar_cache(user_pk)
            user.delete()
            messages.success(request, f'Account @{username} and all your library data have been permanently deleted.')
            return redirect('login:login')
        else:
            messages.error(request, 'You must type "DELETE" exactly to confirm account deletion.')
            return redirect('user_settings:settings')
    return redirect('user_settings:settings')

@login_required
def sync_database_view(request):
    if request.method != 'POST':
        return JsonResponse({
            'success': False,
            'error': 'Method not allowed.'
        }, status=405)
    if not getattr(settings, 'IS_OFFLINE_CLIENT', False):
        return JsonResponse({
            'success': False,
            'error': 'Cloud sync is only available on offline client instances.'
        }, status=403)
    if not (request.user.is_staff or request.user.is_superuser):
        return JsonResponse({
            'success': False,
            'error': 'Forbidden. Administrator privileges are required for full-database sync.'
        }, status=403)

    if not cache.add('renote:db_sync_lock', True, timeout=60):
        return JsonResponse({
            'success': False,
            'error': 'Cloud sync is in progress or cooling down. Please wait 60 seconds before syncing again.'
        }, status=429)

    try:
        result = run_database_sync()
    except Exception:
        logger.exception('Unexpected failure in sync_database_view')
        return JsonResponse({
            'success': False,
            'error': 'Database synchronization failed. Please check server logs.'
        }, status=500)

    if not result.get('success'):
        return JsonResponse({
            'success': False,
            'error': result.get('error') or 'Database synchronization failed.'
        }, status=500)
    return JsonResponse(result, status=200)