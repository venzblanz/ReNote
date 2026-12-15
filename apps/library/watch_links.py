import re
from urllib.parse import quote, quote_plus, urlparse

LEGAL_HOST_ALLOWLIST = frozenset({
    'crunchyroll.com',
    'www.crunchyroll.com',
    'hidive.com',
    'www.hidive.com',
    'netflix.com',
    'www.netflix.com',
    'hulu.com',
    'www.hulu.com',
    'disneyplus.com',
    'www.disneyplus.com',
    'primevideo.com',
    'www.primevideo.com',
    'amazon.com',
    'www.amazon.com',
    'youtube.com',
    'www.youtube.com',
    'music.youtube.com',
    'justwatch.com',
    'www.justwatch.com',
    'themoviedb.org',
    'www.themoviedb.org',
    'viz.com',
    'www.viz.com',
    'mangaplus.shueisha.co.jp',
    'kodansha.us',
    'j-novel.club',
    'global.bookwalker.jp',
    'bookwalker.jp',
    'openlibrary.org',
    'music.apple.com',
    'open.spotify.com',
    'bandcamp.com',
    'soundcloud.com',
    'tidal.com',
})


def is_legal_watch_url(url: str) -> bool:
    if not url or not isinstance(url, str):
        return False
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme != 'https':
        return False
    host = (parsed.hostname or '').lower()
    if not host:
        return False
    if host in LEGAL_HOST_ALLOWLIST:
        return True
    return any(host.endswith(f'.{allowed}') for allowed in LEGAL_HOST_ALLOWLIST)


def _add_link(links: list, seen_urls: set, *, label: str, url: str, kind: str, badge: str):
    if not is_legal_watch_url(url) or url in seen_urls:
        return
    seen_urls.add(url)
    host = (urlparse(url).hostname or '').replace('www.', '')
    links.append({
        'label': label,
        'url': url,
        'kind': kind,
        'badge': badge,
        'host': host,
    })


def _media_attr(media, key, default=''):
    if isinstance(media, dict):
        return media.get(key, default)
    return getattr(media, key, default)


def get_legal_watch_links(media) -> list[dict]:
    """
    Build verified, strictly legal streaming / reading / listening links for a catalog item.
    """
    title = (_media_attr(media, 'media_title', '') or '').strip()
    if not title:
        return []
    mtype = (_media_attr(media, 'media_type', 'anime') or 'anime').strip().lower()
    ext_id = str(_media_attr(media, 'external_id', '') or '').strip()
    desc = _media_attr(media, 'media_description', '') or ''
    q = quote_plus(title)

    links = []
    seen = set()

    # Extract official embedded URL if stored safely inside catalog metadata (e.g., Apple Music link)
    for match in re.findall(r'https://[^\s<>"\'\)]+', desc):
        clean_url = match.rstrip('.,;)')
        if 'music.apple.com' in clean_url:
            _add_link(links, seen, label='Apple Music', url=clean_url, kind='Listen', badge='Official Store')

    if mtype == 'anime':
        _add_link(links, seen, label='Crunchyroll', url=f'https://www.crunchyroll.com/search?q={q}', kind='Stream', badge='Licensed Anime')
        _add_link(links, seen, label='HIDIVE', url=f'https://www.hidive.com/search?q={q}', kind='Stream', badge='Licensed Anime')
        _add_link(links, seen, label='Netflix', url=f'https://www.netflix.com/search?q={q}', kind='Stream', badge='Subscription')
        _add_link(links, seen, label='JustWatch', url=f'https://www.justwatch.com/us/search?q={q}', kind='Availability', badge='Where to Stream')
        _add_link(links, seen, label='YouTube (Muse / Official)', url=f'https://www.youtube.com/results?search_query={q}+official+anime', kind='Stream', badge='Free Legal Clips/Eps')
    elif mtype in ('manga',):
        _add_link(links, seen, label='MANGA Plus (Shueisha)', url=f'https://mangaplus.shueisha.co.jp/search_result?keyword={q}', kind='Read', badge='Official Publisher')
        _add_link(links, seen, label='VIZ Media', url=f'https://www.viz.com/search?search={q}', kind='Read', badge='Official Publisher')
        _add_link(links, seen, label='Kodansha', url=f'https://kodansha.us/search/?q={q}', kind='Read', badge='Official Publisher')
        _add_link(links, seen, label='BOOK☆WALKER', url=f'https://global.bookwalker.jp/search/?word={q}', kind='Read', badge='Digital Store')
    elif mtype in ('novel', 'light novel'):
        if ext_id.startswith('/works/'):
            _add_link(links, seen, label='Open Library', url=f'https://openlibrary.org{ext_id}', kind='Read', badge='Open Access')
        else:
            _add_link(links, seen, label='Open Library', url=f'https://openlibrary.org/search?q={q}', kind='Read', badge='Open Access')
        _add_link(links, seen, label='J-Novel Club', url=f'https://j-novel.club/series?search={q}', kind='Read', badge='Official Publisher')
        _add_link(links, seen, label='BOOK☆WALKER', url=f'https://global.bookwalker.jp/search/?word={q}', kind='Read', badge='Digital Store')
    elif mtype == 'movie':
        if ext_id.isdigit():
            _add_link(links, seen, label='TMDB Watch Providers', url=f'https://www.themoviedb.org/movie/{ext_id}/watch', kind='Availability', badge='Official Listing')
        _add_link(links, seen, label='JustWatch', url=f'https://www.justwatch.com/us/search?q={q}', kind='Stream', badge='Where to Watch')
        _add_link(links, seen, label='Prime Video', url=f'https://www.primevideo.com/search/ref=atv_nb_sr?phrase={q}', kind='Stream / Rent', badge='Official Store')
        _add_link(links, seen, label='Netflix', url=f'https://www.netflix.com/search?q={q}', kind='Stream', badge='Subscription')
    elif mtype == 'music':
        music_term = re.sub(r'\s*[—–]\s*', ' ', title).strip()
        music_q_plus = quote_plus(music_term)
        music_q_path = quote(music_term, safe='')
        _add_link(links, seen, label='Spotify', url=f'https://open.spotify.com/search/{music_q_path}', kind='Listen', badge='Streaming')
        _add_link(links, seen, label='Apple Music', url=f'https://music.apple.com/us/search?term={music_q_plus}', kind='Listen', badge='Streaming')
        _add_link(links, seen, label='YouTube Music', url=f'https://music.youtube.com/search?q={music_q_plus}', kind='Listen', badge='Streaming')
        _add_link(links, seen, label='Bandcamp', url=f'https://bandcamp.com/search?q={music_q_plus}', kind='Support Artist', badge='Direct Store')

    return links
