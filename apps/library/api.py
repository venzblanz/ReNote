import hashlib
import logging
import os
import re
from datetime import date, datetime
from urllib.parse import quote

import requests
from django.conf import settings
from django.core.cache import cache
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

from renote.security import sanitize_genre_list, sanitize_image_url

logger = logging.getLogger(__name__)

USER_AGENT = "renote/1.0 (+https://renote.app; anime-media-tracker)"
DEFAULT_TIMEOUT = (4.0, 10.0)  # (connect_timeout, read_timeout) in seconds
MAX_QUERY_LENGTH = 120
MAX_GENRE_LENGTH = 40

# Provider pagination limits
ANILIST_MAX_PER_PAGE = 50
ANILIST_MAX_DEPTH = 5000
KITSU_PER_PAGE = 20
JIKAN_PER_PAGE = 25
TMDB_MAX_PAGES = 500
OPEN_LIBRARY_PER_PAGE = 50
LOCAL_PER_PAGE = 50
MAX_PAGE_ITEMS = 60

MAL_GENRE_IDS = {
    "action": 1,
    "adventure": 2,
    "avant garde": 5,
    "award winning": 46,
    "boys love": 28,
    "comedy": 4,
    "demons": 6,
    "drama": 8,
    "ecchi": 9,
    "fantasy": 10,
    "girls love": 26,
    "gore": 58,
    "gourmet": 47,
    "harem": 35,
    "historical": 13,
    "horror": 14,
    "isekai": 62,
    "josei": 43,
    "kids": 15,
    "mahou shoujo": 66,
    "martial arts": 17,
    "mecha": 18,
    "medical": 67,
    "military": 38,
    "music": 19,
    "mystery": 7,
    "mythology": 6,
    "parody": 20,
    "police": 39,
    "psychological": 40,
    "reincarnation": 72,
    "reverse harem": 73,
    "romance": 22,
    "samurai": 21,
    "school": 23,
    "sci-fi": 24,
    "seinen": 42,
    "shoujo": 25,
    "shounen": 27,
    "slice of life": 36,
    "space": 29,
    "sports": 30,
    "super power": 31,
    "supernatural": 37,
    "survival": 76,
    "suspense": 41,
    "thriller": 41,
    "vampire": 32,
    "video games": 79,
}

ANILIST_OFFICIAL_GENRES = {
    "action",
    "adventure",
    "comedy",
    "drama",
    "ecchi",
    "fantasy",
    "hentai",
    "horror",
    "mahou shoujo",
    "mecha",
    "music",
    "mystery",
    "psychological",
    "romance",
    "sci-fi",
    "slice of life",
    "sports",
    "supernatural",
    "thriller",
}

TMDB_GENRE_IDS = {
    "action": 28,
    "adventure": 12,
    "animation": 16,
    "comedy": 35,
    "crime": 80,
    "documentary": 99,
    "drama": 18,
    "family": 10751,
    "fantasy": 14,
    "history": 36,
    "historical": 36,
    "horror": 27,
    "music": 10402,
    "musical": 10402,
    "mystery": 9648,
    "romance": 10749,
    "sci-fi": 878,
    "thriller": 53,
    "tv movie": 10770,
    "war": 10752,
    "western": 37,
}

TMDB_GENRE_NAMES = {
    28: "Action",
    12: "Adventure",
    16: "Animation",
    35: "Comedy",
    80: "Crime",
    99: "Documentary",
    18: "Drama",
    10751: "Family",
    14: "Fantasy",
    36: "History",
    27: "Horror",
    10402: "Music",
    9648: "Mystery",
    10749: "Romance",
    878: "Sci-Fi",
    53: "Thriller",
    10770: "TV Movie",
    10752: "War",
    37: "Western",
}


def _get_http_session():
    """Create a persistent requests session configured with connection pooling and retries."""
    session = requests.Session()
    retries = Retry(
        total=2,
        backoff_factor=0.3,
        status_forcelist=[500, 502, 503, 504],
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retries, pool_connections=10, pool_maxsize=20)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update({
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
    })
    return session


_SESSION = _get_http_session()


def _clean_html(text):
    """Strip HTML tags from synopses/descriptions."""
    if not text:
        return ""
    clean = re.sub(r"<[^>]+>", "", text)
    return clean.replace("\n", " ").strip()


def _parse_date(date_str):
    """Best-effort parse of various date string formats into a date object."""
    if not date_str:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S%z", "%Y"):
        try:
            return datetime.strptime(
                date_str[: len(fmt.replace("%", "").replace("z", ""))] if fmt == "%Y" else date_str,
                fmt,
            ).date()
        except (ValueError, TypeError):
            continue
    return None


def _clamp_page(page, max_page=500):
    """Parse and clamp a 1-based page number."""
    try:
        parsed = int(page)
    except (TypeError, ValueError):
        return 1
    return max(1, min(parsed, max_page))


def _normalize_search_results(items, default_media_type="anime", max_items=MAX_PAGE_ITEMS):
    """Sanitize, deduplicate within a page, and bound external catalog items."""
    normalized = []
    seen_keys = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        cleaned = dict(item)
        mtype = str(cleaned.get("media_type") or default_media_type).strip().lower()
        if mtype not in ("anime", "manga", "movie", "novel", "music"):
            mtype = default_media_type
        ext_id = str(cleaned.get("external_id") or "").strip()[:100]
        title = str(cleaned.get("media_title") or "").strip()[:255]
        dedup_key = (mtype, ext_id or title.lower())
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        cleaned["external_id"] = ext_id
        cleaned["media_type"] = mtype
        cleaned["media_title"] = title
        cleaned["media_description"] = str(cleaned.get("media_description") or "").strip()[:5000]
        cleaned["media_image"] = sanitize_image_url(cleaned.get("media_image") or "")
        cleaned["genre"] = sanitize_genre_list(cleaned.get("genre") or [])
        normalized.append(cleaned)
        if len(normalized) >= max_items:
            break
    return normalized


