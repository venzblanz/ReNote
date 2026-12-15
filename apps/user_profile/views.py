from django.contrib.auth.decorators import login_required
from django.db.models import Case, Count, IntegerField, Q, Value, When
from django.shortcuts import render
from django.urls import reverse
from django.views.decorators.http import require_GET

from apps.library.secret_mode import is_secret_mode_active
from apps.library.views import attach_folder_preview_items, get_or_create_favorites_folder
from apps.user_library_log.models import LibraryFolder, UserLibraryLog
from .models import Profile


@login_required
@require_GET
def profile_view(request):
    secret_active = is_secret_mode_active(request)
    profile, _ = Profile.objects.get_or_create(user=request.user)

    get_or_create_favorites_folder(request.user, is_secret=secret_active)
    fav_name_lower = 'secret favorites' if secret_active else 'favorites'
    profile_folders = list(
        LibraryFolder.objects
        .filter(user=request.user, is_deleted=False, is_secret=secret_active)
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
        .order_by(
            Case(
                When(name__iexact=fav_name_lower, then=Value(0)),
                default=Value(1),
                output_field=IntegerField(),
            ),
            '-created_at',
        )
    )
    attach_folder_preview_items(profile_folders, secret_active=secret_active, per_folder=4)

    recent_activity = list(
        UserLibraryLog.objects
        .filter(user=request.user, is_deleted=False, is_secret=secret_active)
        .select_related('media')
        .order_by('-updated_at', '-date_added')[:8]
    )
    share_profile_url = request.build_absolute_uri(reverse('public_profile', args=[request.user.username]))

    return render(request, 'user_profile/profile.html', {
        'profile': profile,
        'profile_folders': profile_folders,
        'recent_activity': recent_activity,
        'share_profile_url': share_profile_url,
        'profile_is_public': profile.is_public,
    })
