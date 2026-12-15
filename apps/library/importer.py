import csv
import gzip
import io
import json
import logging
import re
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from xml.sax.saxutils import escape as xml_escape

import requests
from django.db import IntegrityError, close_old_connections, transaction
from django.utils import timezone
from apps.media_catalog.models import Media
from apps.user_library_log.models import ImportJob, UserLibraryLog
from renote.security import sanitize_genre_list, sanitize_image_url
from .api import _clean_html, _merge_anilist_genres_and_tags, _parse_date, search_media_page

logger = logging.getLogger(__name__)

ANILIST_URL = 'https://graphql.anilist.co'
MAX_IMPORT_ITEMS = 250
MAX_DECOMPRESSED_BYTES = 12 * 1024 * 1024

_NETFLIX_EPISODE_RE = re.compile(
    r':\s*(?:Season|Series|Part|Volume|Book|Chapter|Limited Series|Episode)\b.*$',
    re.IGNORECASE,
)

_SEQUEL_SUFFIX_RE = re.compile(
    r'\s*(?:season\s*\d+|s\d+|\d+(?:st|nd|rd|th)\s+season|part\s*\d+|cour\s*\d+|final\s+season|ova|specials?)\s*$',
    re.IGNORECASE,
)
_SEQUEL_TITLE_MARKER_RE = re.compile(
    r'\b(?:season\s*[2-9]|2nd\s+season|3rd\s+season|4th\s+season|5th\s+season|part\s*[2-9]|cour\s*2)\b',
    re.IGNORECASE,
)
_STATUS_HINT_RE = re.compile(
    r'\s*[\(\[]\s*(watching|reading|listening|completed|dropped|on[\s-]*hold|plan\s+to\s+(?:watch|read|listen)|planning)\s*[\)\]]\s*$',
    re.IGNORECASE,
)
_XML_DANGER_RE = re.compile(r'<!(?:DOCTYPE|ENTITY)', re.IGNORECASE)


def _normalize_status(raw_status: str, media_type: str = 'anime') -> str:
    s = (raw_status or '').strip().lower().replace('_', ' ').replace('-', ' ')
    mtype = (media_type or 'anime').strip().lower()
    if s in ('completed', 'complete', 'finished', 'watched', 'read'):
        return 'completed'
    if s in ('watching', 'reading', 'listening', 'current', 'in progress'):
        if mtype == 'music':
            return 'listening'
        return 'reading' if mtype in ('manga', 'novel', 'light novel') else 'watching'
    if s in ('on hold', 'paused', 'hold'):
        return 'on hold'
    if s in ('dropped', 'drop'):
        return 'dropped'
    if s in ('plan to watch', 'plan to read', 'plan to listen', 'planning', 'planned', 'ptw', 'ptr', 'ptl'):
        if mtype == 'music':
            return 'plan to listen'
        return 'plan to read' if mtype in ('manga', 'novel', 'light novel') else 'plan to watch'
    if mtype == 'music':
        return 'plan to listen'
    return 'plan to read' if mtype in ('manga', 'novel', 'light novel') else 'plan to watch'


def _normalize_media_type(raw_type: str, default_type: str = 'anime') -> str:
    t = (raw_type or '').strip().lower()
    if t in ('anime', 'tv series', 'ova', 'ona'):
        return 'anime'
    if t in ('manga', 'manhwa', 'manhua', 'one-shot'):
        return 'manga'
    if t in ('movie', 'film', 'feature film'):
        return 'movie'
    if t in ('novel', 'light novel', 'book'):
        return 'novel'
    if t in ('music', 'album', 'song', 'ost', 'soundtrack'):
        return 'music'
    return default_type if default_type in ('anime', 'manga', 'movie', 'novel', 'music') else 'anime'


def clean_canonical_query_title(title: str) -> str:
    cleaned = (title or '').strip()
    while True:
        updated = _SEQUEL_SUFFIX_RE.sub('', cleaned).strip(' -:|')
        if updated == cleaned or not updated:
            break
        cleaned = updated
    return cleaned or (title or '').strip()


def _parse_rating_value(raw) -> int | None:
    if raw in (None, '', '0', 0):
        return None
    try:
        val = float(str(raw).strip())
    except (ValueError, TypeError):
        return None
    if val <= 0:
        return None
    if val > 10:
        val = val / 20.0
    elif val > 5:
        val = val / 2.0
    return max(1, min(5, int(round(val))))