def _build_page_result(
    results,
    *,
    page,
    per_page,
    has_next_page,
    provider,
    total_count=None,
    total_trusted=False,
    depth_limit_reached=False,
    default_media_type="anime",
    error=None,
):
    """Construct a standardized paginated catalog response payload."""
    normalized = _normalize_search_results(
        results,
        default_media_type=default_media_type,
        max_items=max(MAX_PAGE_ITEMS, per_page),
    )
    trusted = bool(total_trusted and isinstance(total_count, int) and total_count >= 0)
    return {
        "results": normalized,
        "page": page,
        "per_page": per_page,
        "has_next_page": bool(has_next_page),
        "next_page": page + 1 if has_next_page else None,
        "provider": provider,
        "total_count": total_count if trusted else None,
        "total_trusted": trusted,
        "depth_limit_reached": bool(depth_limit_reached),
        "error": error,
    }


def _merge_anilist_genres_and_tags(item):
    """Combine AniList primary genres with non-spoiler community tags sorted by relevance rank."""
    combined = list(item.get("genres") or [])
    raw_tags = item.get("tags") or []
    ranked_tags = []
    for tag in raw_tags:
        if not isinstance(tag, dict):
            continue
        if tag.get("isMediaSpoiler"):
            continue
        name = (tag.get("name") or "").strip()
        if not name:
            continue
        rank = tag.get("rank")
        try:
            rank_val = int(rank) if rank is not None else 0
        except (TypeError, ValueError):
            rank_val = 0
        if rank_val >= 35 or len(raw_tags) <= 12:
            ranked_tags.append((rank_val, name))
    ranked_tags.sort(key=lambda pair: pair[0], reverse=True)
    combined.extend(name for _, name in ranked_tags)
    return sanitize_genre_list(combined, max_items=35)


def enrich_media_tags_if_sparse(media):
    """
    Lazily enrich an existing AniList-backed Media row that only has a handful of
    legacy genres so its detail page shows the full non-spoiler tag list.
    """
    import sys

    if not media or len(media.genre or []) > 5:
        return
    if "test" in sys.argv or getattr(settings, "TESTING", False):
        return
    mtype = (media.media_type or "").strip().lower()
    if mtype not in ("anime", "manga", "movie"):
        return
    ext_id = str(media.external_id or "").strip()
    al_id = None
    if ext_id.startswith("al_") and ext_id[3:].isdigit():
        al_id = int(ext_id[3:])
    elif mtype in ("anime", "manga") and ext_id.isdigit():
        al_id = int(ext_id)
    if not al_id:
        return

    cache_key = f"renote:tag_enrich:v1:{media.id}"
    if cache.get(cache_key) is not None:
        return

    al_type = "MANGA" if mtype == "manga" else "ANIME"
    gql = """
    query ($id: Int!, $type: MediaType) {
      Media(id: $id, type: $type) {
        genres
        tags {
          name
          rank
          isMediaSpoiler
        }
      }
    }
    """
    try:
        resp = _SESSION.post(
            "https://graphql.anilist.co",
            json={"query": gql, "variables": {"id": al_id, "type": al_type}},
            headers={"Content-Type": "application/json"},
            timeout=(1.5, 3.0),
        )
        if resp.status_code == 200:
            node = ((resp.json() or {}).get("data") or {}).get("Media") or {}
            merged = _merge_anilist_genres_and_tags({
                "genres": list(media.genre or []) + list(node.get("genres") or []),
                "tags": node.get("tags") or [],
            })
            if len(merged) > len(media.genre or []):
                media.genre = merged
                media.save(update_fields=["genre"])
        cache.set(cache_key, 1, timeout=86400)
    except Exception:
        cache.set(cache_key, 0, timeout=1800)


def _parse_anilist_item(item, media_type):
    """Normalize a single AniList Media GraphQL node."""
    titles = item.get("title") or {}
    media_title = titles.get("english") or titles.get("romaji") or titles.get("native") or ""

    start = item.get("startDate") or {}
    release_date = None
    if start.get("year"):
        try:
            release_date = date(
                start["year"],
                start.get("month") or 1,
                start.get("day") or 1,
            )
        except ValueError:
            pass

    score = item.get("averageScore")
    media_rate = round(score / 10.0, 1) if score is not None else None

    cover = item.get("coverImage") or {}
    img_url = cover.get("extraLarge") or cover.get("large") or ""

    return {
        "external_id": str(item.get("id")),
        "media_type": media_type,
        "media_title": media_title,
        "media_description": _clean_html(item.get("description")),
        "media_image": img_url,
        "media_release_date": release_date,
        "media_rate": media_rate,
        "genre": _merge_anilist_genres_and_tags(item),
    }


