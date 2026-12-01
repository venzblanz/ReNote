import os
import re
import hashlib
import logging
from datetime import date, datetime
from urllib.parse import quote
from django.conf import settings
from django.core.cache import cache
import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry
from renote.security import sanitize_image_url, sanitize_genre_list

logger = logging.getLogger(__name__)

USER_AGENT = "renote/1.0 (+https://renote.app; anime-media-tracker)"
DEFAULT_TIMEOUT = (3.0, 5.0)  # (connect_timeout, read_timeout) in seconds
MAX_QUERY_LENGTH = 120
MAX_GENRE_LENGTH = 40
MAX_RESULTS_RETURNED = 40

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

def search_anilist(query, media_type, genre=None):
    """
    Search AniList GraphQL API for anime or manga with query and/or genre filter.
    Fetches up to 100 results (2 pages of 50 results each).
    When query is empty and genre is specified, returns top/popular titles for that genre.
    """
    anilist_type = "ANIME" if media_type == "anime" else "MANGA"
    gql_query = """
    query ($search: String, $type: MediaType, $genre: String, $page: Int) {
      Page(page: $page, perPage: 50) {
        pageInfo {
          hasNextPage
        }
        media(search: $search, type: $type, genre: $genre, sort: POPULARITY_DESC) {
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
        }
      }
    }
    """
    data = []
    search_val = query.strip() if query and query.strip() else None
    genre_val = genre.strip() if genre and genre.strip().lower() != "all" else None

    for page_num in (1, 2):
        try:
            resp = _SESSION.post(
                "https://graphql.anilist.co",
                json={
                    "query": gql_query,
                    "variables": {
                        "search": search_val,
                        "type": anilist_type,
                        "genre": genre_val,
                        "page": page_num,
                    },
                },
                headers={"Content-Type": "application/json"},
                timeout=DEFAULT_TIMEOUT,
            )
            if resp.status_code == 200:
                p_data = resp.json().get("data", {}).get("Page", {})
                media_list = p_data.get("media", [])
                data.extend(media_list)
                if not p_data.get("pageInfo", {}).get("hasNextPage", False):
                    break
            elif resp.status_code == 429:
                logger.warning("AniList rate limit hit (429). Falling back to alternate provider.")
                break
            else:
                logger.warning("AniList query failed with status %s", resp.status_code)
                break
        except Exception as e:
            logger.warning("AniList request error: %s", e)
            break

    results = []
    for item in data:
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

        results.append({
            "external_id": str(item.get("id")),
            "media_type": media_type,
            "media_title": media_title,
            "media_description": _clean_html(item.get("description")),
            "media_image": img_url,
            "media_release_date": release_date,
            "media_rate": media_rate,
            "genre": item.get("genres", []),
        })

    return results