def parse_notes_lines(raw_text: str, default_media_type: str = 'anime') -> list[dict]:
    """
    Parse plain-text lists and ReNote .txt exports such as:
      - 16bit Sensation: Another Layer (Anime) [Plan To Watch] ★5/5
      - Vinland Saga (completed)
      - Frieren: Beyond Journey's End
    Extracts media type, status, and star rating cleanly when present.
    """
    items = []
    seen = set()
    base_type = _normalize_media_type(default_media_type)
    for raw_line in (raw_text or '').splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#') or line.startswith('//'):
            continue
        line = re.sub(r'^(?:[-*•]+|\d+[.)]\s*|\[[ xX]?\]\s*)', '', line).strip()
        if not line:
            continue

        # 1. Strip & parse trailing star rating (e.g. "★5/5", "★ 4/5", "4.5/5")
        rating = None
        rating_match = _MD_RATING_TAIL_RE.search(line)
        if rating_match:
            rating = _parse_rating_value(rating_match.group(1))
            line = _MD_RATING_TAIL_RE.sub('', line).strip()

        # 2. Strip & parse trailing status hint (e.g. "[Plan To Watch]", "(completed)")
        status_match = _STATUS_HINT_RE.search(line)
        raw_status = status_match.group(1) if status_match else ''
        if status_match:
            line = _STATUS_HINT_RE.sub('', line).strip()

        # 3. Strip & parse trailing media type hint (e.g. "(Anime)", "(Light Novel)")
        mtype = base_type
        type_match = _MD_TYPE_PAREN_RE.search(line)
        if type_match:
            mtype = _normalize_media_type(type_match.group(1), default_type=base_type)
            line = _MD_TYPE_PAREN_RE.sub('', line).strip()

        # 4. Handle reversed order like "[Status] (Anime)" if user typed status before type
        if not raw_status:
            status_match2 = _STATUS_HINT_RE.search(line)
            if status_match2:
                raw_status = status_match2.group(1)
                line = _STATUS_HINT_RE.sub('', line).strip()

        title = line.strip(' -:')[:255]
        if not title:
            continue
        status = _normalize_status(raw_status, mtype)
        key = (mtype, title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'media_type': mtype,
            'status': status,
            'personal_rate': rating,
            'rewatch_count': 0,
            'media_note': '',
            'is_favorite': False,
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            break
    return items


_MD_HEADING_RE = re.compile(r'^#{1,6}\s+(.+?)\s*#*$')
_MD_TABLE_SEP_RE = re.compile(r'^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$')
_MD_CHECKBOX_RE = re.compile(r'^(?:[-*+]\s+)?\[([ xX])\]\s+(.+)$')
_MD_LINK_RE = re.compile(r'\[([^\]]+)\]\([^)]+\)')
_MD_RATING_TAIL_RE = re.compile(r'(?:\s*[·|—-]?\s*)(?:★\s*)?(\d{1,2}(?:\.\d)?)\s*/\s*(?:5|10)\s*$', re.IGNORECASE)
_MD_TYPE_PAREN_RE = re.compile(r'\s*\(\s*(anime|manga|manhwa|movie|film|novel|light\s+novel|book|music|song|album)\s*\)\s*$', re.IGNORECASE)


def _strip_md_inline(text: str) -> str:
    cleaned = _MD_LINK_RE.sub(r'\1', text or '')
    cleaned = cleaned.replace('\\|', '|')
    cleaned = re.sub(r'(\*\*|__|\*|_|~~|`)', '', cleaned)
    return cleaned.strip()


def _detect_heading_media_type(heading_text: str) -> str | None:
    low = re.sub(r'\(\d+\)\s*$', '', (heading_text or '').strip().lower()).strip()
    if any(k in low for k in ('anime', 'ova', 'ona')):
        return 'anime'
    if any(k in low for k in ('manga', 'manhwa', 'manhua')):
        return 'manga'
    if any(k in low for k in ('movie', 'film', 'tv', 'show', 'cinema')):
        return 'movie'
    if any(k in low for k in ('novel', 'book', 'light novel')):
        return 'novel'
    if any(k in low for k in ('music', 'album', 'song', 'track', 'playlist', 'soundtrack')):
        return 'music'
    return None


def _split_md_table_row(line: str) -> list[str]:
    body = line.strip()
    if body.startswith('|'):
        body = body[1:]
    if body.endswith('|') and not body.endswith('\\|'):
        body = body[:-1]
    cells = re.split(r'(?<!\\)\|', body)
    return [_strip_md_inline(c) for c in cells]


def parse_markdown_text(raw_text: str, default_media_type: str = 'anime') -> list[dict]:
    """
    Parse Markdown lists, task checklists, section headings, and Markdown tables
    (including ReNote's own .md exports) into normalized import items.
    """
    items = []
    seen = set()
    active_type = _normalize_media_type(default_media_type)
    lines = (raw_text or '').splitlines()

    table_headers: list[str] | None = None
    in_code_fence = False

    for idx, raw_line in enumerate(lines):
        line = raw_line.strip()
        if line.startswith('```') or line.startswith('~~~'):
            in_code_fence = not in_code_fence
            table_headers = None
            continue
        if in_code_fence or not line:
            table_headers = None
            continue
        if line.startswith('>') or re.match(r'^[-*_]{3,}$', line):
            table_headers = None
            continue

        heading_match = _MD_HEADING_RE.match(line)
        if heading_match:
            table_headers = None
            detected = _detect_heading_media_type(heading_match.group(1))
            if detected:
                active_type = detected
            continue

        # Markdown table handling
        if '|' in line:
            if _MD_TABLE_SEP_RE.match(line):
                continue
            cells = _split_md_table_row(line)
            if table_headers is None:
                # Check if next line is a Markdown table separator
                next_line = lines[idx + 1].strip() if idx + 1 < len(lines) else ''
                if _MD_TABLE_SEP_RE.match(next_line):
                    table_headers = [c.lower().strip() for c in cells]
                    continue
            if table_headers is not None and cells:
                row_map = {
                    table_headers[i]: (cells[i] if i < len(cells) else '').strip()
                    for i in range(len(table_headers))
                }
                title = (
                    row_map.get('title')
                    or row_map.get('media_title')
                    or row_map.get('name')
                    or (cells[0] if cells else '')
                ).strip()[:255]
                if not title or title.lower() in ('title', 'media_title', 'name'):
                    continue
                raw_type = row_map.get('type') or row_map.get('media_type') or row_map.get('format') or active_type
                mtype = _normalize_media_type(raw_type, default_type=active_type)
                raw_status = row_map.get('status') or ''
                status = _normalize_status(raw_status, mtype)
                raw_rating = row_map.get('rating') or row_map.get('score') or row_map.get('personal_rate') or ''
                if '/' in raw_rating:
                    raw_rating = raw_rating.split('/', 1)[0].replace('★', '').strip()
                else:
                    raw_rating = raw_rating.replace('★', '').strip()
                rating = _parse_rating_value(raw_rating)
                raw_rw = row_map.get('rewatches') or row_map.get('rewatch_count') or '0'
                rw_digits = re.sub(r'[^\d]', '', raw_rw)
                rewatch_count = int(rw_digits) if rw_digits else 0
                notes = (row_map.get('notes') or row_map.get('review') or row_map.get('media_note') or '')[:5000]
                key = (mtype, title.lower())
                if key not in seen:
                    seen.add(key)
                    items.append({
                        'title': title,
                        'media_type': mtype,
                        'status': status,
                        'personal_rate': rating,
                        'rewatch_count': rewatch_count,
                        'media_note': notes,
                        'is_favorite': False,
                    })
                    if len(items) >= MAX_IMPORT_ITEMS:
                        break
                continue
        else:
            table_headers = None

        # Checkbox list items: - [x] Title / - [ ] Title
        cb_match = _MD_CHECKBOX_RE.match(line)
        checked_completed = False
        if cb_match:
            checked_completed = cb_match.group(1).lower() == 'x'
            body = cb_match.group(2).strip()
        else:
            body = re.sub(r'^(?:[-*+•]+|\d+[.)])\s*', '', line).strip()

        body = _strip_md_inline(body)
        if not body:
            continue

        rating = None
        rating_match = _MD_RATING_TAIL_RE.search(body)
        if rating_match:
            rating = _parse_rating_value(rating_match.group(1))
            body = _MD_RATING_TAIL_RE.sub('', body).strip()

        status_match = _STATUS_HINT_RE.search(body)
        if status_match:
            raw_status = status_match.group(1)
            body = _STATUS_HINT_RE.sub('', body).strip()
        else:
            raw_status = 'completed' if checked_completed else ''

        mtype = active_type
        type_match = _MD_TYPE_PAREN_RE.search(body)
        if type_match:
            mtype = _normalize_media_type(type_match.group(1), default_type=active_type)
            body = _MD_TYPE_PAREN_RE.sub('', body).strip()

        title = body.strip(' -:|')[:255]
        if not title:
            continue
        status = _normalize_status(raw_status, mtype)
        key = (mtype, title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'media_type': mtype,
            'status': status,
            'personal_rate': rating,
            'rewatch_count': 0,
            'media_note': '',
            'is_favorite': False,
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            break

    return items


def _safe_gunzip(raw_bytes: bytes, max_bytes: int = MAX_DECOMPRESSED_BYTES) -> bytes:
    """Stream-decompress gzip bytes with a hard memory cap to prevent decompression bombs."""
    with gzip.GzipFile(fileobj=io.BytesIO(raw_bytes)) as gz:
        data = gz.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError('Decompressed archive exceeds the maximum allowed size.')
    return data


def _extract_csv_from_zip_bytes(raw_bytes: bytes) -> bytes:
    """Safely extract primary CSV (ratings/watched/watchlist/diary) from a Letterboxd/export .zip."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        priority = ('ratings.csv', 'watched.csv', 'diary.csv', 'watchlist.csv')
        names = [n for n in zf.namelist() if n.lower().endswith('.csv') and not n.startswith('__MACOSX')]
        if not names:
            raise ValueError('No CSV files found inside the uploaded ZIP archive.')
        chosen = None
        for target in priority:
            for n in names:
                if n.lower().endswith(target):
                    chosen = n
                    break
            if chosen:
                break
        chosen = chosen or names[0]
        with zf.open(chosen) as member:
            data = member.read(MAX_DECOMPRESSED_BYTES + 1)
        if len(data) > MAX_DECOMPRESSED_BYTES:
            raise ValueError('Archive entry exceeds the maximum allowed size.')
        return data


def parse_json_import_bytes(raw_bytes: bytes, default_media_type: str = 'movie') -> list[dict]:
    """Parse Trakt, Simkl, or ReNote JSON export files."""
    if raw_bytes[:2] == b'\x1f\x8b':
        raw_bytes = _safe_gunzip(raw_bytes)
    data = json.loads(raw_bytes.decode('utf-8-sig', errors='replace'))
    rows = []
    if isinstance(data, list):
        rows = data
    elif isinstance(data, dict):
        if isinstance(data.get('items'), list):
            rows = data['items']
        else:
            for bucket_key, bucket_type in (
                ('movies', 'movie'),
                ('shows', 'movie'),
                ('anime', 'anime'),
                ('manga', 'manga'),
                ('books', 'novel'),
                ('music', 'music'),
            ):
                bucket = data.get(bucket_key)
                if isinstance(bucket, list):
                    for entry in bucket:
                        if isinstance(entry, dict):
                            entry_copy = dict(entry)
                            entry_copy.setdefault('_bucket_type', bucket_type)
                            rows.append(entry_copy)
    items = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        nested = row.get('movie') or row.get('show') or row.get('anime') or row.get('book') or {}
        if not isinstance(nested, dict):
            nested = {}
        title = (
            row.get('media_title')
            or row.get('title')
            or row.get('name')
            or nested.get('title')
            or nested.get('name')
            or ''
        )
        title = str(title).strip()[:255]
        if not title:
            continue
        raw_type = row.get('media_type') or row.get('type') or row.get('_bucket_type') or default_media_type
        mtype = _normalize_media_type(str(raw_type), default_type=default_media_type)
        raw_status = row.get('status') or ('completed' if row.get('watched_at') or row.get('last_watched_at') else '')
        status = _normalize_status(str(raw_status), mtype)
        rating = _parse_rating_value(row.get('personal_rate') or row.get('rating') or row.get('user_rating') or row.get('score'))
        notes = str(row.get('media_note') or row.get('notes') or row.get('memo') or '').strip()[:5000]
        key = (mtype, title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'media_type': mtype,
            'status': status,
            'personal_rate': rating,
            'rewatch_count': max(0, int(row.get('rewatch_count') or row.get('plays') or 0)) if str(row.get('rewatch_count') or row.get('plays') or 0).isdigit() else 0,
            'media_note': notes,
            'is_favorite': bool(row.get('is_favorite', False)),
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            break
    return items


def parse_csv_bytes(raw_bytes: bytes, default_media_type: str = 'anime') -> list[dict]:
    if raw_bytes[:4] == b'PK\x03\x04':
        raw_bytes = _extract_csv_from_zip_bytes(raw_bytes)
    elif raw_bytes[:2] == b'\x1f\x8b':
        raw_bytes = _safe_gunzip(raw_bytes)

    text = raw_bytes.decode('utf-8-sig', errors='replace')
    stripped = text.lstrip()
    if stripped.startswith('{') or stripped.startswith('['):
        return parse_json_import_bytes(raw_bytes, default_media_type=default_media_type)

    reader = csv.DictReader(io.StringIO(text))
    items = []
    seen = set()
    lower_headers = {str(h).strip().lower() for h in (reader.fieldnames or []) if h is not None}
    known_title_cols = {
        'title', 'media_title', 'name', 'anime title', 'series_title',
        'track name', 'song', 'track', 'book title', 'show_name', 'movie_name', 'series_name',
    }
    if not lower_headers or (len(lower_headers) == 1 and not (lower_headers & known_title_cols)):
        return parse_notes_lines(text, default_media_type=default_media_type)

    is_music_csv = bool(lower_headers & {'track name', 'artist name(s)', 'track uri', 'song', 'album name'})
    is_book_csv = bool(lower_headers & {'exclusive shelf', 'bookshelves', 'book id', 'my review', 'read status', 'star rating', 'authors', 'isbn/uid'})
    is_netflix_csv = lower_headers == {'title', 'date'}
    is_movie_csv = bool(lower_headers & {'letterboxd uri', 'watched date', 'const', 'imdb rating', 'tmdb id', 'show_name', 'movie_name', 'trakt_id', 'simkl_id'})

    inferred_default = default_media_type
    if is_music_csv:
        inferred_default = 'music'
    elif is_book_csv:
        inferred_default = 'novel'
    elif is_movie_csv or is_netflix_csv:
        inferred_default = 'movie'

    for row in reader:
        norm_row = {str(k).strip().lower(): (v or '').strip() for k, v in row.items() if k is not None}
        raw_title = (
            norm_row.get('media_title')
            or norm_row.get('track name')
            or norm_row.get('song')
            or norm_row.get('track')
            or norm_row.get('book title')
            or norm_row.get('show_name')
            or norm_row.get('movie_name')
            or norm_row.get('series_name')
            or norm_row.get('title')
            or norm_row.get('name')
            or norm_row.get('anime title')
            or norm_row.get('series_title')
            or ''
        ).lstrip("'").strip()
        if not raw_title:
            continue

        if is_netflix_csv:
            raw_title = _NETFLIX_EPISODE_RE.sub('', raw_title).strip(' :-')
            if not raw_title:
                continue

        artist = (
            norm_row.get('artist name(s)')
            or norm_row.get('artist')
            or norm_row.get('artists')
            or ''
        ).lstrip("'").strip()
        if is_music_csv and artist and artist.lower() not in raw_title.lower():
            primary_artist = artist.split(';')[0].split(',')[0].strip()
            title = f"{raw_title} — {primary_artist}"[:255] if primary_artist else raw_title[:255]
        else:
            title = raw_title[:255]

        mtype = _normalize_media_type(
            norm_row.get('media_type') or norm_row.get('type') or norm_row.get('title type'),
            default_type=inferred_default,
        )

        raw_status = norm_row.get('status') or norm_row.get('my_status') or norm_row.get('read status') or ''
        if not raw_status and is_book_csv:
            shelf = (norm_row.get('exclusive shelf') or '').strip().lower()
            if shelf == 'read':
                raw_status = 'completed'
            elif shelf in ('currently-reading', 'currently reading'):
                raw_status = 'reading'
            elif shelf in ('to-read', 'to read'):
                raw_status = 'plan to read'
        elif not raw_status and (is_netflix_csv or (is_movie_csv and (norm_row.get('watched date') or norm_row.get('date')))):
            raw_status = 'completed'

        status = _normalize_status(raw_status, mtype)
        rating = _parse_rating_value(
            norm_row.get('personal_rate')
            or norm_row.get('my rating')
            or norm_row.get('star rating')
            or norm_row.get('rating')
            or norm_row.get('your rating')
            or norm_row.get('score')
        )
        try:
            rewatches = max(0, min(10000, int(norm_row.get('rewatch_count') or norm_row.get('rewatches') or norm_row.get('read count') or 0)))
        except ValueError:
            rewatches = 0
        notes = (
            norm_row.get('media_note')
            or norm_row.get('my review')
            or norm_row.get('review')
            or norm_row.get('notes')
            or ''
        ).lstrip("'").strip()[:5000]
        is_fav = (norm_row.get('is_favorite') or norm_row.get('favorite') or '').lower() in ('1', 'true', 'yes')
        key = (mtype, title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'media_type': mtype,
            'status': status,
            'personal_rate': rating,
            'rewatch_count': rewatches,
            'media_note': notes,
            'is_favorite': is_fav,
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            break
    return items


def parse_mal_xml_bytes(raw_bytes: bytes) -> list[dict]:
    if raw_bytes[:2] == b'\x1f\x8b':
        raw_bytes = _safe_gunzip(raw_bytes)
    text = raw_bytes.decode('utf-8-sig', errors='replace')
    if _XML_DANGER_RE.search(text):
        raise ValueError('Unsafe XML DOCTYPE or ENTITY declarations are not allowed.')
    root = ET.fromstring(text)
    items = []
    seen = set()

    for node in root.findall('.//anime'):
        title = (node.findtext('series_title') or '').strip()[:255]
        if not title:
            continue
        mal_id = (node.findtext('series_animedb_id') or '').strip()
        status = _normalize_status(node.findtext('my_status') or '', 'anime')
        rating = _parse_rating_value(node.findtext('my_score'))
        try:
            rewatches = max(0, int(node.findtext('my_times_watched') or 0))
        except ValueError:
            rewatches = 0
        notes = (node.findtext('my_comments') or '').strip()[:5000]
        key = ('anime', title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'external_hint_id': mal_id,
            'media_type': 'anime',
            'status': status,
            'personal_rate': rating,
            'rewatch_count': rewatches,
            'media_note': notes,
            'is_favorite': False,
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            return items

    for node in root.findall('.//manga'):
        title = (node.findtext('manga_title') or '').strip()[:255]
        if not title:
            continue
        status = _normalize_status(node.findtext('my_status') or '', 'manga')
        rating = _parse_rating_value(node.findtext('my_score'))
        notes = (node.findtext('my_comments') or '').strip()[:5000]
        key = ('manga', title.lower())
        if key in seen:
            continue
        seen.add(key)
        items.append({
            'title': title,
            'media_type': 'manga',
            'status': status,
            'personal_rate': rating,
            'rewatch_count': 0,
            'media_note': notes,
            'is_favorite': False,
        })
        if len(items) >= MAX_IMPORT_ITEMS:
            break
    return items


def fetch_anilist_collection(username: str, media_type: str = 'anime') -> list[dict]:
    clean_user = (username or '').strip()[:60]
    if not clean_user:
        return []
    al_type = 'MANGA' if media_type in ('manga', 'novel') else 'ANIME'
    query = """
    query ($userName: String!, $type: MediaType) {
      MediaListCollection(userName: $userName, type: $type) {
        lists {
          entries {
            status
            score
            repeat
            notes
            media {
              id
              title { english romaji native }
              description
              coverImage { large }
              averageScore
              genres
              tags { name rank isMediaSpoiler }
              startDate { year month day }
            }
          }
        }
      }
    }
    """
    resp = requests.post(
        ANILIST_URL,
        json={'query': query, 'variables': {'userName': clean_user, 'type': al_type}},
        timeout=(4.0, 12.0),
    )
    if resp.status_code != 200:
        raise ValueError(f'AniList returned status {resp.status_code}.')
    payload = resp.json() or {}
    lists = ((payload.get('data') or {}).get('MediaListCollection') or {}).get('lists') or []
    mtype_out = 'manga' if al_type == 'MANGA' else 'anime'
    items = []
    seen = set()

    for lst in lists:
        for entry in lst.get('entries') or []:
            media = entry.get('media') or {}
            title_obj = media.get('title') or {}
            title = (title_obj.get('english') or title_obj.get('romaji') or title_obj.get('native') or '').strip()[:255]
            ext_id = str(media.get('id') or '').strip()
            if not title:
                continue
            key = (mtype_out, ext_id or title.lower())
            if key in seen:
                continue
            seen.add(key)
            sd = media.get('startDate') or {}
            rel_date = None
            if sd.get('year'):
                rel_date = f"{sd['year']:04d}-{(sd.get('month') or 1):02d}-{(sd.get('day') or 1):02d}"
            items.append({
                'title': title,
                'media_type': mtype_out,
                'status': _normalize_status(entry.get('status') or '', mtype_out),
                'personal_rate': _parse_rating_value(entry.get('score')),
                'rewatch_count': max(0, int(entry.get('repeat') or 0)),
                'media_note': (entry.get('notes') or '').strip()[:5000],
                'is_favorite': False,
                'direct_media': {
                    'external_id': ext_id or f'al-sync-{len(items)}',
                    'media_type': mtype_out,
                    'media_title': title,
                    'media_description': _clean_html(media.get('description') or '')[:5000],
                    'media_image': sanitize_image_url((media.get('coverImage') or {}).get('large') or ''),
                    'media_release_date': _parse_date(rel_date) if rel_date else None,
                    'media_rate': round(media['averageScore'] / 10.0, 2) if media.get('averageScore') else None,
                    'genre': _merge_anilist_genres_and_tags(media),
                },
            })
            if len(items) >= MAX_IMPORT_ITEMS:
                return items
    return items


def _fetch_anilist_prequel_root(anilist_id: int) -> dict | None:
    """
    Walk AniList PREQUEL relations up to 6 hops to find the canonical 1st TV/Movie/ONA season.
    """
    query = """
    query ($id: Int!) {
      Media(id: $id, type: ANIME) {
        id
        format
        title { english romaji native }
        description
        coverImage { large }
        averageScore
        genres
        tags { name rank isMediaSpoiler }
        startDate { year month day }
        relations {
          edges {
            relationType
            node {
              id
              type
              format
              title { english romaji native }
              description
              coverImage { large }
              averageScore
              genres
              tags { name rank isMediaSpoiler }
              startDate { year month day }
            }
          }
        }
      }
    }
    """
    current_id = anilist_id
    current_node = None
    visited = set()

    for _ in range(6):
        if current_id in visited:
            break
        visited.add(current_id)
        try:
            resp = requests.post(
                ANILIST_URL,
                json={'query': query, 'variables': {'id': int(current_id)}},
                timeout=(4.0, 10.0),
            )
            if resp.status_code != 200:
                break
            media = ((resp.json() or {}).get('data') or {}).get('Media')
            if not media:
                break
            current_node = media
            edges = (media.get('relations') or {}).get('edges') or []
            prequel_node = None
            for edge in edges:
                if edge.get('relationType') == 'PREQUEL':
                    node = edge.get('node') or {}
                    if node.get('type') == 'ANIME' and node.get('format') in ('TV', 'TV_SHORT', 'MOVIE', 'ONA', None):
                        prequel_node = node
                        break
            if not prequel_node or not prequel_node.get('id') or prequel_node['id'] in visited:
                break
            current_id = int(prequel_node['id'])
        except Exception:
            break

    if not current_node:
        return None
    title_obj = current_node.get('title') or {}
    title = (title_obj.get('english') or title_obj.get('romaji') or title_obj.get('native') or '').strip()[:255]
    if not title:
        return None
    sd = current_node.get('startDate') or {}
    rel_date = None
    if sd.get('year'):
        rel_date = _parse_date(f"{sd['year']:04d}-{(sd.get('month') or 1):02d}-{(sd.get('day') or 1):02d}")
    return {
        'external_id': str(current_node['id']),
        'media_type': 'anime',
        'media_title': title,
        'media_description': _clean_html(current_node.get('description') or '')[:5000],
        'media_image': sanitize_image_url((current_node.get('coverImage') or {}).get('large') or ''),
        'media_release_date': rel_date,
        'media_rate': round(current_node['averageScore'] / 10.0, 2) if current_node.get('averageScore') else None,
        'genre': _merge_anilist_genres_and_tags(current_node),
    }


def resolve_canonical_first_season(raw_title: str, media_type: str) -> dict | None:
    """
    Search catalog while strictly resolving ONLY the 1st canonical season (ignoring Season 2+/OVAs).
    """
    mtype = _normalize_media_type(media_type)
    base_title = clean_canonical_query_title(raw_title)

    # Check local catalog first before hitting external APIs
    local_match = (
        Media.objects.filter(media_type__iexact=mtype, media_title__iexact=base_title).first()
        or Media.objects.filter(media_type__iexact=mtype, media_title__icontains=base_title).order_by('media_release_date', 'id').first()
    )
    if local_match and not _SEQUEL_TITLE_MARKER_RE.search(local_match.media_title):
        return {
            'external_id': str(local_match.external_id),
            'media_type': local_match.media_type,
            'media_title': local_match.media_title,
            'media_description': local_match.media_description,
            'media_image': sanitize_image_url(local_match.media_image),
            'media_release_date': local_match.media_release_date,
            'media_rate': float(local_match.media_rate) if local_match.media_rate is not None else None,
            'genre': local_match.genre or [],
        }

    page_payload = search_media_page(query=base_title, media_type=mtype, page=1)
    candidates = page_payload.get('results') or []
    if not candidates:
        return None

    # Prefer candidates that do NOT contain sequel/OVA markers
    non_sequels = [c for c in candidates if not _SEQUEL_TITLE_MARKER_RE.search(c.get('media_title') or '')]
    chosen = non_sequels[0] if non_sequels else candidates[0]

    if mtype == 'anime' and page_payload.get('provider') == 'anilist':
        ext_id = str(chosen.get('external_id') or '').strip()
        if ext_id.isdigit():
            root = _fetch_anilist_prequel_root(int(ext_id))
            if root:
                chosen = root

    return chosen


def _persist_resolved_entry(user, resolved_media: dict, item: dict, is_secret: bool) -> tuple[bool, UserLibraryLog | None]:
    """Persist Media + UserLibraryLog; returns (created_bool, log_obj)."""
    ext_id = str(resolved_media.get('external_id') or '').strip()[:100]
    mtype = _normalize_media_type(resolved_media.get('media_type') or item.get('media_type') or 'anime')
    title = (resolved_media.get('media_title') or item.get('title') or '').strip()[:255]
    if not ext_id or not title:
        return False, None

    rel_date = resolved_media.get('media_release_date')
    if isinstance(rel_date, str):
        rel_date = _parse_date(rel_date)

    try:
        with transaction.atomic():
            media, _ = Media.objects.get_or_create(
                external_id=ext_id,
                media_type=mtype,
                defaults={
                    'media_title': title,
                    'media_description': (resolved_media.get('media_description') or '')[:5000],
                    'media_image': sanitize_image_url(resolved_media.get('media_image') or ''),
                    'media_release_date': rel_date,
                    'media_rate': resolved_media.get('media_rate'),
                    'genre': sanitize_genre_list(resolved_media.get('genre') or []),
                },
            )
    except IntegrityError:
        media = Media.objects.get(external_id=ext_id, media_type=mtype)

    status = _normalize_status(item.get('status') or '', mtype)
    log_obj = None
    try:
        with transaction.atomic():
            log_obj, created = UserLibraryLog.objects.get_or_create(
                user=user,
                media=media,
                defaults={
                    'status': status,
                    'personal_rate': item.get('personal_rate'),
                    'rewatch_count': int(item.get('rewatch_count') or 0),
                    'media_note': (item.get('media_note') or '')[:5000],
                    'is_favorite': bool(item.get('is_favorite', False)),
                    'is_secret': is_secret,
                },
            )
            if not created and log_obj.is_deleted:
                log_obj.is_deleted = False
                log_obj.is_secret = is_secret
                log_obj.status = status
                if item.get('personal_rate') is not None:
                    log_obj.personal_rate = item.get('personal_rate')
                if item.get('rewatch_count'):
                    log_obj.rewatch_count = int(item.get('rewatch_count') or 0)
                if item.get('media_note'):
                    log_obj.media_note = (item.get('media_note') or '')[:5000]
                if item.get('is_favorite'):
                    log_obj.is_favorite = True
                log_obj.save()
                created = True
    except IntegrityError:
        created = False
        log_obj = UserLibraryLog.objects.filter(user=user, media=media).select_related('media').first()
    if created and log_obj is not None and log_obj.is_favorite:
        from apps.library.views import _sync_user_log_to_favorites_folder
        _sync_user_log_to_favorites_folder(log_obj)
    return created, log_obj


STALE_IMPORT_JOB_MINUTES = 15


def recover_stale_import_jobs(user=None) -> int:
    """Mark queued/running jobs whose background thread stopped (e.g. server restart) as failed."""
    from datetime import timedelta

    cutoff = timezone.now() - timedelta(minutes=STALE_IMPORT_JOB_MINUTES)
    qs = ImportJob.objects.filter(
        status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
        updated_at__lt=cutoff,
    )
    if user is not None:
        qs = qs.filter(user=user)
    return qs.update(
        status=ImportJob.STATUS_FAILED,
        error_message='Interrupted by server restart — you can safely re-run this import.',
        current_label='Interrupted',
        updated_at=timezone.now(),
    )


def _find_existing_user_library_log(
    user,
    raw_title: str,
    media_type: str,
    is_secret: bool,
) -> UserLibraryLog | None:
    """
    Search the user's existing active library FIRST (zero external API calls).
    Checks exact match, canonicalized 1st-season title match, and safe substring match.
    """
    mtype = _normalize_media_type(media_type)
    cleaned_raw = (raw_title or '').strip()
    base_title = clean_canonical_query_title(cleaned_raw)
    if not cleaned_raw:
        return None

    qs = UserLibraryLog.objects.filter(
        user=user,
        is_deleted=False,
        is_secret=is_secret,
    ).select_related('media')

    if mtype == 'novel':
        qs = qs.filter(media__media_type__in=('novel', 'light novel'))
    else:
        qs = qs.filter(media__media_type__iexact=mtype)

    exact = qs.filter(media__media_title__iexact=cleaned_raw).first()
    if exact:
        return exact
    if base_title and base_title.lower() != cleaned_raw.lower():
        exact_base = qs.filter(media__media_title__iexact=base_title).first()
        if exact_base:
            return exact_base

    if len(base_title) >= 4:
        candidates = list(
            qs.filter(media__media_title__icontains=base_title)
            .order_by('media__media_release_date', 'id')[:10]
        )
        if candidates:
            non_sequels = [c for c in candidates if not _SEQUEL_TITLE_MARKER_RE.search(c.media.media_title or '')]
            return non_sequels[0] if non_sequels else candidates[0]

    return None


def _attach_log_to_folder(folder, log_obj: UserLibraryLog) -> tuple[bool, int | None]:
    """
    Add or resurrect a FolderItem linking log_obj into folder.
    Returns (added_to_folder_bool, folder_item_id).
    """
    from apps.user_library_log.models import FolderItem

    now = timezone.now()
    try:
        with transaction.atomic():
            fi, created = FolderItem.objects.get_or_create(
                folder=folder,
                library_log=log_obj,
                defaults={'is_deleted': False},
            )
            if not created:
                if fi.is_deleted:
                    fi.is_deleted = False
                    fi.added_at = now
                    fi.save(update_fields=['is_deleted', 'added_at', 'updated_at'])
                    created = True
                else:
                    return False, fi.id
    except IntegrityError:
        fi = FolderItem.objects.filter(folder=folder, library_log=log_obj).first()
        if fi and fi.is_deleted:
            fi.is_deleted = False
            fi.added_at = now
            fi.save(update_fields=['is_deleted', 'added_at', 'updated_at'])
            created = True
        else:
            return False, (fi.id if fi else None)

    if created and folder.name.strip().lower() in ('favorites', 'secret favorites') and not log_obj.is_favorite:
        log_obj.is_favorite = True
        log_obj.save(update_fields=['is_favorite', 'updated_at'])
    return created, fi.id


def _find_other_folder_membership(user, target_folder, log_obj: UserLibraryLog, is_secret: bool) -> str | None:
    """
    Return the name of another custom folder containing log_obj (excluding target_folder
    and auto-synced Favorites), or None if not placed in any other custom folder.
    """
    from apps.user_library_log.models import FolderItem

    other = (
        FolderItem.objects.filter(
            library_log=log_obj,
            is_deleted=False,
            folder__user=user,
            folder__is_deleted=False,
            folder__is_secret=is_secret,
        )
        .exclude(folder=target_folder)
        .exclude(folder__name__iexact='Favorites')
        .exclude(folder__name__iexact='Secret Favorites')
        .select_related('folder')
        .first()
    )
    return other.folder.name if other else None


def process_import_job(
    job_id: int,
    items: list[dict],
    throttle_seconds: float = 0.85,
    target_folder_id: int | None = None,
    skip_in_other_folders: bool = True,
) -> None:
    from apps.user_library_log.models import FolderItem, LibraryFolder

    try:
        job = ImportJob.objects.select_related('user').filter(id=job_id).first()
        if not job:
            return
        target_folder = None
        if target_folder_id is not None:
            target_folder = LibraryFolder.objects.filter(
                id=target_folder_id,
                user=job.user,
                is_deleted=False,
                is_secret=job.is_secret,
            ).first()
            if not target_folder:
                job.status = ImportJob.STATUS_FAILED
                job.error_message = 'Target folder was deleted or is unavailable.'
                job.current_label = 'Folder unavailable'
                job.save(update_fields=['status', 'error_message', 'current_label', 'updated_at'])
                return

        job.status = ImportJob.STATUS_RUNNING
        job.total_items = len(items)
        job.save(update_fields=['status', 'total_items', 'updated_at'])

        unresolved = []
        added_log_ids = []
        added_snapshot = []
        skipped_snapshot = []
        processed = 0
        added = 0
        skipped = 0
        failed = 0
        total_len = len(items)

        for idx, item in enumerate(items):
            current_status = (
                ImportJob.objects.filter(id=job_id).values_list('status', flat=True).first()
            )
            if current_status == ImportJob.STATUS_CANCELLED:
                ImportJob.objects.filter(id=job_id).update(
                    processed_items=processed,
                    added_items=added,
                    skipped_items=skipped,
                    failed_items=failed,
                    unresolved_titles=unresolved[:50],
                    added_log_ids=added_log_ids[:MAX_IMPORT_ITEMS],
                    added_items_snapshot=added_snapshot[:MAX_IMPORT_ITEMS],
                    skipped_items_snapshot=skipped_snapshot[:MAX_IMPORT_ITEMS],
                    updated_at=timezone.now(),
                )
                return

            title = (item.get('title') or '').strip()
            mtype = _normalize_media_type(item.get('media_type') or job.media_type)
            hit_external_api = False

            if target_folder is not None:
                label_text = f"Checking library for: {title[:120]}"
                try:
                    existing_log = _find_existing_user_library_log(
                        job.user, title, mtype, is_secret=job.is_secret
                    )
                    if existing_log is not None:
                        in_target = FolderItem.objects.filter(
                            folder=target_folder,
                            library_log=existing_log,
                            is_deleted=False,
                        ).exists()
                        if in_target:
                            skipped += 1
                            skipped_snapshot.append({
                                'log_id': existing_log.id,
                                'folder_id': target_folder.id,
                                'folder_name': target_folder.name,
                                'media_id': existing_log.media_id,
                                'title': existing_log.media.media_title,
                                'media_type': existing_log.media.media_type,
                                'status': f'Already in {target_folder.name}',
                                'image': sanitize_image_url(existing_log.media.media_image),
                            })
                        else:
                            other_folder_name = (
                                _find_other_folder_membership(
                                    job.user, target_folder, existing_log, is_secret=job.is_secret
                                )
                                if skip_in_other_folders
                                else None
                            )
                            if other_folder_name:
                                skipped += 1
                                skipped_snapshot.append({
                                    'log_id': existing_log.id,
                                    'folder_id': target_folder.id,
                                    'folder_name': target_folder.name,
                                    'media_id': existing_log.media_id,
                                    'title': existing_log.media.media_title,
                                    'media_type': existing_log.media.media_type,
                                    'status': f'Already in folder: {other_folder_name}',
                                    'image': sanitize_image_url(existing_log.media.media_image),
                                })
                            else:
                                linked, fi_id = _attach_log_to_folder(target_folder, existing_log)
                                if linked:
                                    added += 1
                                    added_snapshot.append({
                                        'log_id': existing_log.id,
                                        'folder_id': target_folder.id,
                                        'folder_name': target_folder.name,
                                        'folder_item_id': fi_id,
                                        'created_library_log': False,
                                        'media_id': existing_log.media_id,
                                        'title': existing_log.media.media_title,
                                        'media_type': existing_log.media.media_type,
                                        'status': f'Added from library · {existing_log.status.title()}',
                                        'image': sanitize_image_url(existing_log.media.media_image),
                                    })
                                else:
                                    skipped += 1
                                    skipped_snapshot.append({
                                        'log_id': existing_log.id,
                                        'folder_id': target_folder.id,
                                        'folder_name': target_folder.name,
                                        'media_id': existing_log.media_id,
                                        'title': existing_log.media.media_title,
                                        'media_type': existing_log.media.media_type,
                                        'status': f'Already in {target_folder.name}',
                                        'image': sanitize_image_url(existing_log.media.media_image),
                                    })
                    else:
                        # Not in user's existing library -> fetch from API, add to library & target folder
                        label_text = f"Fetching from catalog: {title[:120]}"
                        hit_external_api = not bool(item.get('direct_media'))
                        resolved = item.get('direct_media') or resolve_canonical_first_season(title, mtype)
                        if not resolved:
                            failed += 1
                            unresolved.append(title)
                        else:
                            created_log, log_obj = _persist_resolved_entry(
                                job.user, resolved, item, is_secret=job.is_secret
                            )
                            if log_obj is None:
                                failed += 1
                                unresolved.append(title)
                            else:
                                # Even if resolved via alias to an existing log, respect folder rules
                                in_target = FolderItem.objects.filter(
                                    folder=target_folder,
                                    library_log=log_obj,
                                    is_deleted=False,
                                ).exists()
                                other_folder_name = (
                                    _find_other_folder_membership(
                                        job.user, target_folder, log_obj, is_secret=job.is_secret
                                    )
                                    if (not created_log and skip_in_other_folders and not in_target)
                                    else None
                                )
                                if in_target:
                                    skipped += 1
                                    skipped_snapshot.append({
                                        'log_id': log_obj.id,
                                        'folder_id': target_folder.id,
                                        'folder_name': target_folder.name,
                                        'media_id': log_obj.media_id,
                                        'title': log_obj.media.media_title,
                                        'media_type': log_obj.media.media_type,
                                        'status': f'Already in {target_folder.name}',
                                        'image': sanitize_image_url(log_obj.media.media_image),
                                    })
                                elif other_folder_name:
                                    skipped += 1
                                    skipped_snapshot.append({
                                        'log_id': log_obj.id,
                                        'folder_id': target_folder.id,
                                        'folder_name': target_folder.name,
                                        'media_id': log_obj.media_id,
                                        'title': log_obj.media.media_title,
                                        'media_type': log_obj.media.media_type,
                                        'status': f'Already in folder: {other_folder_name}',
                                        'image': sanitize_image_url(log_obj.media.media_image),
                                    })
                                else:
                                    linked, fi_id = _attach_log_to_folder(target_folder, log_obj)
                                    if created_log:
                                        added_log_ids.append(log_obj.id)
                                    if linked or created_log:
                                        added += 1
                                        added_snapshot.append({
                                            'log_id': log_obj.id,
                                            'folder_id': target_folder.id,
                                            'folder_name': target_folder.name,
                                            'folder_item_id': fi_id,
                                            'created_library_log': created_log,
                                            'media_id': log_obj.media_id,
                                            'title': log_obj.media.media_title,
                                            'media_type': log_obj.media.media_type,
                                            'status': (
                                                f'Added to library & {target_folder.name}'
                                                if created_log
                                                else f'Added from library · {log_obj.status.title()}'
                                            ),
                                            'image': sanitize_image_url(log_obj.media.media_image),
                                        })
                                    else:
                                        skipped += 1
                                        skipped_snapshot.append({
                                            'log_id': log_obj.id,
                                            'folder_id': target_folder.id,
                                            'folder_name': target_folder.name,
                                            'media_id': log_obj.media_id,
                                            'title': log_obj.media.media_title,
                                            'media_type': log_obj.media.media_type,
                                            'status': f'Already in {target_folder.name}',
                                            'image': sanitize_image_url(log_obj.media.media_image),
                                        })
                except Exception as exc:
                    logger.warning("Folder import item '%s' failed: %s", title, exc)
                    failed += 1
                    unresolved.append(title)
            else:
                label_text = f"Matching 1st canonical season: {title[:120]}"
                hit_external_api = not bool(item.get('direct_media'))
                try:
                    resolved = item.get('direct_media') or resolve_canonical_first_season(title, mtype)
                    if not resolved:
                        failed += 1
                        unresolved.append(title)
                    else:
                        created, log_obj = _persist_resolved_entry(job.user, resolved, item, is_secret=job.is_secret)
                        if created and log_obj is not None:
                            added += 1
                            added_log_ids.append(log_obj.id)
                            added_snapshot.append({
                                'log_id': log_obj.id,
                                'media_id': log_obj.media_id,
                                'title': log_obj.media.media_title,
                                'media_type': log_obj.media.media_type,
                                'status': log_obj.status,
                                'image': sanitize_image_url(log_obj.media.media_image),
                            })
                        else:
                            skipped += 1
                            if log_obj is not None:
                                skipped_snapshot.append({
                                    'log_id': log_obj.id,
                                    'media_id': log_obj.media_id,
                                    'title': log_obj.media.media_title,
                                    'media_type': log_obj.media.media_type,
                                    'status': log_obj.status,
                                    'image': sanitize_image_url(log_obj.media.media_image),
                                })
                            else:
                                skipped_snapshot.append({
                                    'log_id': None,
                                    'media_id': None,
                                    'title': resolved.get('media_title') or title,
                                    'media_type': resolved.get('media_type') or mtype,
                                    'status': item.get('status') or '',
                                    'image': sanitize_image_url(resolved.get('media_image') or ''),
                                })
                except Exception as exc:
                    logger.warning("Import item '%s' failed: %s", title, exc)
                    failed += 1
                    unresolved.append(title)

            processed = idx + 1
            if processed == 1 or processed == total_len or throttle_seconds > 0 or processed % 3 == 0:
                ImportJob.objects.filter(id=job_id).update(
                    processed_items=processed,
                    added_items=added,
                    skipped_items=skipped,
                    failed_items=failed,
                    current_label=label_text,
                    unresolved_titles=unresolved[:50],
                    added_log_ids=added_log_ids[:MAX_IMPORT_ITEMS],
                    added_items_snapshot=added_snapshot[:MAX_IMPORT_ITEMS],
                    skipped_items_snapshot=skipped_snapshot[:MAX_IMPORT_ITEMS],
                    updated_at=timezone.now(),
                )
            if throttle_seconds > 0 and idx < total_len - 1 and hit_external_api:
                time.sleep(throttle_seconds)

        ImportJob.objects.filter(id=job_id).update(
            status=ImportJob.STATUS_COMPLETED,
            processed_items=processed,
            added_items=added,
            skipped_items=skipped,
            failed_items=failed,
            unresolved_titles=unresolved[:50],
            added_log_ids=added_log_ids[:MAX_IMPORT_ITEMS],
            added_items_snapshot=added_snapshot[:MAX_IMPORT_ITEMS],
            skipped_items_snapshot=skipped_snapshot[:MAX_IMPORT_ITEMS],
            current_label='Completed',
            updated_at=timezone.now(),
        )
    except Exception:
        logger.exception("Import job %s failed", job_id)
        ImportJob.objects.filter(id=job_id).update(
            status=ImportJob.STATUS_FAILED,
            error_message='Import stopped unexpectedly. Please try again.',
            current_label='Failed',
            updated_at=timezone.now(),
        )
    finally:
        close_old_connections()


def undo_import_job(job: ImportJob) -> int:
    """
    Revert an import job safely:
    - Soft-deletes ONLY UserLibraryLog rows newly created by this job (`added_log_ids`).
    - For folder imports, also soft-deletes FolderItem links created by this job
      without touching pre-existing library logs.
    """
    from apps.user_library_log.models import FolderItem

    if job.status == ImportJob.STATUS_UNDONE:
        return 0
    log_ids = [int(x) for x in (job.added_log_ids or []) if str(x).isdigit()]
    folder_item_ids = [
        int(entry['folder_item_id'])
        for entry in (job.added_items_snapshot or [])
        if isinstance(entry, dict) and str(entry.get('folder_item_id', '')).isdigit()
    ]
    removed_logs = 0
    removed_folder_only = 0
    now = timezone.now()
    if log_ids:
        qs = UserLibraryLog.objects.filter(
            user=job.user,
            id__in=log_ids,
            is_deleted=False,
        )
        removed_logs = qs.update(is_deleted=True, is_favorite=False, updated_at=now)
        FolderItem.objects.filter(library_log_id__in=log_ids, is_deleted=False).update(
            is_deleted=True,
            updated_at=now,
        )
    if folder_item_ids:
        removed_folder_only = (
            FolderItem.objects.filter(
                id__in=folder_item_ids,
                folder__user=job.user,
                is_deleted=False,
            )
            .exclude(library_log_id__in=log_ids)
            .update(is_deleted=True, updated_at=now)
        )
    removed = removed_logs + removed_folder_only
    job.status = ImportJob.STATUS_UNDONE
    job.undone_at = now
    job.current_label = f'Undone ({removed} item{"s" if removed != 1 else ""} reverted)'
    job.save(update_fields=['status', 'undone_at', 'current_label', 'updated_at'])
    return removed


def start_import_job(
    *,
    user,
    source: str,
    media_type: str,
    items: list[dict],
    is_secret: bool = False,
    run_sync: bool = False,
    throttle_seconds: float = 0.85,
    target_folder_id: int | None = None,
    skip_in_other_folders: bool = True,
) -> ImportJob:
    initial_label = 'Queued for canonical season lookup…'
    if target_folder_id:
        from apps.user_library_log.models import LibraryFolder
        fname = LibraryFolder.objects.filter(id=target_folder_id, user=user).values_list('name', flat=True).first()
        initial_label = f'Importing into {fname}…' if fname else 'Checking your library first…'

    job = ImportJob.objects.create(
        user=user,
        source=source[:24],
        media_type=_normalize_media_type(media_type),
        status=ImportJob.STATUS_QUEUED,
        total_items=len(items),
        current_label=initial_label,
        is_secret=is_secret,
    )
    if run_sync:
        process_import_job(
            job.id,
            items,
            throttle_seconds=throttle_seconds,
            target_folder_id=target_folder_id,
            skip_in_other_folders=skip_in_other_folders,
        )
        job.refresh_from_db()
    else:
        thread = threading.Thread(
            target=process_import_job,
            args=(job.id, items, throttle_seconds, target_folder_id, skip_in_other_folders),
            daemon=True,
        )
        thread.start()
    return job


def _csv_safe_cell(val) -> str:
    text = str(val if val is not None else '')
    if text and text[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + text
    return text


def _md_escape_cell(val) -> str:
    text = str(val if val is not None else '').replace('\r\n', ' ').replace('\n', ' ').strip()
    return text.replace('|', '\\|')


def _render_markdown_export(
    title_heading: str,
    subtitle: str,
    logs: list,
    include_notes: bool = True,
    guest_mode: bool = False,
) -> bytes:
    lines = [f'# {title_heading}', '', f'> {subtitle}', '']
    if not logs:
        lines.append('_No titles yet._')
        return ('\n'.join(lines) + '\n').encode('utf-8')

    groups: dict[str, list] = {}
    for log in logs:
        mtype = (log.media.media_type or 'other').strip().title()
        groups.setdefault(mtype, []).append(log)

    for group_name, group_logs in groups.items():
        lines.append(f'## {group_name} ({len(group_logs)})')
        lines.append('')
        if guest_mode:
            lines.append('| Title | Year | Genres |')
            lines.append('| --- | --- | --- |')
        elif include_notes:
            lines.append('| Title | Status | Rating | Rewatches | Notes |')
            lines.append('| --- | --- | --- | --- | --- |')
        else:
            lines.append('| Title | Status | Rating | Year |')
            lines.append('| --- | --- | --- | --- |')
        for log in group_logs:
            if guest_mode:
                year = log.media.media_release_date.year if log.media.media_release_date else '—'
                genres_str = ', '.join(log.media.genre or []) if isinstance(log.media.genre, list) else ''
                lines.append(
                    f'| {_md_escape_cell(log.media.media_title)} '
                    f'| {year} '
                    f'| {_md_escape_cell(genres_str or "—")} |'
                )
            elif include_notes:
                rating_str = f'{log.personal_rate}/5' if log.personal_rate else '—'
                lines.append(
                    f'| {_md_escape_cell(log.media.media_title)} '
                    f'| {_md_escape_cell(log.status.title())} '
                    f'| {rating_str} '
                    f'| {int(log.rewatch_count or 0)} '
                    f'| {_md_escape_cell(log.media_note)} |'
                )
            else:
                rating_str = f'{log.personal_rate}/5' if log.personal_rate else '—'
                year = log.media.media_release_date.year if log.media.media_release_date else '—'
                lines.append(
                    f'| {_md_escape_cell(log.media.media_title)} '
                    f'| {_md_escape_cell(log.status.title())} '
                    f'| {rating_str} '
                    f'| {year} |'
                )
        lines.append('')

    return ('\n'.join(lines).rstrip() + '\n').encode('utf-8')


def build_shared_folder_export(folder, items: list, fmt: str = 'csv') -> tuple[bytes, str, str]:
    """
    Export a public or unlisted shared folder for guests.
    Exports clean titles & catalog metadata ONLY (excludes owner personal status,
    owner star ratings, private notes, and any secret/deleted items) so guests can
    import the recommendations cleanly into their own library as planned & unrated.
    """
    logs = [fi.library_log for fi in items]
    fmt = (fmt or 'csv').strip().lower()
    raw_slug = re.sub(r'[^a-z0-9]+', '-', (folder.name or f'folder-{folder.id}').lower()).strip('-')
    slug = (raw_slug or f'folder-{folder.id}')[:48]
    owner_username = folder.user.username

    if fmt in ('md', 'markdown'):
        content = _render_markdown_export(
            title_heading=f'{folder.name} — shared by @{owner_username}',
            subtitle=f'{len(logs)} title{"s" if len(logs) != 1 else ""} exported from renote',
            logs=logs,
            include_notes=False,
            guest_mode=True,
        )
        return content, 'text/markdown; charset=utf-8', f'renote-{slug}.md'

    if fmt == 'txt':
        lines = [f'# {folder.name} — shared by @{owner_username} on renote']
        for log in logs:
            lines.append(f'- {log.media.media_title} ({log.media.media_type.title()})')
        return ('\n'.join(lines) + '\n').encode('utf-8'), 'text/plain; charset=utf-8', f'renote-{slug}.txt'

    if fmt == 'json':
        payload = {
            'app': 'renote',
            'folder': folder.name,
            'description': folder.description or '',
            'owner': owner_username,
            'visibility': folder.visibility,
            'items': [
                {
                    'external_id': log.media.external_id,
                    'media_type': log.media.media_type,
                    'media_title': log.media.media_title,
                    'release_year': log.media.media_release_date.year if log.media.media_release_date else None,
                    'genres': log.media.genre or [],
                }
                for log in logs
            ],
        }
        return json.dumps(payload, indent=2).encode('utf-8'), 'application/json; charset=utf-8', f'renote-{slug}.json'

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(['media_title', 'media_type', 'release_year', 'genres'])
    for log in logs:
        genres_str = ', '.join(log.media.genre or []) if isinstance(log.media.genre, list) else ''
        year = log.media.media_release_date.year if log.media.media_release_date else ''
        writer.writerow([
            _csv_safe_cell(log.media.media_title),
            _csv_safe_cell(log.media.media_type),
            year,
            _csv_safe_cell(genres_str),
        ])
    return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', f'renote-{slug}.csv'


def build_library_export(
    user,
    fmt: str = 'csv',
    is_secret: bool = False,
    media_type: str = '',
) -> tuple[bytes, str, str]:
    """
    Export active library logs isolated strictly to current Secret Mode state,
    with optional media-type filtering and platform-specific CSV presets.
    Returns (content_bytes, content_type, filename).
    """
    qs = UserLibraryLog.objects.filter(
        user=user,
        is_deleted=False,
        is_secret=is_secret,
    ).select_related('media')

    mtype_filter = (media_type or '').strip().lower()
    if mtype_filter == 'novel':
        qs = qs.filter(media__media_type__in=('novel', 'light novel'))
    elif mtype_filter in ('anime', 'manga', 'movie', 'music'):
        qs = qs.filter(media__media_type__iexact=mtype_filter)
    else:
        mtype_filter = ''

    logs = list(qs.order_by('media__media_type', 'media__media_title'))
    fmt = (fmt or 'csv').strip().lower()
    suffix = 'secret' if is_secret else 'library'
    if mtype_filter:
        suffix = f'{suffix}-{mtype_filter}'

    if fmt == 'letterboxd_csv':
        movie_logs = [l for l in logs if (l.media.media_type or '').lower() == 'movie']
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(['Title', 'Year', 'Rating', 'WatchedDate', 'Review'])
        for log in movie_logs:
            year = log.media.media_release_date.year if log.media.media_release_date else ''
            watched = log.updated_at.strftime('%Y-%m-%d') if (log.status or '').lower() == 'completed' and log.updated_at else ''
            writer.writerow([
                _csv_safe_cell(log.media.media_title),
                year,
                log.personal_rate if log.personal_rate is not None else '',
                watched,
                _csv_safe_cell(log.media_note),
            ])
        return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', f'renote-{suffix}-letterboxd.csv'

    if fmt == 'goodreads_csv':
        novel_logs = [l for l in logs if (l.media.media_type or '').lower() in ('novel', 'light novel')]
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(['Title', 'Author', 'My Rating', 'Exclusive Shelf', 'My Review'])
        for log in novel_logs:
            st = (log.status or '').lower()
            shelf = 'read' if st == 'completed' else ('currently-reading' if st == 'reading' else 'to-read')
            writer.writerow([
                _csv_safe_cell(log.media.media_title),
                '',
                log.personal_rate if log.personal_rate is not None else '',
                shelf,
                _csv_safe_cell(log.media_note),
            ])
        return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', f'renote-{suffix}-goodreads.csv'

    if fmt == 'music_csv':
        music_logs = [l for l in logs if (l.media.media_type or '').lower() == 'music']
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(['Track Name', 'Artist Name(s)', 'Status', 'Rating', 'Notes'])
        for log in music_logs:
            raw_t = log.media.media_title or ''
            if ' — ' in raw_t:
                track_name, artist_name = raw_t.split(' — ', 1)
            elif ' - ' in raw_t:
                track_name, artist_name = raw_t.split(' - ', 1)
            else:
                track_name, artist_name = raw_t, ''
            writer.writerow([
                _csv_safe_cell(track_name.strip()),
                _csv_safe_cell(artist_name.strip()),
                _csv_safe_cell(log.status),
                log.personal_rate if log.personal_rate is not None else '',
                _csv_safe_cell(log.media_note),
            ])
        return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', f'renote-{suffix}-music.csv'

    if fmt in ('md', 'markdown'):
        content = _render_markdown_export(
            title_heading=f'renote export (@{user.username})',
            subtitle=f'{len(logs)} title{"s" if len(logs) != 1 else ""} exported from renote',
            logs=logs,
            include_notes=True,
        )
        return content, 'text/markdown; charset=utf-8', f'renote-{suffix}.md'

    if fmt == 'txt':
        lines = [f"# renote export (@{user.username})"]
        for log in logs:
            rate_str = f" ★{log.personal_rate}/5" if log.personal_rate else ''
            lines.append(
                f"- {log.media.media_title} ({log.media.media_type.title()}) [{log.status.title()}]{rate_str}"
            )
        return ('\n'.join(lines) + '\n').encode('utf-8'), 'text/plain; charset=utf-8', f'renote-{suffix}.txt'

    if fmt == 'xml':
        xml_lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<myanimelist>']
        for log in logs:
            mtype = (log.media.media_type or '').lower()
            if mtype not in ('anime', 'manga'):
                continue
            tag = 'anime' if mtype == 'anime' else 'manga'
            id_tag = 'series_animedb_id' if mtype == 'anime' else 'manga_mangadb_id'
            title_tag = 'series_title' if mtype == 'anime' else 'manga_title'
            mal_score = int(log.personal_rate * 2) if log.personal_rate else 0
            ext = log.media.external_id if str(log.media.external_id).isdigit() else '0'
            xml_lines.append(f'  <{tag}>')
            xml_lines.append(f'    <{id_tag}>{xml_escape(str(ext))}</{id_tag}>')
            xml_lines.append(f'    <{title_tag}>{xml_escape(log.media.media_title)}</{title_tag}>')
            xml_lines.append(f'    <my_score>{mal_score}</my_score>')
            xml_lines.append(f'    <my_status>{xml_escape(log.status.title())}</my_status>')
            xml_lines.append(f'    <my_times_watched>{int(log.rewatch_count or 0)}</my_times_watched>')
            xml_lines.append(f'    <my_comments>{xml_escape(log.media_note or "")}</my_comments>')
            xml_lines.append(f'  </{tag}>')
        xml_lines.append('</myanimelist>')
        return ('\n'.join(xml_lines) + '\n').encode('utf-8'), 'application/xml; charset=utf-8', f'renote-{suffix}-mal.xml'

    if fmt == 'json':
        payload = {
            'app': 'renote',
            'username': user.username,
            'items': [
                {
                    'external_id': log.media.external_id,
                    'media_type': log.media.media_type,
                    'media_title': log.media.media_title,
                    'status': log.status,
                    'personal_rate': log.personal_rate,
                    'rewatch_count': log.rewatch_count,
                    'is_favorite': log.is_favorite,
                    'media_note': log.media_note,
                    'genres': log.media.genre or [],
                }
                for log in logs
            ],
        }
        return json.dumps(payload, indent=2).encode('utf-8'), 'application/json; charset=utf-8', f'renote-{suffix}.json'

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(['media_title', 'media_type', 'status', 'personal_rate', 'rewatch_count', 'is_favorite', 'media_note', 'external_id'])
    for log in logs:
        writer.writerow([
            _csv_safe_cell(log.media.media_title),
            _csv_safe_cell(log.media.media_type),
            _csv_safe_cell(log.status),
            log.personal_rate if log.personal_rate is not None else '',
            log.rewatch_count or 0,
            'true' if log.is_favorite else 'false',
            _csv_safe_cell(log.media_note),
            _csv_safe_cell(log.media.external_id),
        ])
    return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', f'renote-{suffix}.csv'