def search_anilist(query, media_type, genre=None, page=1, per_page=ANILIST_MAX_PER_PAGE):
    """
    Search AniList GraphQL API for a single page of anime or manga with query and/or genre filter.
    Uses pageInfo.hasNextPage (ignoring total/lastPage) and respects AniList's 5,000-entry Page ceiling.
    """
    page = _clamp_page(page, max_page=200)
    per_page = max(1, min(int(per_page), ANILIST_MAX_PER_PAGE))
    anilist_type = "ANIME" if media_type == "anime" else "MANGA"

    if (page - 1) * per_page >= ANILIST_MAX_DEPTH:
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=False,
            provider="anilist",
            depth_limit_reached=True,
            default_media_type=media_type,
        )

    gql_query = """
    query ($search: String, $type: MediaType, $genre: String, $tag: String, $page: Int, $perPage: Int, $sort: [MediaSort]) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
          currentPage
        }
        media(search: $search, type: $type, genre: $genre, tag: $tag, sort: $sort) {
          id
          title {
            english
            romaji
            native
          }
          description
          coverImage {
            large
            extraLarge
          }
          startDate {
            year
            month
            day
          }
          averageScore
          genres
          tags {
            name
            rank
            isMediaSpoiler
          }
        }
      }
    }
    """
    search_val = query.strip() if query and query.strip() else None
    raw_filter = genre.strip() if genre and genre.strip().lower() != "all" else None
    genre_val = None
    tag_val = None
    if raw_filter:
        if raw_filter.lower() in ANILIST_OFFICIAL_GENRES:
            genre_val = raw_filter
        else:
            tag_val = raw_filter
    sort_val = ["SEARCH_MATCH", "POPULARITY_DESC"] if search_val else ["POPULARITY_DESC"]

    try:
        resp = _SESSION.post(
            "https://graphql.anilist.co",
            json={
                "query": gql_query,
                "variables": {
                    "search": search_val,
                    "type": anilist_type,
                    "genre": genre_val,
                    "tag": tag_val,
                    "page": page,
                    "perPage": per_page,
                    "sort": sort_val,
                },
            },
            headers={"Content-Type": "application/json"},
            timeout=DEFAULT_TIMEOUT,
        )
    except Exception as e:
        logger.warning("AniList request error: %s", e)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=(page > 1),
            provider="anilist",
            default_media_type=media_type,
            error="Couldn't reach AniList right now. Please try again.",
        )

    if resp.status_code == 429:
        logger.warning("AniList rate limit hit (429) on page %s.", page)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=(page > 1),
            provider="anilist",
            default_media_type=media_type,
            error="AniList rate limit reached. Please wait a moment and retry.",
        )

    if resp.status_code != 200:
        logger.warning("AniList query failed with status %s on page %s", resp.status_code, page)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=(page > 1),
            provider="anilist",
            default_media_type=media_type,
            error="AniList returned an unexpected error. Please try again.",
        )

    payload = resp.json() or {}
    p_data = (payload.get("data") or {}).get("Page") or {}
    media_list = p_data.get("media") or []
    page_info = p_data.get("pageInfo") or {}

    raw_has_next = bool(page_info.get("hasNextPage", False))
    depth_reached = raw_has_next and (page * per_page >= ANILIST_MAX_DEPTH)
    has_next_page = raw_has_next and not depth_reached and len(media_list) > 0

    results = [_parse_anilist_item(item, media_type) for item in media_list]
    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next_page,
        provider="anilist",
        total_count=None,
        total_trusted=False,
        depth_limit_reached=depth_reached,
        default_media_type=media_type,
    )


def search_kitsu(query, media_type, genre=None, page=1, per_page=KITSU_PER_PAGE):
    """Fallback paginated search using Kitsu API (supports text and category filtering)."""
    q_clean = (query or "").strip()
    g_clean = genre.strip() if genre and genre.strip().lower() != "all" else None
    if not q_clean and not g_clean:
        return _build_page_result(
            [],
            page=1,
            per_page=per_page,
            has_next_page=False,
            provider="kitsu",
            default_media_type=media_type,
        )

    page = _clamp_page(page, max_page=500)
    per_page = max(1, min(int(per_page), KITSU_PER_PAGE))
    endpoint = "anime" if media_type == "anime" else "manga"
    url = f"https://kitsu.io/api/edge/{endpoint}"

    params = {
        "page[limit]": per_page,
        "page[offset]": (page - 1) * per_page,
    }
    if q_clean:
        params["filter[text]"] = q_clean
    if g_clean:
        params["filter[categories]"] = g_clean

    try:
        resp = _SESSION.get(
            url,
            params=params,
            headers={"Accept": "application/vnd.api+json"},
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code != 200:
            logger.warning("Kitsu returned status %s", resp.status_code)
            return _build_page_result(
                [],
                page=page,
                per_page=per_page,
                has_next_page=(page > 1),
                provider="kitsu",
                default_media_type=media_type,
                error="Kitsu search failed temporarily. Please try again.",
            )
        payload = resp.json() or {}
        data = payload.get("data") or []
    except Exception as e:
        logger.warning("Kitsu request error: %s", e)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=(page > 1),
            provider="kitsu",
            default_media_type=media_type,
            error="Couldn't reach Kitsu right now. Please try again.",
        )

    results = []
    for item in data:
        attrs = item.get("attributes") or {}
        titles = attrs.get("titles") or {}
        media_title = (
            attrs.get("canonicalTitle")
            or titles.get("en")
            or titles.get("en_jp")
            or titles.get("ja_jp")
            or ""
        )
        poster_img = attrs.get("posterImage") or {}
        img_url = poster_img.get("large") or poster_img.get("medium") or ""

        release_date = None
        start_date = attrs.get("startDate")
        if start_date:
            try:
                release_date = datetime.strptime(start_date, "%Y-%m-%d").date()
            except ValueError:
                pass

        rating = attrs.get("averageRating")
        try:
            media_rate = round(float(rating) / 10.0, 1) if rating else None
        except (TypeError, ValueError):
            media_rate = None

        results.append({
            "external_id": str(item.get("id")),
            "media_type": media_type,
            "media_title": media_title,
            "media_description": _clean_html(attrs.get("synopsis")),
            "media_image": img_url,
            "media_release_date": release_date,
            "media_rate": media_rate,
            "genre": [g_clean] if g_clean else [],
        })

    links = payload.get("links") or {}
    has_next_page = bool(links.get("next")) and len(data) > 0
    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next_page,
        provider="kitsu",
        total_count=None,
        total_trusted=False,
        default_media_type=media_type,
    )