def search_kitsu(query, media_type):
    """Fallback search using Kitsu API (up to 20 results)."""
    if not query or not query.strip():
        return []

    endpoint = "anime" if media_type == "anime" else "manga"
    url = f"https://kitsu.io/api/edge/{endpoint}"
    try:
        resp = _SESSION.get(
            url,
            params={"filter[text]": query, "page[limit]": 20},
            headers={"Accept": "application/vnd.api+json"},
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code != 200:
            logger.warning("Kitsu returned status %s", resp.status_code)
            return []
        data = resp.json().get("data", [])
    except Exception as e:
        logger.warning("Kitsu request error: %s", e)
        return []

    results = []
    for item in data:
        attrs = item.get("attributes", {})
        titles = attrs.get("titles", {})
        media_title = (
            attrs.get("canonicalTitle")
            or titles.get("en")
            or titles.get("en_jp")
            or titles.get("ja_jp")
            or ""
        )
        poster_img = attrs.get("posterImage", {})
        img_url = poster_img.get("large") or poster_img.get("medium") or ""

        release_date = None
        start_date = attrs.get("startDate")
        if start_date:
            try:
                release_date = datetime.strptime(start_date, "%Y-%m-%d").date()
            except ValueError:
                pass

        rating = attrs.get("averageRating")
        media_rate = round(float(rating) / 10.0, 1) if rating else None

        results.append({
            "external_id": str(item.get("id")),
            "media_type": media_type,
            "media_title": media_title,
            "media_description": _clean_html(attrs.get("synopsis")),
            "media_image": img_url,
            "media_release_date": release_date,
            "media_rate": media_rate,
            "genre": [],
        })
    return results

def search_jikan(query, media_type):
    """Secondary fallback search using Jikan (MyAnimeList, up to 25 results)."""
    if not query or not query.strip():
        return []

    url = f"https://api.jikan.moe/v4/{media_type}"
    try:
        resp = _SESSION.get(url, params={"q": query, "limit": 25}, timeout=DEFAULT_TIMEOUT)
        if resp.status_code != 200:
            logger.warning("Jikan returned status %s", resp.status_code)
            return []
        data = resp.json().get("data", [])
    except Exception as e:
        logger.warning("Jikan request error: %s", e)
        return []

    results = []
    for item in data:
        results.append({
            "external_id": str(item.get("mal_id")),
            "media_type": media_type,
            "media_title": item.get("title") or "",
            "media_description": _clean_html(item.get("synopsis")),
            "media_image": (item.get("images", {}).get("jpg", {}).get("large_image_url") or ""),
            "media_release_date": _parse_date((item.get("aired") or item.get("published") or {}).get("from")),
            "media_rate": item.get("score"),
            "genre": [g["name"] for g in item.get("genres", [])],
        })
    return results

def search_free_movies(query, genre=None):
    """
    Modern keyless movie search combining IMDb (Hollywood, world cinema, blockbusters)
    and AniList (anime feature films). Supports both text queries and genre filtering.
    """
    results = []
    seen_ids = set()
    genre_clean = genre.strip() if genre and genre.strip().lower() != "all" else None

    if query and query.strip():
        try:
            q_clean = re.sub(r'[^a-zA-Z0-9\s]', '', query[:MAX_QUERY_LENGTH]).strip().lower()
            q_slug = re.sub(r'\s+', '_', q_clean)[:60].strip('_')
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
                        img = item.get("i", {}).get("imageUrl") or ""

                        release_date = date(year, 1, 1) if year else None
                        desc = f"Starring: {stars} • Released: {year}" if stars and year else (f"Released: {year}" if year else "Feature Film")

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

    try:
        gql_query = """
        query ($search: String, $genre: String) {
          Page(page: 1, perPage: 40) {
            media(search: $search, genre: $genre, type: ANIME, format: MOVIE, sort: POPULARITY_DESC) {
              id
              title { english romaji native }
              description
              coverImage { large extraLarge }
              startDate { year month day }
              averageScore
              genres
            }
          }
        }
        """
        search_val = query.strip() if query and query.strip() else None
        resp = _SESSION.post(
            "https://graphql.anilist.co",
            json={"query": gql_query, "variables": {"search": search_val, "genre": genre_clean}},
            headers={"Content-Type": "application/json"},
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            data = resp.json().get("data", {}).get("Page", {}).get("media", [])
            for item in data:
                aid = f"al_{item.get('id')}"
                if aid in seen_ids:
                    continue
                seen_ids.add(aid)

                titles = item.get("title") or {}
                media_title = titles.get("english") or titles.get("romaji") or titles.get("native") or ""
                start = item.get("startDate") or {}
                release_date = None
                if start.get("year"):
                    try:
                        release_date = date(start["year"], start.get("month") or 1, start.get("day") or 1)
                    except ValueError:
                        pass
                score = item.get("averageScore")
                media_rate = round(score / 10.0, 1) if score is not None else None
                cover = item.get("coverImage") or {}
                img_url = cover.get("extraLarge") or cover.get("large") or ""
                results.append({
                    "external_id": aid,
                    "media_type": "movie",
                    "media_title": media_title,
                    "media_description": _clean_html(item.get("description")),
                    "media_image": img_url,
                    "media_release_date": release_date,
                    "media_rate": media_rate,
                    "genre": item.get("genres", []),
                })
    except Exception as e:
        logger.warning("AniList movie exploration error: %s", e)

    return results[:50]

def search_tmdb(query, genre=None):
    """Search TMDB if API key is configured; otherwise fallback to keyless search."""
    api_key = getattr(settings, "TMDB_API_KEY", os.environ.get("TMDB_API_KEY", "")).strip()

    if not api_key:
        return search_free_movies(query, genre=genre)

    try:
        resp = _SESSION.get(
            "https://api.themoviedb.org/3/search/movie",
            params={"api_key": api_key, "query": query},
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            data = resp.json().get("results", [])
            results = []
            for item in data[:30]:
                poster = item.get("poster_path")
                results.append({
                    "external_id": str(item.get("id")),
                    "media_type": "movie",
                    "media_title": item.get("title") or "",
                    "media_description": _clean_html(item.get("overview")),
                    "media_image": f"https://image.tmdb.org/t/p/w500{poster}" if poster else "",
                    "media_release_date": _parse_date(item.get("release_date")),
                    "media_rate": item.get("vote_average"),
                    "genre": [],
                })
            return results if results else search_free_movies(query, genre=genre)
        else:
            return search_free_movies(query, genre=genre)
    except Exception as e:
        logger.warning("TMDB search error: %s", e)
        return search_free_movies(query, genre=genre)

def search_open_library(query, genre=None):
    """Search Open Library for novels and books with query and/or genre (subject)."""
    results = []
    q_clean = (query or "").strip()[:MAX_QUERY_LENGTH]
    genre_raw = (genre or "").strip()[:MAX_GENRE_LENGTH]
    genre_clean = genre_raw if genre_raw and genre_raw.lower() != "all" else None

    if not q_clean and genre_clean:
        try:
            subj = re.sub(r'[^a-z0-9_-]', '', genre_clean.lower().replace(" ", "_"))[:MAX_GENRE_LENGTH]
            if not subj:
                subj = "fiction"
            resp = _SESSION.get(
                f"https://openlibrary.org/subjects/{quote(subj, safe='_-')}.json",
                params={"limit": MAX_RESULTS_RETURNED},
                timeout=DEFAULT_TIMEOUT,
            )
            if resp.status_code == 200:
                works = resp.json().get("works", [])
                for item in works[:MAX_RESULTS_RETURNED]:
                    cover_id = item.get("cover_id")
                    year = item.get("first_publish_year")
                    img = f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else ""
                    results.append({
                        "external_id": item.get("key") or "",
                        "media_type": "novel",
                        "media_title": item.get("title") or "",
                        "media_description": "",
                        "media_image": sanitize_image_url(img),
                        "media_release_date": _parse_date(str(year)) if year else None,
                        "media_rate": None,
                        "genre": sanitize_genre_list([genre_clean]),
                    })
                return results
        except Exception as e:
            logger.warning("Open Library subjects query error: %s", e)

    search_term = q_clean or (genre_clean or "novel")
    params = {"q": search_term, "limit": MAX_RESULTS_RETURNED}
    if genre_clean and q_clean:
        params["subject"] = genre_clean

    try:
        resp = _SESSION.get(
            "https://openlibrary.org/search.json",
            params=params,
            timeout=DEFAULT_TIMEOUT,
        )
        if resp.status_code == 200:
            data = resp.json().get("docs", [])
            for item in data:
                cover_id = item.get("cover_i")
                year = item.get("first_publish_year")
                subjects = item.get("subject", [])[:5] if item.get("subject") else ([genre_clean] if genre_clean else [])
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
    except Exception as e:
        logger.warning("Open Library search error: %s", e)

    return results

def search_local_catalog(query, media_type, genre=None):
    """Fallback search using titles already stored in media_catalog."""
    try:
        from apps.media_catalog.models import Media
        qs = Media.objects.filter(media_type__iexact=media_type)
        if query and query.strip():
            qs = qs.filter(media_title__icontains=query.strip())
        matches = qs[:60]
        results = []
        g_clean = genre.lower().strip() if genre and genre.lower().strip() != "all" else None
        for m in matches:
            genres = m.genre or []
            if g_clean and not any(g_clean in (g or "").lower() for g in genres):
                continue
            results.append({
                "external_id": str(m.external_id),
                "media_type": m.media_type,
                "media_title": m.media_title,
                "media_description": m.media_description,
                "media_image": m.media_image,
                "media_release_date": m.media_release_date,
                "media_rate": float(m.media_rate) if m.media_rate is not None else None,
                "genre": genres,
            })
        return results
    except Exception as e:
        logger.warning("Local catalog fallback search error: %s", e)
        return []

def _normalize_search_results(items):
    """Sanitize and bound external catalog items before caching or returning."""
    normalized = []
    for item in (items or [])[:MAX_RESULTS_RETURNED]:
        if not isinstance(item, dict):
            continue
        cleaned = dict(item)
        cleaned["external_id"] = str(cleaned.get("external_id") or "").strip()[:100]
        cleaned["media_title"] = str(cleaned.get("media_title") or "").strip()[:255]
        cleaned["media_description"] = str(cleaned.get("media_description") or "").strip()[:5000]
        cleaned["media_image"] = sanitize_image_url(cleaned.get("media_image") or "")
        cleaned["genre"] = sanitize_genre_list(cleaned.get("genre") or [])
        normalized.append(cleaned)
    return normalized


def search_media(query="", media_type="anime", genre=None):
    """
    Search with in-memory caching and resilient multi-provider fallbacks.
    Supports search by text query, genre filter, or both.
    Never crashes on API downtime; gracefully cascades to available sources.
    """
    q = (query or "").strip().lower()[:MAX_QUERY_LENGTH]
    mtype = (media_type or "anime").strip().lower()
    if mtype not in ("anime", "manga", "movie", "novel"):
        mtype = "anime"
    g = (genre or "").strip()[:MAX_GENRE_LENGTH]
    if g.lower() == "all":
        g = ""

    if not q and not g:
        return []

    query_hash = hashlib.sha256(f"{q}|{g.lower()}".encode("utf-8")).hexdigest()
    cache_key = f"renote:search:{mtype}:{query_hash}"

    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    results = []
    try:
        if mtype in ("anime", "manga"):
            try:
                results = search_anilist(q, mtype, genre=g)
            except Exception as e:
                logger.warning("AniList search exception: %s", e)

            if not results and q:
                logger.info("AniList returned 0 results for query hash %s, cascading to Kitsu...", query_hash[:8])
                try:
                    results = search_kitsu(q, mtype)
                except Exception as e:
                    logger.warning("Kitsu search exception: %s", e)

            if not results and q:
                logger.info("Kitsu returned 0 results for query hash %s, cascading to Jikan...", query_hash[:8])
                try:
                    results = search_jikan(q, mtype)
                except Exception as e:
                    logger.warning("Jikan search exception: %s", e)

        elif mtype == "movie":
            results = search_tmdb(q, genre=g)

        elif mtype == "novel":
            results = search_open_library(q, genre=g)

    except Exception as e:
        logger.error("Unexpected search error for %s: %s", mtype, e, exc_info=True)

    if not results:
        local_results = search_local_catalog(q, mtype, genre=g)
        if local_results:
            results = local_results

    results = _normalize_search_results(results)
    ttl = 3600 if results else 60
    cache.set(cache_key, results, timeout=ttl)
    return results
