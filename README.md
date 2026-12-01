<div align="center">

<img src="static/images/renote_lotus_mascot_peeking.png" alt="ReNote mascot" width="160" />

# ReNote

_A personal media library for discovering and tracking anime, manga, movies, and novels._

[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge)](https://www.python.org/)
[![Django](https://img.shields.io/badge/Django-5.2-092E20?style=for-the-badge)](https://www.djangoproject.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-897cff?style=for-the-badge)](LICENSE)

</div>

---

**ReNote** is a Django web application for building a personal catalog of entertainment. Search across public metadata sources, save titles to your library, organize them into folders, and keep track of your viewing and reading progress.

## Highlights

- **Multi-media library:** Keep anime, manga, novels, movies, and television in one personal collection.
- **Catalog discovery:** Search by title or browse by genre across multiple metadata providers.
- **Progress tracking:** Track statuses, progress, ratings, favorites, notes, and rewatches.
- **Dashboard highlights:** Feature favorite titles in a carousel with cover art, ratings, and title details.
- **Library filters:** Sort and filter by media type, status, season, release year, genre, rating, and title.
- **Custom folders:** Create collections, organize library titles, and manage items in batches.
- **Pick for Me:** Find a random title from your collection using selected filters.
- **Command palette:** Use `Ctrl+K` to navigate to common areas of the app.
- **Progressive search results:** Load results in bounded pages and use a windowed grid for large result sets.

---

## Dashboard

The dashboard features a highlighted title, personal rating and progress details, media type navigation, and a shortcut to continue titles in progress.

![ReNote dashboard showing the highlights carousel, media selector, and library navigation](docs/screenshots/dashboard.png)

---

## Catalog Providers

ReNote searches public metadata sources based on the selected media type:

| Media type | Providers |
| :--- | :--- |
| **Anime and manga** | AniList, Kitsu, and Jikan, with a local catalog fallback |
| **Movies** | TMDB when `TMDB_API_KEY` is configured; otherwise, IMDb public suggestions and AniList movie results are available as fallbacks |
| **Novels** | Open Library search and subject endpoints |

Catalog results can include a synopsis, cover art, genres, rating, and release year, depending on the provider.

---

## Installation

### Prerequisites

| Requirement | Supported version | Notes |
| :--- | :--- | :--- |
| **Python** | `3.12+` | Required runtime |
| **pip** | Current version | Used to install dependencies |
| **PostgreSQL** | Optional | SQLite is used by default for local development |
| **TMDB API key** | Optional | Enables dedicated TMDB movie search |

---

### Manual Setup

Clone the repository and enter the project directory:

```bash
git clone https://github.com/venzblanz/ReNote.git
cd ReNote
```

Create and activate a virtual environment.

**Windows PowerShell:**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**macOS or Linux:**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install dependencies:

```bash
python -m pip install -r requirements.txt
```

Copy the example environment file:

**Windows PowerShell:**

```powershell
Copy-Item .env.example .env
```

**macOS or Linux:**

```bash
cp .env.example .env
```

Apply database migrations and start the development server:

```bash
python manage.py migrate
python manage.py runserver
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

---

## Environment Configuration

Settings can be provided through environment variables or a local `.env` file. See [`.env.example`](.env.example) for the complete list.

| Variable | Description |
| :--- | :--- |
| `SECRET_KEY` | Django signing key. Set a strong, private value in production. |
| `DEBUG` | Enables development diagnostics. Set to `False` in production. |
| `ALLOWED_HOSTS` | Comma-separated list of hostnames served by Django. |
| `CSRF_TRUSTED_ORIGINS` | Exact origins trusted for CSRF-protected requests. |
| `TRUSTED_PROXY_COUNT` | Number of trusted reverse proxies in front of the application. |
| `DATABASE_URL` | Optional database connection URL. SQLite is used by default for local development. |
| `TMDB_API_KEY` | Optional key for TMDB movie discovery and search. |
| `RESEND_API_KEY` | Optional credential for the Resend email service. |
| `BREVO_API_KEY` | Optional credential for the Brevo email service. |
| `SENDGRID_API_KEY` | Optional credential for the SendGrid email service. |
| `DEFAULT_FROM_EMAIL` | Sender address for outgoing email. |

Do not commit `.env` files, API keys, passwords, or production credentials.

---

## Project Structure

```text
ReNote/
├── apps/
│   ├── accounts/          # User model and account management
│   ├── home/              # Dashboard and public site endpoints
│   ├── library/           # Catalog search, library filters, and folders
│   ├── login/             # Login and password reset flows
│   ├── media_catalog/     # Canonical media metadata
│   ├── register/          # Registration and policy pages
│   ├── user_library_log/  # User library and folder models
│   ├── user_profile/      # Profile and avatar features
│   └── user_settings/     # Account preferences and settings
├── docs/
│   └── screenshots/       # README screenshots
├── renote/                # Django project settings and URL configuration
├── static/                # CSS, JavaScript, and image assets
├── templates/             # Django templates
├── build.sh               # Production build steps
├── Procfile               # Production process declaration
├── requirements.txt       # Python dependencies
├── LICENSE                # MIT License
└── manage.py
```

---

## Tests

Run Django’s system check and test suite with:

```bash
python manage.py check
python manage.py test --verbosity=2
```

If the configured static file storage requires a manifest, collect static files before running checks that depend on those assets:

```bash
python manage.py collectstatic --no-input
```

---

## Deployment

The repository includes a `build.sh` script and `Procfile` for deployment to compatible Python hosting services. Review these files alongside your provider’s deployment instructions.

Typical production configuration includes:

1. Set `DEBUG=False` and provide a strong, unique `SECRET_KEY`.
2. Configure `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` with the exact production domains.
3. Configure `DATABASE_URL` if using PostgreSQL.
4. Set up an email provider for account and password reset messages.
5. Set `TRUSTED_PROXY_COUNT` to match the hosting provider’s network setup.
6. Configure the host’s health check to use `/healthz/`, if supported.

Do not use development credentials in production or commit production secrets to the repository.

---

## Acknowledgments

ReNote’s dashboard presentation and filter drawer were inspired by [Dango](https://github.com/serifpersia/dango) by [serifpersia](https://github.com/serifpersia).

Catalog discovery uses public metadata sources including [AniList](https://anilist.co/), [Kitsu](https://kitsu.io/), [Jikan](https://jikan.moe/), [TMDB](https://www.themoviedb.org/), and [Open Library](https://openlibrary.org/).

---

## License

ReNote is distributed under the terms of the [MIT License](LICENSE).