def search_jikan(query, media_type, genre=None, page=1, per_page=JIKAN_PER_PAGE):
    """Secondary fallback paginated search using Jikan (MyAnimeList)."""
    q_clean = (query or "").strip()
    g_clean = genre.strip() if genre and genre.strip().lower() != "all" else None
    mal_genre_id = MAL_GENRE_IDS.get(g_clean.lower()) if g_clean else None
    if not q_clean and mal_genre_id is None:
        return _build_page_result(
            [],
            page=1,
            per_page=per_page,
            has_next_page=False,
            provider="jikan",
            default_media_type=media_type,
        )

    page = _clamp_page(page, max_page=500)
    per_page = max(1, min(int(per_page), JIKAN_PER_PAGE))
    url = f"https://api.jikan.moe/v4/{media_type}"
    params = {"page": page, "limit": per_page}
    if q_clean:
        params["q"] = q_clean
    if mal_genre_id is not None:
        params["genres"] = str(mal_genre_id)
        if not q_clean:
            params["order_by"] = "members"
            params["sort"] = "desc"

    try:
        resp = _SESSION.get(url, params=params, timeout=DEFAULT_TIMEOUT)
        if resp.status_code != 200:
            logger.warning("Jikan returned status %s", resp.status_code)
            return _build_page_result(
                [],
                page=page,
                per_page=per_page,
                has_next_page=(page > 1),
                provider="jikan",
                default_media_type=media_type,
                error="Jikan search failed temporarily. Please try again.",
            )
        payload = resp.json() or {}
        data = payload.get("data") or []
    except Exception as e:
        logger.warning("Jikan request error: %s", e)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=(page > 1),
            provider="jikan",
            default_media_type=media_type,
            error="Couldn't reach Jikan right now. Please try again.",
        )

    results = []
    for item in data:
        jikan_tags = []
        for field in ("genres", "explicit_genres", "themes", "demographics"):
            for g in (item.get(field) or []):
                if isinstance(g, dict) and g.get("name"):
                    jikan_tags.append(g["name"])
        results.append({
            "external_id": str(item.get("mal_id")),
            "media_type": media_type,
            "media_title": item.get("title") or "",
            "media_description": _clean_html(item.get("synopsis")),
            "media_image": ((item.get("images") or {}).get("jpg") or {}).get("large_image_url") or "",
            "media_release_date": _parse_date((item.get("aired") or item.get("published") or {}).get("from")),
            "media_rate": item.get("score"),
            "genre": sanitize_genre_list(jikan_tags, max_items=35),
        })

    pagination = payload.get("pagination") or {}
    has_next_page = bool(pagination.get("has_next_page", False)) and len(data) > 0
    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next_page,
        provider="jikan",
        total_count=None,
        total_trusted=False,
        default_media_type=media_type,
    )


def search_free_movies(query, genre=None, page=1, per_page=ANILIST_MAX_PER_PAGE):
    """
    Keyless paginated movie search combining IMDb suggestions (page 1 text search)
    and AniList anime feature films (paginated via pageInfo.hasNextPage).
    """
    page = _clamp_page(page, max_page=200)
    per_page = max(1, min(int(per_page), ANILIST_MAX_PER_PAGE))
    results = []
    seen_ids = set()
    genre_clean = genre.strip() if genre and genre.strip().lower() != "all" else None
    q_clean_text = (query or "").strip()

    if q_clean_text and page == 1:
        try:
            q_clean = re.sub(r"[^a-zA-Z0-9\s]", "", q_clean_text[:MAX_QUERY_LENGTH]).strip().lower()
            q_slug = re.sub(r"\s+", "_", q_clean)[:60].strip("_")
            if q_slug and q_slug[0].isalnum():
                first_char = q_slug[0]
                url = f"https://v3.sg.media-imdb.com/suggestion/{first_char}/{quote(q_slug, safe='_')}.json"
                resp = _SESSION.get(url, timeout=DEFAULT_TIMEOUT)
                if resp.status_code == 200:
                    for item in resp.json().get("d", []):
                        qid = str(item.get("id", ""))
                        if not qid.startswith("tt") or qid in seen_ids:
                            continue
                        seen_ids.add(qid)

                        title = item.get("l") or ""
                        year = item.get("y")
                        qtype = item.get("q") or "movie"
                        stars = item.get("s") or ""
                        img = (item.get("i") or {}).get("imageUrl") or ""

                        release_date = date(year, 1, 1) if year else None
                        desc = (
                            f"Starring: {stars} • Released: {year}"
                            if stars and year
                            else (f"Released: {year}" if year else "Feature Film")
                        )

                        movie_genres = ["Movie", qtype.replace("_", " ").title()]
                        if genre_clean and not any(genre_clean.lower() in g.lower() for g in movie_genres):
                            movie_genres.append(genre_clean)

                        results.append({
                            "external_id": f"imdb_{qid}",
                            "media_type": "movie",
                            "media_title": title,
                            "media_description": desc,
                            "media_image": img,
                            "media_release_date": release_date,
                            "media_rate": None,
                            "genre": movie_genres,
                        })
        except Exception as e:
            logger.warning("IMDb suggestion search failed: %s", e)

    has_next_page = False
    depth_reached = False
    anilist_error = None

    if (page - 1) * per_page >= ANILIST_MAX_DEPTH:
        depth_reached = True
    else:
        try:
            gql_query = """
            query ($search: String, $genre: String, $tag: String, $page: Int, $perPage: Int, $sort: [MediaSort]) {
              Page(page: $page, perPage: $perPage) {
                pageInfo {
                  hasNextPage
                  currentPage
                }
                media(search: $search, genre: $genre, tag: $tag, type: ANIME, format: MOVIE, sort: $sort) {
                  id
                  title { english romaji native }
                  description
                  coverImage { large extraLarge }
                  startDate { year month day }
                  averageScore
                  genres
                  tags { name rank isMediaSpoiler }
                }
              }
            }
            """
            search_val = q_clean_text or None
            al_genre_val = None
            al_tag_val = None
            if genre_clean:
                if genre_clean.lower() in ANILIST_OFFICIAL_GENRES:
                    al_genre_val = genre_clean
                else:
                    al_tag_val = genre_clean
            sort_val = ["SEARCH_MATCH", "POPULARITY_DESC"] if search_val else ["POPULARITY_DESC"]
            resp = _SESSION.post(
                "https://graphql.anilist.co",
                json={
                    "query": gql_query,
                    "variables": {
                        "search": search_val,
                        "genre": al_genre_val,
                        "tag": al_tag_val,
                        "page": page,
                        "perPage": per_page,
                        "sort": sort_val,
                    },
                },
                headers={"Content-Type": "application/json"},
                timeout=DEFAULT_TIMEOUT,
            )
            if resp.status_code == 200:
                p_data = ((resp.json() or {}).get("data") or {}).get("Page") or {}
                data = p_data.get("media") or []
                page_info = p_data.get("pageInfo") or {}
                raw_has_next = bool(page_info.get("hasNextPage", False))
                depth_reached = raw_has_next and (page * per_page >= ANILIST_MAX_DEPTH)
                has_next_page = raw_has_next and not depth_reached and len(data) > 0

                for item in data:
                    aid = f"al_{item.get('id')}"
                    if aid in seen_ids:
                        continue
                    seen_ids.add(aid)
                    parsed = _parse_anilist_item(item, "movie")
                    parsed["external_id"] = aid
                    results.append(parsed)
            else:
                logger.warning("AniList movie search failed with status %s", resp.status_code)
                if not results:
                    anilist_error = "Movie catalog search is temporarily busy. Please try again."
                    has_next_page = page > 1
        except Exception as e:
            logger.warning("AniList movie exploration error: %s", e)
            if not results:
                anilist_error = "Couldn't reach the movie catalog right now. Please try again."
                has_next_page = page > 1

    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next_page,
        provider="free_movies",
        total_count=None,
        total_trusted=False,
        depth_limit_reached=depth_reached,
        default_media_type="movie",
        error=anilist_error,
    )


