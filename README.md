<div align="center">

<img src="static/images/renote_lotus_mascot_peeking.png" alt="renote mascot" width="96" />

# renote

**A sleek, multi-media personal catalog & watchlist tracker for anime, manga, movies, and novels.**

[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![Django](https://img.shields.io/badge/Django-5.2-092E20?style=flat-square&logo=django&logoColor=white)](https://www.djangoproject.com/)
[![Database](https://img.shields.io/badge/Database-SQLite%20%7C%20PostgreSQL-336791?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-8b5cf6?style=flat-square)](LICENSE)

[Features](#-features) • [Screenshots](#-screenshots) • [Quick Start](#-quick-start) • [Environment Config](#-environment-configuration) • [Testing](#-running-tests) • [Deployment](#-deployment) • [License](#-license)

</div>

---

## 📖 About

**renote** is a fast, personal media-tracking web application built with Django. Inspired by the clean dark aesthetic and UX flow of [dango](https://github.com/serifpersia/dango), it brings anime, manga, movies, and novels together under one roof — letting you discover titles across multiple public metadata APIs, organize custom collections, log watch/read progress, rate favorites, and revisit your collection with zero clutter.

---

## 📸 Screenshots

<div align="center">

![renote Dashboard — Top Fav Highlights Carousel & Collection Switcher](docs/screenshots/dashboard.jpg)

*Dashboard showcasing the Top Fav Highlights hero carousel, halftone-textured ambient backdrop, tilted 3D cover card, media-type switcher, and "Pick Up Where You Left Off" shelf.*

</div>

---

## ✨ Features

### 🎬 Cinematic Dashboard & Highlights Carousel
- **Top Fav Highlights:** Dynamic hero carousel spotlighting your highest-rated and favorite entries with halftone backdrop overlays, tilted cover cards, personal ratings, rewatch badges, and `Pause` / `Prev` / `Next` controls.
- **Media-Type Switcher:** Instant switching across **Anime**, **Manga**, **Novels**, **TV & Movies**, and **All**.
- **Pick Up Where You Left Off:** Quick-access collection shelf showing titles currently in progress.

### 🔍 Multi-Provider Catalog Discovery
- **Unified Add a Title Search:** Search or browse by genre across all four media types with resilient automatic fallbacks:
  - **Anime & Manga:** [AniList GraphQL API](https://anilist.co/) primary search → [Kitsu](https://kitsu.io/) → [Jikan (MyAnimeList)](https://jikan.moe/) → local database catalog.
  - **Movies:** [TMDB](https://www.themoviedb.org/) Discover (`/discover/movie`) & Search (`/search/movie`) when `TMDB_API_KEY` is configured, or seamless keyless fallback via IMDb public suggestions + AniList `MOVIE` catalog.
  - **Novels:** [Open Library](https://openlibrary.org/) Subjects & Search endpoints.
- **Progressive Pagination & Windowed Grid:** Loads results one bounded page at a time (driven by `hasNextPage` metadata, **Load more** controls, and scroll sentinel intersection), deduplicates titles across pages, caches pages safely, and uses row-based grid virtualization for large result sets.
- **Live Detail Previews:** Inspect synopsis, cover art, genres, rating, and release year before saving to your library.

### 📚 Personal Watchlist & Dango Filter Drawer
- **Status Pills & Sorting:** Filter by `All`, `Watching`, `Completed`, `On-Hold`, `Dropped`, or `Planned`, and sort by `Recently Added`, `Rating (High–Low / Low–High)`, or `Name (A–Z / Z–A)`.
- **Collapsible Advanced Filters Drawer:** Narrow down titles by **Type**, **Season**, **Release Year**, and clickable **Genre** pills with server-side pagination.
- **Progress, Ratings & Undo:** Update status, star ratings (`1–5`), atomic rewatch counters, favorites, and personal notes with optimistic UI updates, rollback on error, and Undo toast actions.

### 📁 Custom Folders & Organization
- **Custom Collections:** Create, rename, and delete custom folders alongside an automatic **Favorites** view.
- **Batch Management:** Add multiple library titles to a folder at once or toggle **Edit Mode** to select and remove items in bulk.

### 🎲 Pick for Me & Global Command Palette
- **Pick for Me Randomizer:** Let renote pick a random title from your collection filtered by media type, status, or genre when you can't decide what to watch or read next.
- **Global `Ctrl+K` Command Palette:** Jump directly to Dashboard, Library, Folders, Add a Title, Pick for Me, Profile, or Settings from anywhere in the app.

### 🛡️ Security, Performance & SEO Hardening
- **Abuse & Rate Protection:** Cache-backed per-IP and per-user rate limiting on login, registration, password reset, search, and destructive endpoints.
- **Input & Media Safety:** Unicode homoglyph/control-char normalization on usernames, SSRF-safe HTTP(S) image URL sanitization, masked operational logs, and IDOR checks on user folders and logs.
- **Operations & Discoverability:** `/healthz/` uptime endpoint, `robots.txt`, dynamic `sitemap.xml`, Open Graph / `noindex` controls on private views, and WhiteNoise compressed manifest static assets.

---

## 🧰 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Python 3.12+, Django 5.2.17, Gunicorn 26.2, WhiteNoise 6.12 |
| **Database** | SQLite (default local dev) / PostgreSQL via `psycopg2-binary` & `dj-database-url` |
| **Email** | Django Anymail 15.2 (Brevo / Resend HTTP APIs for cloud hosts) & standard SMTP |
| **Catalog APIs** | AniList GraphQL, Kitsu API, Jikan v4, TMDB v3 (optional), IMDb suggestions, Open Library |
| **Frontend** | Server-rendered Django Templates, Vanilla JS (ES6+, command palette, grid virtualization), Custom CSS |

---

## 📋 Prerequisites

- **Python 3.12+** (tested on Python 3.12 – 3.14)
- **pip** & **venv**
- *(Optional)* PostgreSQL database for production deployment
- *(Optional)* Free [TMDB v3 API Key](https://www.themoviedb.org/settings/api) for dedicated live-action movie search (works out of the box without one)

---

## 🚀 Quick Start

### 1. Clone the repository
```bash
git clone https://github.com/venzblanz/ReNote.git
cd ReNote
```

### 2. Create and activate a virtual environment

**Windows (PowerShell):**
```powershell
python -m venv vvv
.\vvv\Scripts\Activate.ps1
```

**macOS / Linux:**
```bash
python3 -m venv vvv
source vvv/bin/activate
```

### 3. Install dependencies
```bash
pip install -r requirements.txt
```

### 4. Configure environment variables
Copy `.env.example` to `.env` and fill in your local values (SQLite and console email backend work automatically in `DEBUG=True`):

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**macOS / Linux:**
```bash
cp .env.example .env
```

### 5. Run database migrations & collect static files
```bash
python manage.py migrate
python manage.py collectstatic --no-input
```

### 6. Start the development server
```bash
python manage.py runserver
```

Visit `http://127.0.0.1:8000` in your browser, create an account, and start building your collection.

---

## ⚙️ Environment Configuration

All settings are loaded from `.env` (or platform environment variables). See [`.env.example`](.env.example) for full comments.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `SECRET_KEY` | *(required in prod)* | Django cryptographic secret key |
| `DEBUG` | `True` | Set to `False` in production |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated exact hostnames |
| `CSRF_TRUSTED_ORIGINS` | `http://localhost:8000,...` | Exact `https://` origins allowed for CSRF in production |
| `TRUSTED_PROXY_COUNT` | `0` | Number of reverse proxies in front of Django (`1` on Render) |
| `DATABASE_URL` | `sqlite:///db.sqlite3` | PostgreSQL connection URL or local SQLite fallback |
| `TMDB_API_KEY` | *(optional)* | TMDB v3 API key for live-action movie discovery & search |
| `RESEND_API_KEY` / `BREVO_API_KEY` / `SENDGRID_API_KEY` | *(optional)* | HTTP API email backend keys (recommended over SMTP on free cloud tiers) |
| `DEFAULT_FROM_EMAIL` | `ReNote <noreply@renote.app>` | Sender address for password reset emails |

---

## 📂 Project Structure

```text
ReNote/
├── apps/
│   ├── accounts/            # Custom User model & account management
│   ├── home/                # Dashboard carousel, highlights, healthz, robots.txt, sitemap.xml
│   ├── library/             # Multi-provider catalog search APIs, library filtering, folder views, tests
│   ├── login/               # Authentication, rate-limited login & password reset flows
│   ├── media_catalog/       # Canonical Media metadata model & catalog indexes
│   ├── register/            # User registration, privacy & terms pages
│   ├── user_library_log/    # UserLibraryLog, LibraryFolder, FolderItem models & indexes
│   ├── user_profile/        # Avatar cache & profile views
│   └── user_settings/       # Account preferences, password/email updates & DB sync utilities
├── docs/
│   └── screenshots/         # README screenshots
├── renote/                  # Django project settings, URLs, cache & security utilities
├── static/                  # Source CSS, JS modules, mascot & UI images
├── templates/               # Modular Django HTML templates
├── build.sh                 # Production build script (pip + collectstatic + migrate)
├── Procfile                 # Gunicorn production entrypoint
├── requirements.txt         # Pinned Python dependencies
├── LICENSE                  # MIT License
└── manage.py
```

---

## 🧪 Running Tests

`STORAGES["staticfiles"]` uses WhiteNoise's `CompressedManifestStaticFilesStorage`, so collect static assets before running the Django test suite:

```bash
python manage.py collectstatic --no-input
python manage.py check
python manage.py test --verbosity=2
```

---

## ☁️ Deployment

ReNote includes [`build.sh`](build.sh) and [`Procfile`](Procfile) ready for PaaS deployments (such as **Render**):

- **Build Command:** `./build.sh` *(installs requirements, runs `collectstatic --no-input`, and applies migrations)*
- **Start Command:** `gunicorn renote.wsgi:application` *(or use the [`Procfile`](Procfile) defaults)*
- **Health Check Path:** `/healthz/`
- **Production Checklist:**
  1. Set `DEBUG=False` and provide a strong random `SECRET_KEY`.
  2. Set `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` to your exact deployment domain(s).
  3. Set `TRUSTED_PROXY_COUNT=1` behind Render's proxy so rate limits see real client IPs.
  4. Configure an HTTPS email API key (`BREVO_API_KEY` or `RESEND_API_KEY`) if deploying on platforms that block outbound SMTP ports (`25`/`465`/`587`).

---

## 🙏 Acknowledgments

- Dashboard aesthetics, hero highlights carousel, and collapsible library filter layout inspired by **[dango](https://github.com/serifpersia/dango)** by [@serifpersia](https://github.com/serifpersia).
- Metadata & discovery powered by [AniList](https://anilist.co/), [Kitsu](https://kitsu.io/), [Jikan](https://jikan.moe/), [TMDB](https://www.themoviedb.org/), and [Open Library](https://openlibrary.org/).

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for full details.
