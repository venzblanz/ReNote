from django.shortcuts import render, redirect
from django.contrib.auth.decorators import login_required
from django.contrib import messages
from django.db.models import Count, Prefetch
from .models import Profile, AVAILABLE_AVATARS
from apps.user_library_log.models import UserLibraryLog, LibraryFolder, FolderItem
from apps.library.views import get_or_create_favorites_folder
from renote.cache_utils import invalidate_user_avatar_cache

@login_required
def profile_view(request):
    profile, created = Profile.objects.get_or_create(user=request.user)

    if request.method == 'POST':
        profile.profile_name = request.POST.get('profile_name', '').strip()[:30]
        profile.bio = request.POST.get('bio', '').strip()[:200]
        selected_avatar = request.POST.get('profile_image', '').strip()
        if selected_avatar and selected_avatar in AVAILABLE_AVATARS:
            profile.profile_image = selected_avatar
        profile.save()
        invalidate_user_avatar_cache(request.user.pk)
        messages.success(request, 'Profile updated!')
        return redirect('user_profile:profile')

    user_logs = list(
        UserLibraryLog.objects
        .filter(user=request.user)
        .select_related('media')
        .order_by('-date_added')
    )

    total_titles = len(user_logs)
    anime_count = 0
    manga_count = 0
    movie_count = 0
    novel_count = 0
    total_rewatches = 0
    genre_counts = {}

    for log in user_logs:
        mtype = (log.media.media_type or '').strip().lower()
        if mtype == 'anime':
            anime_count += 1
        elif mtype == 'manga':
            manga_count += 1
        elif mtype == 'movie':
            movie_count += 1
        elif mtype in ('novel', 'light novel'):
            novel_count += 1

        total_rewatches += (log.rewatch_count or 0)

        for g in (log.media.genre or []):
            if g and isinstance(g, str):
                cleaned_g = g.strip()
                if cleaned_g:
                    genre_counts[cleaned_g] = genre_counts.get(cleaned_g, 0) + 1

    if genre_counts:
        top_genres_sorted = sorted(genre_counts.items(), key=lambda x: x[1], reverse=True)
        favorite_genre = top_genres_sorted[0][0]
        favorite_genre_count = top_genres_sorted[0][1]
        top_genres = [{'name': name, 'count': cnt} for name, cnt in top_genres_sorted[:6]]
    else:
        favorite_genre = "None yet"
        favorite_genre_count = 0
        top_genres = []

    favorites_folder = get_or_create_favorites_folder(request.user)
    favorites_folder = (
        LibraryFolder.objects
        .filter(id=favorites_folder.id)
        .annotate(item_count=Count('items'))
        .prefetch_related(
            Prefetch(
                'items',
                queryset=FolderItem.objects.select_related('library_log__media').order_by('-added_at'),
                to_attr='preview_items',
            )
        )
        .first()
    )
    favorites_count = favorites_folder.item_count if favorites_folder else 0

    recent_activity = user_logs[:6]

    context = {
        'profile': profile,
        'total_titles': total_titles,
        'anime_count': anime_count,
        'manga_count': manga_count,
        'movie_count': movie_count,
        'novel_count': novel_count,
        'total_rewatches': total_rewatches,
        'favorite_genre': favorite_genre,
        'favorite_genre_count': favorite_genre_count,
        'top_genres': top_genres,
        'favorites_folder': favorites_folder,
        'favorites_count': favorites_count,
        'recent_activity': recent_activity,
    }
    return render(request, 'user_profile/profile.html', context)