def search_tmdb(query, genre=None, page=1):
    """
    Paginated TMDB movie search (/search/movie for text, /discover/movie for genre browsing).
    Falls back to keyless search_free_movies when TMDB_API_KEY is unset or empty on page 1.
    """
    api_key = getattr(settings, "TMDB_API_KEY", os.environ.get("TMDB_API_KEY", "")).strip()
    page = _clamp_page(page, max_page=TMDB_MAX_PAGES + 1)

    if not api_key:
        return search_free_movies(query, genre=genre, page=page)

    if page > TMDB_MAX_PAGES:
        return _build_page_result(
            [],
            page=page,
            per_page=20,
            has_next_page=False,
            provider="tmdb",
            depth_limit_reached=True,
            default_media_type="movie",
        )

    q_clean = (query or "").strip()
    g_clean = genre.strip() if genre and genre.strip().lower() != "all" else None
    genre_id = TMDB_GENRE_IDS.get(g_clean.lower()) if g_clean else None

    if not q_clean and genre_id is None:
        return search_free_movies(query, genre=genre, page=page)

    try:
        if q_clean:
            endpoint = "https://api.themoviedb.org/3/search/movie"
            params = {
                "api_key": api_key,
                "query": q_clean,
                "page": page,
                "include_adult": "false",
            }
        else:
            endpoint = "https://api.themoviedb.org/3/discover/movie"
            params = {
                "api_key": api_key,
                "with_genres": genre_id,
                "page": page,
                "sort_by": "popularity.desc",
                "include_adult": "false",
            }

        resp = _SESSION.get(endpoint, params=params, timeout=DEFAULT_TIMEOUT)
        if resp.status_code != 200:
            if page == 1:
                return search_free_movies(query, genre=genre, page=page)
            return _build_page_result(
                [],
                page=page,
                per_page=20,
                has_next_page=True,
                provider="tmdb",
                default_media_type="movie",
                error="TMDB returned an error. Please try again.",
            )

        payload = resp.json() or {}
        raw_results = payload.get("results") or []
        results = []
        for item in raw_results:
            item_genre_ids = item.get("genre_ids") or []
            if q_clean and genre_id is not None and genre_id not in item_genre_ids:
                continue
            poster = item.get("poster_path")
            mapped_genres = [TMDB_GENRE_NAMES[gid] for gid in item_genre_ids if gid in TMDB_GENRE_NAMES]
            results.append({
                "external_id": str(item.get("id")),
                "media_type": "movie",
                "media_title": item.get("title") or "",
                "media_description": _clean_html(item.get("overview")),
                "media_image": f"https://image.tmdb.org/t/p/w500{poster}" if poster else "",
                "media_release_date": _parse_date(item.get("release_date")),
                "media_rate": item.get("vote_average"),
                "genre": mapped_genres,
            })

        if not results and page == 1 and not (q_clean and genre_id):
            return search_free_movies(query, genre=genre, page=page)

        raw_total_pages = int(payload.get("total_pages") or 1)
        capped_pages = min(raw_total_pages, TMDB_MAX_PAGES)
        depth_reached = page >= TMDB_MAX_PAGES and raw_total_pages > TMDB_MAX_PAGES
        has_next_page = page < capped_pages and len(raw_results) > 0

        raw_total_results = payload.get("total_results")
        total_trusted = (
            not (q_clean and genre_id is not None)
            and raw_total_pages <= TMDB_MAX_PAGES
            and isinstance(raw_total_results, int)
        )

        return _build_page_result(
            results,
            page=page,
            per_page=20,
            has_next_page=has_next_page,
            provider="tmdb",
            total_count=raw_total_results if total_trusted else None,
            total_trusted=total_trusted,
            depth_limit_reached=depth_reached,
            default_media_type="movie",
        )
    except Exception as e:
        logger.warning("TMDB search error: %s", e)
        if page == 1:
            return search_free_movies(query, genre=genre, page=page)
        return _build_page_result(
            [],
            page=page,
            per_page=20,
            has_next_page=True,
            provider="tmdb",
            default_media_type="movie",
            error="Couldn't reach TMDB right now. Please try again.",
        )


