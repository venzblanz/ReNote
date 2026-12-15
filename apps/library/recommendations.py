from collections import defaultdict
from urllib.parse import urlencode
from django.urls import reverse
from apps.media_catalog.models import Media
from apps.user_library_log.models import UserLibraryLog
from renote.security import sanitize_image_url


def compute_taste_profile(user, is_secret: bool = False, preloaded_logs: list | None = None) -> dict:
    """
    Compute quantitative & behavioral genre/format taste weights from the user's logs.
    Weights incorporate personal star ratings, favorites, rewatch/replay loyalty, and drop penalties.
    """
    logs = (
        list(preloaded_logs)
        if preloaded_logs is not None
        else list(
            UserLibraryLog.objects.filter(
                user=user,
                is_deleted=False,
                is_secret=is_secret,
            ).select_related('media')
        )
    )

    genre_weights = defaultdict(float)
    type_weights = defaultdict(float)
    genre_pos_counts = defaultdict(int)
    rated_vals = []
    completed_count = 0
    dropped_count = 0
    fav_count = 0

    for log in logs:
        status = (log.status or '').strip().lower()
        mtype = (log.media.media_type or 'anime').strip().lower()

        weight = 0.7
        if status == 'completed':
            weight += 1.5
            completed_count += 1
        elif status in ('watching', 'reading', 'listening'):
            weight += 1.2
        elif status.startswith('plan to'):
            weight += 0.5
        elif status == 'on hold':
            weight += 0.2
        elif status == 'dropped':
            weight -= 2.2
            dropped_count += 1

        if log.personal_rate is not None:
            rated_vals.append(float(log.personal_rate))
            weight += (float(log.personal_rate) - 2.5) * 1.6

        if log.is_favorite:
            weight += 3.0
            fav_count += 1

        rewatches = max(0, int(log.rewatch_count or 0))
        if rewatches > 0:
            weight += min(rewatches, 5) * 0.7

        type_weights[mtype] += max(0.0, weight)

        for raw_g in (log.media.genre or []):
            if not isinstance(raw_g, str):
                continue
            g = raw_g.strip()
            if not g:
                continue
            genre_weights[g.lower()] += weight
            if weight > 0:
                genre_pos_counts[g.lower()] += 1

    sorted_genres = sorted(
        [(g, w) for g, w in genre_weights.items() if w > 0],
        key=lambda item: item[1],
        reverse=True,
    )
    max_w = sorted_genres[0][1] if sorted_genres else 1.0
    norm_genres = {g: round(w / max_w, 4) for g, w in sorted_genres}

    avg_rating = round(sum(rated_vals) / len(rated_vals), 2) if rated_vals else None
    completion_pct = int(round((completed_count / len(logs)) * 100)) if logs else 0

    top_affinities = [
        {'genre': g.title(), 'strength': int(round((w / max_w) * 100)), 'count': genre_pos_counts[g]}
        for g, w in sorted_genres[:5]
    ]

    if not logs:
        persona = 'Getting Started'
    elif completed_count >= max(3, len(logs) // 2) and fav_count >= 2:
        persona = 'Curated Completionist'
    elif len(sorted_genres) >= 6:
        persona = 'Cross-Genre Explorer'
    elif sorted_genres:
        persona = f'{sorted_genres[0][0].title()} Enthusiast'
    else:
        persona = 'Collector'

    return {
        'total_logs': len(logs),
        'completed_count': completed_count,
        'dropped_count': dropped_count,
        'fav_count': fav_count,
        'avg_rating': avg_rating,
        'completion_pct': completion_pct,
        'persona': persona,
        'genre_weights': norm_genres,
        'type_weights': dict(type_weights),
        'top_affinities': top_affinities,
    }


def get_suggested_titles(
    user,
    is_secret: bool = False,
    limit: int = 12,
    media_type: str = '',
    preloaded_logs: list | None = None,
) -> dict:
    """
    Score catalog titles not yet in the user's library against their taste profile.
    """
    taste = compute_taste_profile(user, is_secret=is_secret, preloaded_logs=preloaded_logs)
    saved_media_ids = set(
        UserLibraryLog.objects.filter(user=user, is_deleted=False).values_list('media_id', flat=True)
    )

    qs = Media.objects.exclude(id__in=saved_media_ids)
    mtype_filter = (media_type or '').strip().lower()
    if mtype_filter in ('anime', 'manga', 'movie', 'novel', 'music'):
        qs = qs.filter(media_type__iexact=mtype_filter)

    candidates = list(qs.order_by('-media_rate', '-id')[:400])
    genre_weights = taste['genre_weights']
    type_weights = taste['type_weights']
    max_type_w = max(type_weights.values()) if type_weights else 1.0

    scored = []
    for m in candidates:
        m_genres = [str(g).strip() for g in (m.genre or []) if isinstance(g, str) and g.strip()]
        matched_genres = []
        genre_score = 0.0
        for g in m_genres:
            gw = genre_weights.get(g.lower(), 0.0)
            if gw > 0:
                genre_score += gw
                matched_genres.append((g, gw))

        if genre_weights and not matched_genres and len(candidates) > limit:
            # Keep non-matching titles as lower fallback only if needed
            base_fit = 0.0
        else:
            matched_genres.sort(key=lambda x: x[1], reverse=True)
            base_fit = min(1.0, genre_score / max(1.0, min(3, len(m_genres)) * 0.72))

        mtype_key = (m.media_type or 'anime').strip().lower()
        type_fit = (type_weights.get(mtype_key, 0.0) / max_type_w) if max_type_w > 0 else 0.0
        comm_rate = float(m.media_rate) if m.media_rate is not None else 7.0
        comm_fit = max(0.0, min(1.0, (comm_rate - 5.0) / 5.0))

        if genre_weights:
            raw_pct = 48 + (base_fit * 36) + (type_fit * 8) + (comm_fit * 7)
        else:
            raw_pct = 55 + (comm_fit * 35)
        match_pct = int(max(45, min(99, round(raw_pct))))

        reason_parts = []
        if matched_genres:
            top_names = [g for g, _ in matched_genres[:2]]
            reason_parts.append(f"Matches {' & '.join(top_names)}")
        if not reason_parts:
            reason_parts.append(f"Popular {mtype_key.title()} pick")

        scored.append({
            'id': m.id,
            'media_id': m.id,
            'external_id': m.external_id,
            'media_type': mtype_key,
            'title': m.media_title,
            'image': sanitize_image_url(m.media_image),
            'media_rate': float(m.media_rate) if m.media_rate is not None else None,
            'genres': m_genres[:3],
            'match_pct': match_pct,
            'reason': ' • '.join(reason_parts),
            'add_url': f"{reverse('library:add')}?{urlencode({'q': m.media_title, 'media_type': mtype_key})}",
            'save_payload': {
                'external_id': m.external_id,
                'media_type': mtype_key,
                'media_title': m.media_title,
                'media_description': (m.media_description or '')[:500],
                'media_image': sanitize_image_url(m.media_image),
                'media_rate': float(m.media_rate) if m.media_rate is not None else '',
                'genre': m_genres,
            },
            '_sort_key': (len(matched_genres), base_fit, match_pct, comm_rate),
        })

    scored.sort(key=lambda item: item['_sort_key'], reverse=True)
    for item in scored:
        item.pop('_sort_key', None)

    return {
        'taste': taste,
        'suggestions': scored[:limit],
    }
