<div align="center">
  <img src="static/images/renote_lotus_mascot_peeking.png" alt="ReNote mascot" width="144" />

  <h1>ReNote</h1>
  <p><strong>Your personal library for anime, manga, movies, and novels.</strong></p>
  <p>Discover titles, organize your collection, and keep track of what you watch and read.</p>
</div>

---

## Contents

- [Overview](#overview)
- [Dashboard](#dashboard)
- [Features](#features)
- [Technology](#technology)
- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Project layout](#project-layout)
- [Tests and checks](#tests-and-checks)
- [Deployment](#deployment)
- [Acknowledgments](#acknowledgments)
- [License](#license)

## Overview

ReNote is a Django web application for keeping a personal catalog of entertainment. It brings anime, manga, films, television, and novels into one library, with tools to find titles, organize them, and record your progress and ratings.

The interface draws inspiration from [Dango](https://github.com/serifpersia/dango), while ReNote provides its own multi-provider catalog search and library features.

## Dashboard

The dashboard highlights a selected title, shows its details and personal rating, and provides shortcuts to your library and other sections.

![ReNote dashboard showing the highlights carousel, media selector, and library navigation](docs/screenshots/dashboard.png)

## Features

### Discover titles

Search or browse titles by media type and genre. Catalog sources include:

- **Anime and manga:** AniList, Kitsu, and Jikan, with a local catalog fallback.
- **Movies:** TMDB when `TMDB_API_KEY` is configured; otherwise, public IMDb suggestions and AniList movie results are available as fallbacks.
- **Novels:** Open Library search and subject endpoints.

Search results include title details such as synopsis, cover art, genres, rating, and release year where provided by the catalog source. Long result lists load progressively and use a windowed grid to keep rendering efficient.

### Track your library

- Track titles as **Watching**, **Completed**, **On Hold**, **Dropped**, or **Planned**.
- Record progress, personal ratings, favorites, notes, and rewatches.
- Filter and sort your library by status, media type, season, release year, genre, rating, or title.
- Continue from titles currently in progress.

### Organize and explore

- Create and manage custom folders and collections.
- Add multiple titles to a folder or remove titles in bulk.
- Use **Pick for Me** to choose a random title from your library using selected filters.
- Open the command palette with `Ctrl+K` to navigate to common areas of the app.

### Account and application safeguards

The project includes account protections and operational features such as rate limiting, input normalization, safe handling of external image URLs, health checks, and controls for indexing private pages. Refer to the application configuration for deployment-specific behavior.

## Technology

| Area | Tools |
| --- | --- |
| Backend | Python 3.12+, Django 5.2 |
| Database | SQLite for local development; PostgreSQL supported |
| Frontend | Django templates, JavaScript, and custom CSS |
| Static files | WhiteNoise |
| Production server | Gunicorn |
| Catalog sources | AniList, Kitsu, Jikan, TMDB, IMDb suggestions, Open Library |
| Email | Django email backend, Anymail integrations, or SMTP |

## Requirements

- Python 3.12 or newer
- `pip` and Python `venv`
- A TMDB API key is optional. Without one, the app uses its available fallback sources for movie discovery.
- PostgreSQL is optional for local development and can be used for deployment.

## Getting started

### 1. Clone the repository

```bash
git clone https://github.com/venzblanz/ReNote.git
cd ReNote
```

### 2. Create and activate a virtual environment

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**macOS or Linux**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

### 3. Install dependencies

```bash
python -m pip install -r requirements.txt
```

### 4. Configure environment variables

Copy the example configuration:

**Windows PowerShell**

```powershell
Copy-Item .env.example .env
```

**macOS or Linux**

```bash
cp .env.example .env
```

SQLite and the development email backend can be used locally. Set any optional API keys or service credentials in `.env` as needed. Do not commit `.env` or other secrets.

### 5. Apply migrations and start the server

```bash
python manage.py migrate
python manage.py runserver
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) to use the application.

To build static assets for a production-style run:

```bash
python manage.py collectstatic --no-input
```

## Configuration

Settings can be supplied through environment variables or a local `.env` file. See [`.env.example`](.env.example) for the full list and defaults.

| Variable | Purpose |
| --- | --- |
| `SECRET_KEY` | Django signing and cryptographic key; set a strong, private value in production. |
| `DEBUG` | Enables development diagnostics. Set to `False` in production. |
| `ALLOWED_HOSTS` | Comma-separated hostnames served by Django. |
| `CSRF_TRUSTED_ORIGINS` | Trusted origins for CSRF-protected requests. Use the exact production origins. |
| `TRUSTED_PROXY_COUNT` | Number of trusted reverse proxies in front of the app. Configure for the hosting environment. |
| `DATABASE_URL` | Optional database connection URL; SQLite is used for local development by default. |
| `TMDB_API_KEY` | Optional key for TMDB movie discovery and search. |
| `RESEND_API_KEY`, `BREVO_API_KEY`, `SENDGRID_API_KEY` | Optional email provider credentials. |
| `DEFAULT_FROM_EMAIL` | Sender address for outgoing email. |

Never commit real API keys, passwords, or production secrets.

## Project layout

```text
ReNote/
├── apps/
│   ├── accounts/          # User model and account management
│   ├── home/              # Dashboard and public site endpoints
│   ├── library/           # Catalog search, library filters, and folders
│   ├── login/              # Login and password reset flows
│   ├── media_catalog/     # Canonical media metadata
│   ├── register/          # Registration and policy pages
│   ├── user_library_log/  # User library and folder models
│   ├── user_profile/      # Profile and avatar features
│   └── user_settings/     # Account preferences and settings
├── docs/
│   └── screenshots/       # README screenshots
├── renote/                # Django project configuration and URLs
├── static/                # CSS, JavaScript, and images
├── templates/             # Django templates
├── build.sh               # Production build steps
├── Procfile               # Production process declaration
├── requirements.txt       # Python dependencies
├── LICENSE                # MIT License
└── manage.py
```

## Tests and checks

Run Django's system check and test suite with:

```bash
python manage.py check
python manage.py test --verbosity=2
```

If static files use manifest storage, collect them before running checks that require the built static assets:

```bash
python manage.py collectstatic --no-input
```

## Deployment

The repository includes a `build.sh` script and `Procfile` for deployment to a compatible Python hosting service. Review both files and your provider's instructions before deployment.

Typical production configuration includes:

- `DEBUG=False` and a strong, unique `SECRET_KEY`.
- Exact values for `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS`.
- A production database configured through `DATABASE_URL`, if using PostgreSQL.
- An email provider configured for account and password-reset messages.
- The correct `TRUSTED_PROXY_COUNT` for the hosting provider's network setup.
- A health-check path of `/healthz/`, if supported by the host.

Do not reuse development credentials or commit production secrets to the repository.

## Acknowledgments

ReNote's dashboard presentation and filter drawer were inspired by [Dango](https://github.com/serifpersia/dango). Catalog discovery is powered by public metadata sources including [AniList](https://anilist.co/), [Kitsu](https://kitsu.io/), [Jikan](https://jikan.moe/), [TMDB](https://www.themoviedb.org/), and [Open Library](https://openlibrary.org/).

## License

ReNote is distributed under the MIT License. See [`LICENSE`](LICENSE) for the full license text.