def search_open_library(query, genre=None, page=1, per_page=OPEN_LIBRARY_PER_PAGE):
    """Paginated Open Library search for novels and books with query and/or genre (subject)."""
    page = _clamp_page(page, max_page=500)
    per_page = max(1, min(int(per_page), OPEN_LIBRARY_PER_PAGE))
    offset = (page - 1) * per_page

    q_clean = (query or "").strip()[:MAX_QUERY_LENGTH]
    genre_raw = (genre or "").strip()[:MAX_GENRE_LENGTH]
    genre_clean = genre_raw if genre_raw and genre_raw.lower() != "all" else None

    if not q_clean and genre_clean:
        try:
            subj = re.sub(r"[^a-z0-9_-]", "", genre_clean.lower().replace(" ", "_"))[:MAX_GENRE_LENGTH]
            if not subj:
                subj = "fiction"
            resp = _SESSION.get(
                f"https://openlibrary.org/subjects/{quote(subj, safe='_-')}.json",
                params={"limit": per_page, "offset": offset},
                timeout=DEFAULT_TIMEOUT,
            )
            if resp.status_code == 200:
                payload = resp.json() or {}
                works = payload.get("works") or []
                results = []
                for item in works[:per_page]:
                    cover_id = item.get("cover_id")
                    year = item.get("first_publish_year")
                    img = f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else ""
                    raw_subjects = [genre_clean] + list(item.get("subject") or [])[:20]
                    results.append({
                        "external_id": item.get("key") or "",
                        "media_type": "novel",
                        "media_title": item.get("title") or "",
                        "media_description": "",
                        "media_image": sanitize_image_url(img),
                        "media_release_date": _parse_date(str(year)) if year else None,
                        "media_rate": None,
                        "genre": sanitize_genre_list(raw_subjects, max_items=25),
                    })
                work_count = payload.get("work_count")
                if isinstance(work_count, int) and work_count > 0:
                    has_next = len(works) > 0 and (offset + len(works) < work_count)
                else:
                    has_next = len(works) >= per_page
                return _build_page_result(
                    results,
                    page=page,
                    per_page=per_page,
                    has_next_page=has_next,
                    provider="open_library",
                    total_count=None,
                    total_trusted=False,
                    default_media_type="novel",
                )
            elif page > 1:
                return _build_page_result(
                    [],
                    page=page,
                    per_page=per_page,
                    has_next_page=True,
                    provider="open_library",
                    default_media_type="novel",
                    error="Open Library returned an error. Please try again.",
                )
        except Exception as e:
            logger.warning("Open Library subjects query error: %s", e)
            if page > 1:
                return _build_page_result(
                    [],
                    page=page,
                    per_page=per_page,
                    has_next_page=True,
                    provider="open_library",
                    default_media_type="novel",
                    error="Couldn't reach Open Library right now. Please try again.",
                )

    search_term = q_clean or (genre_clean or "novel")
    params = {"q": search_term, "limit": per_page, "offset": offset}
    if genre_clean and q_clean:
        params["subject"] = genre_clean

    results = []
    has_next = False
    error = None
    try:
        resp = _SESSION.get(
            "https://openlibrary.org/search.json",
            params=params,
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            payload = resp.json() or {}
            data = payload.get("docs") or []
            for item in data[:per_page]:
                cover_id = item.get("cover_i")
                year = item.get("first_publish_year")
                subjects = item.get("subject", [])[:20] if item.get("subject") else ([genre_clean] if genre_clean else [])
                results.append({
                    "external_id": item.get("key") or "",
                    "media_type": "novel",
                    "media_title": item.get("title") or "",
                    "media_description": "",
                    "media_image": f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else "",
                    "media_release_date": _parse_date(str(year)) if year else None,
                    "media_rate": None,
                    "genre": subjects,
                })
            num_found = payload.get("numFound")
            if isinstance(num_found, int) and num_found > 0:
                has_next = len(data) > 0 and (offset + len(data) < num_found)
            else:
                has_next = len(data) >= per_page
        else:
            logger.warning("Open Library search returned status %s", resp.status_code)
            if page > 1:
                has_next = True
                error = "Open Library returned an error. Please try again."
    except Exception as e:
        logger.warning("Open Library search error: %s", e)
        if page > 1:
            has_next = True
            error = "Couldn't reach Open Library right now. Please try again."

    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next,
        provider="open_library",
        total_count=None,
        total_trusted=False,
        default_media_type="novel",
        error=error,
    )


def search_local_catalog(query, media_type, genre=None, page=1, per_page=LOCAL_PER_PAGE):
    """Paginated fallback search using titles already stored in media_catalog."""
    page = _clamp_page(page, max_page=500)
    per_page = max(1, min(int(per_page), LOCAL_PER_PAGE))
    try:
        from apps.media_catalog.models import Media

        qs = Media.objects.filter(media_type__iexact=media_type).order_by("id")
        if query and query.strip():
            qs = qs.filter(media_title__icontains=query.strip())

        g_clean = genre.lower().strip() if genre and genre.lower().strip() != "all" else None
        matched = []
        for m in qs:
            genres = m.genre or []
            if g_clean and not any(g_clean in (g or "").lower() for g in genres):
                continue
            matched.append({
                "external_id": str(m.external_id),
                "media_type": m.media_type,
                "media_title": m.media_title,
                "media_description": m.media_description,
                "media_image": m.media_image,
                "media_release_date": m.media_release_date,
                "media_rate": float(m.media_rate) if m.media_rate is not None else None,
                "genre": genres,
            })

        total_matching = len(matched)
        start = (page - 1) * per_page
        end = start + per_page
        page_slice = matched[start:end]
        return _build_page_result(
            page_slice,
            page=page,
            per_page=per_page,
            has_next_page=(end < total_matching),
            provider="local",
            total_count=total_matching,
            total_trusted=True,
            default_media_type=media_type,
        )
    except Exception as e:
        logger.warning("Local catalog fallback search error: %s", e)
        return _build_page_result(
            [],
            page=page,
            per_page=per_page,
            has_next_page=False,
            provider="local",
            default_media_type=media_type,
        )


def search_deezer_music(query="", genre=None, page=1, per_page=25):
    """Search tracks & singles via the keyless Deezer public Search API."""
    page = _clamp_page(page, max_page=20)
    per_page = max(1, min(int(per_page), 50))
    q_clean = (query or "").strip()
    g_clean = genre.strip() if genre and genre.strip().lower() != "all" else ""
    term = f"{q_clean} {g_clean}".strip() or "Soundtrack"
    index = (page - 1) * per_page

    results = []
    has_next = False
    error = None

    try:
        resp = _SESSION.get(
            "https://api.deezer.com/search",
            params={"q": term, "index": index, "limit": per_page},
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            payload = resp.json() or {}
            rows = payload.get("data") or []
            for row in rows:
                track_id = row.get("id")
                title = (row.get("title") or "").strip()
                artist_obj = row.get("artist") or {}
                album_obj = row.get("album") or {}
                artist = (artist_obj.get("name") or "").strip()
                if not track_id or not title:
                    continue
                display_title = f"{title} — {artist}" if artist else title
                art = (
                    album_obj.get("cover_xl")
                    or album_obj.get("cover_big")
                    or album_obj.get("cover_medium")
                    or artist_obj.get("picture_big")
                    or ""
                )
                album_title = (album_obj.get("title") or "").strip()
                duration = row.get("duration")
                desc_parts = [f"Artist: {artist}" if artist else ""]
                if album_title:
                    desc_parts.append(f"Album: {album_title}")
                if duration and str(duration).isdigit():
                    mins, secs = divmod(int(duration), 60)
                    desc_parts.append(f"{mins}:{secs:02d}")
                genres = [g_clean] if g_clean else ["Music"]
                results.append({
                    "external_id": f"deezer-{track_id}",
                    "media_type": "music",
                    "media_title": display_title[:255],
                    "media_description": " • ".join(p for p in desc_parts if p),
                    "media_image": art,
                    "media_release_date": None,
                    "media_rate": None,
                    "genre": genres,
                })
            has_next = bool(payload.get("next")) and page < 15
        else:
            logger.warning("Deezer search returned status %s", resp.status_code)
            if page > 1:
                has_next = True
                error = "Music search returned an error. Please try again."
    except Exception as e:
        logger.warning("Deezer music search error: %s", e)
        if page > 1:
            has_next = True
            error = "Couldn't reach music search right now. Please try again."

    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next,
        provider="deezer",
        total_count=None,
        total_trusted=False,
        default_media_type="music",
        error=error,
    )


def search_music(query="", genre=None, page=1, per_page=25):
    """Search music songs, singles, and albums via Apple iTunes Search API with safe pagination."""
    page = _clamp_page(page, max_page=20)
    per_page = max(1, min(int(per_page), 50))
    q_clean = (query or "").strip()
    g_clean = genre.strip() if genre and genre.strip().lower() != "all" else ""
    term = f"{q_clean} {g_clean}".strip() or "Soundtrack"

    offset = (page - 1) * per_page
    results = []
    seen_pairs = set()
    has_next = False
    error = None

    try:
        resp = _SESSION.get(
            "https://itunes.apple.com/search",
            params={
                "term": term,
                "media": "music",
                "entity": "song,album",
                "limit": per_page,
                "offset": offset,
            },
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            payload = resp.json() or {}
            rows = payload.get("results") or []
            for row in rows:
                wrapper = (row.get("wrapperType") or "").lower()
                is_track = wrapper == "track" or (row.get("trackId") and row.get("trackName"))
                item_id = row.get("trackId") if is_track else (row.get("collectionId") or row.get("trackId"))
                title = (row.get("trackName") if is_track else row.get("collectionName")) or row.get("collectionName") or row.get("trackName")
                artist = (row.get("artistName") or "").strip()
                if not item_id or not title:
                    continue
                dedupe_key = (title.strip().lower(), artist.lower(), "track" if is_track else "album")
                if dedupe_key in seen_pairs:
                    continue
                seen_pairs.add(dedupe_key)
                display_title = f"{title} — {artist}" if artist else title
                art = (row.get("artworkUrl100") or row.get("artworkUrl60") or "").replace("100x100", "600x600")
                rel_date = _parse_date((row.get("releaseDate") or "")[:10])
                primary_genre = (row.get("primaryGenreName") or "").strip()
                genres = [primary_genre] if primary_genre else ["Music"]
                desc_parts = [f"Artist: {artist}" if artist else ""]
                if is_track and row.get("collectionName") and row.get("collectionName") != title:
                    desc_parts.append(f"Album: {row['collectionName']}")
                elif not is_track and row.get("trackCount"):
                    desc_parts.append(f"{row['trackCount']} tracks")
                ext_prefix = "itunes-track" if is_track else "itunes"
                results.append({
                    "external_id": f"{ext_prefix}-{item_id}",
                    "media_type": "music",
                    "media_title": display_title[:255],
                    "media_description": " • ".join(p for p in desc_parts if p),
                    "media_image": art,
                    "media_release_date": rel_date,
                    "media_rate": None,
                    "genre": genres,
                })
            has_next = len(rows) >= per_page and page < 10
        else:
            logger.warning("iTunes search returned status %s", resp.status_code)
            if page > 1:
                has_next = True
                error = "Music search returned an error. Please try again."
    except Exception as e:
        logger.warning("Music search error: %s", e)
        if page > 1:
            has_next = True
            error = "Couldn't reach music search right now. Please try again."

    return _build_page_result(
        results,
        page=page,
        per_page=per_page,
        has_next_page=has_next,
        provider="itunes",
        total_count=None,
        total_trusted=False,
        default_media_type="music",
        error=error,
    )


_VALID_PROVIDERS_BY_TYPE = {
    "anime": {"anilist", "kitsu", "jikan", "local"},
    "manga": {"anilist", "kitsu", "jikan", "local"},
    "movie": {"tmdb", "free_movies", "local"},
    "novel": {"open_library", "local"},
    "music": {"itunes", "deezer", "local"},
}


def _call_provider(provider, q, mtype, g, page):
    """Dispatch a single page lookup to an explicit catalog provider."""
    if provider == "anilist":
        return search_anilist(q, mtype, genre=g, page=page)
    if provider == "kitsu":
        return search_kitsu(q, mtype, genre=g, page=page)
    if provider == "jikan":
        return search_jikan(q, mtype, genre=g, page=page)
    if provider == "tmdb":
        return search_tmdb(q, genre=g, page=page)
    if provider == "free_movies":
        return search_free_movies(q, genre=g, page=page)
    if provider == "open_library":
        return search_open_library(q, genre=g, page=page)
    if provider == "itunes":
        return search_music(q, genre=g, page=page)
    if provider == "deezer":
        return search_deezer_music(q, genre=g, page=page)
    return search_local_catalog(q, mtype, genre=g, page=page)


def search_media_page(query="", media_type="anime", genre=None, page=1, preferred_provider=""):
    """
    Search a single progressive page across multi-provider catalogs with caching.
    Drives pagination via provider `hasNextPage` flags (never relying on AniList total/lastPage).
    """
    q = (query or "").strip().lower()[:MAX_QUERY_LENGTH]
    mtype = (media_type or "anime").strip().lower()
    if mtype not in ("anime", "manga", "movie", "novel", "music"):
        mtype = "anime"
    g = (genre or "").strip()[:MAX_GENRE_LENGTH]
    if g.lower() == "all":
        g = ""

    page = _clamp_page(page, max_page=500)
    provider_hint = (preferred_provider or "").strip().lower()
    if provider_hint not in _VALID_PROVIDERS_BY_TYPE[mtype]:
        provider_hint = ""

    if not q and not g:
        return _build_page_result(
            [],
            page=page,
            per_page=50,
            has_next_page=False,
            provider=provider_hint or "anilist",
            default_media_type=mtype,
        )

    query_hash = hashlib.sha256(f"{q}|{g.lower()}".encode("utf-8")).hexdigest()
    cache_provider = provider_hint or "auto"
    cache_key = f"renote:search:v3:{mtype}:{cache_provider}:p{page}:{query_hash}"

    cached = cache.get(cache_key)
    if isinstance(cached, dict) and "results" in cached:
        return cached

    page_payload = None
    try:
        # When continuing onto page > 1, stick to the active provider so results stay consistent.
        if page > 1 and provider_hint:
            page_payload = _call_provider(provider_hint, q, mtype, g, page)
        elif mtype in ("anime", "manga"):
            page_payload = search_anilist(q, mtype, genre=g, page=page)
            if not page_payload["results"] and page == 1:
                kitsu_page = search_kitsu(q, mtype, genre=g, page=page)
                if kitsu_page["results"]:
                    page_payload = kitsu_page
                else:
                    jikan_page = search_jikan(q, mtype, genre=g, page=page)
                    if jikan_page["results"]:
                        page_payload = jikan_page
        elif mtype == "movie":
            page_payload = search_tmdb(q, genre=g, page=page)
        elif mtype == "novel":
            page_payload = search_open_library(q, genre=g, page=page)
        elif mtype == "music":
            page_payload = search_music(q, genre=g, page=page)
            if page == 1 and len(page_payload["results"]) < 8:
                deezer_page = search_deezer_music(q, genre=g, page=page)
                if not page_payload["results"] and deezer_page["results"]:
                    page_payload = deezer_page
                elif deezer_page["results"]:
                    seen_titles = {
                        (r.get("media_title") or "").strip().lower()
                        for r in page_payload["results"]
                    }
                    merged = list(page_payload["results"])
                    for item in deezer_page["results"]:
                        key = (item.get("media_title") or "").strip().lower()
                        if key and key not in seen_titles:
                            seen_titles.add(key)
                            merged.append(item)
                    page_payload["results"] = merged[:MAX_PAGE_ITEMS]
                    page_payload["has_next_page"] = bool(
                        page_payload.get("has_next_page") or deezer_page.get("has_next_page")
                    )
    except Exception as e:
        logger.error("Unexpected search error for %s (page %s): %s", mtype, page, e, exc_info=True)
        page_payload = _build_page_result(
            [],
            page=page,
            per_page=50,
            has_next_page=(page > 1),
            provider=provider_hint or "anilist",
            default_media_type=mtype,
            error="Couldn't reach the search service right now. Please try again.",
        )

    if page_payload is None:
        page_payload = _build_page_result(
            [],
            page=page,
            per_page=50,
            has_next_page=False,
            provider=provider_hint or "local",
            default_media_type=mtype,
        )

    # Local DB fallback only when page 1 returned 0 items across external APIs
    if not page_payload["results"] and page == 1:
        local_page = search_local_catalog(q, mtype, genre=g, page=page)
        if local_page["results"]:
            page_payload = local_page

    # Do not cache transient errors on subsequent pages so retries can succeed immediately
    if not page_payload.get("error"):
        ttl = 3600 if page_payload["results"] else 60
        cache.set(cache_key, page_payload, timeout=ttl)

    return page_payload


def search_media(query="", media_type="anime", genre=None, page=1):
    """Backward-compatible wrapper returning a list of normalized items for one page."""
    return search_media_page(query=query, media_type=media_type, genre=genre, page=page)["results"]
