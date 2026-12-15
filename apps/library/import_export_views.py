from datetime import timedelta
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST
from apps.library.importer import (
    build_library_export,
    fetch_anilist_collection,
    parse_csv_bytes,
    parse_mal_xml_bytes,
    parse_markdown_text,
    parse_notes_lines,
    recover_stale_import_jobs,
    start_import_job,
    undo_import_job,
)
from apps.library.oauth_sync import is_anilist_oauth_configured, is_mal_oauth_configured
from apps.library.recommendations import get_suggested_titles
from apps.library.secret_mode import is_secret_mode_active
from apps.user_library_log.models import FolderItem, ImportJob, LibraryFolder, UserLibraryLog
from renote.security import clamp_int, is_rate_limited, sanitize_image_url

MAX_IMPORT_UPLOAD_BYTES = 2 * 1024 * 1024

SOURCE_LABELS = {
    'folder_import': 'Folder Import',
    'notes': 'Pasted Notes',
    'txt': 'Text File (.txt)',
    'md': 'Markdown (.md)',
    'markdown': 'Markdown (.md)',
    'csv': 'CSV File',
    'letterboxd': 'Letterboxd',
    'letterboxd_csv': 'Letterboxd',
    'tvtime': 'TV Time',
    'trakt': 'Trakt',
    'simkl': 'Simkl',
    'netflix': 'Netflix',
    'imdb': 'IMDb',
    'tmdb_csv': 'Letterboxd / TMDB / IMDb',
    'goodreads': 'Goodreads',
    'goodreads_csv': 'Goodreads',
    'storygraph': 'StoryGraph',
    'hardcover': 'Hardcover',
    'spotify_csv': 'Spotify / YouTube Music',
    'mal_xml': 'MyAnimeList',
    'mal_oauth': 'MyAnimeList (OAuth)',
    'anilist': 'AniList',
    'anilist_oauth': 'AniList (OAuth)',
}


def _source_label(source: str) -> str:
    return SOURCE_LABELS.get((source or '').lower(), (source or 'Import').upper())


def _infer_legacy_job_logs(job: ImportJob):
    """
    Backfill added titles for legacy ImportJobs created before per-item snapshots existed.
    Matches UserLibraryLog rows created during this job's execution window.
    """
    if job.added_items <= 0 or job.status == ImportJob.STATUS_UNDONE:
        return []
    win_start = job.created_at - timedelta(seconds=10)
    win_end = (job.updated_at or job.created_at) + timedelta(seconds=20)
    qs = UserLibraryLog.objects.filter(
        user=job.user,
        is_secret=job.is_secret,
        is_deleted=False,
        date_added__gte=win_start,
        date_added__lte=win_end,
    ).select_related('media').order_by('date_added', 'id')
    if job.media_type:
        mtype = job.media_type.lower()
        if mtype == 'novel':
            qs = qs.filter(media__media_type__in=('novel', 'light novel'))
        else:
            qs = qs.filter(media__media_type__iexact=mtype)
    return list(qs[: max(job.added_items, 1)])


def _job_can_cancel(job: ImportJob) -> bool:
    return job.status in (ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING)


def _job_has_folder_items(job: ImportJob) -> bool:
    return any(
        isinstance(e, dict) and str(e.get('folder_item_id', '')).isdigit()
        for e in (job.added_items_snapshot or [])
    )


def _job_can_undo(job: ImportJob) -> bool:
    if job.status in (
        ImportJob.STATUS_QUEUED,
        ImportJob.STATUS_RUNNING,
        ImportJob.STATUS_UNDONE,
    ):
        return False
    return bool(job.added_log_ids) or _job_has_folder_items(job) or job.added_items > 0


def _extract_job_folder_info(job: ImportJob, folder_name_map: dict[int, str] | None = None) -> tuple[int | None, str]:
    """Return (folder_id, folder_name) for Folder Import jobs from snapshots or initial label."""
    folder_id = None
    folder_name = ''
    for bucket in (job.added_items_snapshot or [], job.skipped_items_snapshot or []):
        for entry in bucket:
            if not isinstance(entry, dict):
                continue
            if not folder_id and str(entry.get('folder_id', '')).isdigit():
                folder_id = int(entry['folder_id'])
            if not folder_name and entry.get('folder_name'):
                folder_name = str(entry['folder_name']).strip()
            if not folder_name and isinstance(entry.get('status'), str):
                st = entry['status']
                if st.startswith('Added to library & '):
                    folder_name = st[len('Added to library & '):].strip()
                elif st.startswith('Already in ') and not st.startswith('Already in folder:'):
                    folder_name = st[len('Already in '):].strip()
            if folder_id and folder_name:
                break
        if folder_id and folder_name:
            break

    if folder_id:
        if folder_name_map is not None and folder_id in folder_name_map:
            folder_name = folder_name_map[folder_id]
        elif not folder_name:
            found = LibraryFolder.objects.filter(id=folder_id, user=job.user).values_list('name', flat=True).first()
            if found:
                folder_name = found

    if not folder_name and (job.current_label or '').startswith('Importing into '):
        folder_name = (job.current_label or '')[len('Importing into '):].rstrip('…. ').strip()

    return folder_id, folder_name


def _build_folder_name_map(user, jobs: list[ImportJob]) -> dict[int, str]:
    ids = set()
    for job in jobs:
        for bucket in (job.added_items_snapshot or [], job.skipped_items_snapshot or []):
            for entry in bucket:
                if isinstance(entry, dict) and str(entry.get('folder_id', '')).isdigit():
                    ids.add(int(entry['folder_id']))
                    break
    if not ids:
        return {}
    return dict(
        LibraryFolder.objects.filter(user=user, id__in=ids, is_deleted=False).values_list('id', 'name')
    )


def _serialize_job(job: ImportJob, include_entries: bool = False, folder_name_map: dict[int, str] | None = None) -> dict:
    folder_id, folder_name = _extract_job_folder_info(job, folder_name_map=folder_name_map)
    folder_url = reverse('library:folder_detail', args=[folder_id]) if folder_id else ''
    payload = {
        'id': job.id,
        'source': job.source,
        'source_label': _source_label(job.source),
        'folder_id': folder_id,
        'folder_name': folder_name,
        'folder_url': folder_url,
        'media_type': job.media_type,
        'status': job.status,
        'total_items': job.total_items,
        'processed_items': job.processed_items,
        'added_items': job.added_items,
        'skipped_items': job.skipped_items,
        'failed_items': job.failed_items,
        'current_label': job.current_label,
        'skipped_titles': [
            s.get('title')
            for s in (job.skipped_items_snapshot or [])
            if isinstance(s, dict) and s.get('title')
        ],
        'unresolved_titles': job.unresolved_titles or [],
        'error_message': job.error_message,
        'is_secret': job.is_secret,
        'can_cancel': _job_can_cancel(job),
        'can_undo': _job_can_undo(job),
        'created_label': timezone.localtime(job.created_at).strftime('%b %d, %Y · %H:%M') if job.created_at else '',
        'detail_url': reverse('library:import_history_detail', args=[job.id]),
        'cancel_url': reverse('library:import_job_cancel', args=[job.id]),
        'undo_url': reverse('library:import_job_undo', args=[job.id]),
    }
    if include_entries:
        tracked_ids = list(job.added_log_ids or [])
        existing_log_ids = set(
            UserLibraryLog.objects.filter(
                user=job.user,
                id__in=tracked_ids,
                is_deleted=False,
            ).values_list('id', flat=True)
        ) if tracked_ids else set()
        added_entries = []
        for entry in list(job.added_items_snapshot or []):
            if not isinstance(entry, dict):
                continue
            row = dict(entry)
            row['still_in_library'] = row.get('log_id') in existing_log_ids
            row['outcome'] = 'added'
            if row.get('media_id'):
                row['media_url'] = f"{reverse('library:detail', args=[row['media_id']])}?back={reverse('library:import_history_detail', args=[job.id])}"
            added_entries.append(row)

        skipped_entries = []
        for entry in list(job.skipped_items_snapshot or []):
            if not isinstance(entry, dict):
                continue
            row = dict(entry)
            row['outcome'] = 'skipped'
            if row.get('media_id'):
                row['media_url'] = f"{reverse('library:detail', args=[row['media_id']])}?back={reverse('library:import_history_detail', args=[job.id])}"
            skipped_entries.append(row)

        unresolved_entries = [
            {
                'title': t,
                'media_type': job.media_type,
                'outcome': 'unresolved',
                'media_id': None,
                'image': '',
                'status': 'Not matched',
            }
            for t in (job.unresolved_titles or [])
        ]

        skipped_tab_count = max(len(skipped_entries), job.skipped_items)
        legacy_skipped_missing = max(0, job.skipped_items - len(skipped_entries))
        payload.update({
            'added_entries': added_entries,
            'skipped_entries': skipped_entries,
            'unresolved_entries': unresolved_entries,
            'still_present_count': len(existing_log_ids),
            'skipped_tab_count': skipped_tab_count,
            'legacy_skipped_missing': legacy_skipped_missing,
            'all_tab_count': len(added_entries) + len(skipped_entries) + len(unresolved_entries) + legacy_skipped_missing,
            'can_undo': (bool(tracked_ids) or _job_has_folder_items(job)) and job.status not in (
                ImportJob.STATUS_QUEUED,
                ImportJob.STATUS_RUNNING,
                ImportJob.STATUS_UNDONE,
            ),
        })
    return payload


@login_required
@require_GET
def import_export_view(request):
    secret_active = is_secret_mode_active(request)
    active_count = UserLibraryLog.objects.filter(
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    ).count()
    recent_jobs = list(
        ImportJob.objects.filter(user=request.user, is_secret=secret_active).order_by('-created_at')[:5]
    )
    folder_map = _build_folder_name_map(request.user, recent_jobs)
    for j in recent_jobs:
        j.source_label = _source_label(j.source)
        fid, fname = _extract_job_folder_info(j, folder_name_map=folder_map)
        j.folder_name = fname
        j.folder_url = reverse('library:folder_detail', args=[fid]) if fid else ''
        j.can_undo = _job_can_undo(j)
        j.can_cancel = _job_can_cancel(j)
    return render(request, 'library/import_export.html', {
        'active_count': active_count,
        'recent_jobs': recent_jobs,
        'mal_oauth_configured': is_mal_oauth_configured(),
        'anilist_oauth_configured': is_anilist_oauth_configured(),
        'initial_service': (request.GET.get('service') or '').strip().lower(),
    })


@login_required
@require_GET
def import_history_view(request):
    secret_active = is_secret_mode_active(request)
    recover_stale_import_jobs(request.user)
    jobs = list(
        ImportJob.objects.filter(user=request.user, is_secret=secret_active).order_by('-created_at')[:50]
    )
    folder_map = _build_folder_name_map(request.user, jobs)
    if request.GET.get('format') == 'json':
        return JsonResponse({
            'ok': True,
            'has_active': any(_job_can_cancel(j) for j in jobs),
            'jobs': [_serialize_job(j, folder_name_map=folder_map) for j in jobs],
        })
    for j in jobs:
        j.source_label = _source_label(j.source)
        fid, fname = _extract_job_folder_info(j, folder_name_map=folder_map)
        j.folder_name = fname
        j.folder_url = reverse('library:folder_detail', args=[fid]) if fid else ''
        j.can_undo = _job_can_undo(j)
        j.can_cancel = _job_can_cancel(j)
    return render(request, 'library/import_history.html', {
        'jobs': jobs,
        'has_active_jobs': any(j.can_cancel for j in jobs),
    })


@login_required
@require_GET
def import_history_detail_view(request, job_id):
    secret_active = is_secret_mode_active(request)
    job = ImportJob.objects.filter(
        id=job_id,
        user=request.user,
        is_secret=secret_active,
    ).first()
    if not job:
        if ImportJob.objects.filter(id=job_id, user=request.user, is_secret=not secret_active).exists():
            messages.info(
                request,
                'Switched modes — redirected to your current import history.'
                if secret_active
                else 'Unlock Incognito Mode to inspect that hidden import job.',
            )
            return redirect('library:import_history')
        job = get_object_or_404(
            ImportJob,
            id=job_id,
            user=request.user,
            is_secret=secret_active,
        )
    job.source_label = _source_label(job.source)
    fid, fname = _extract_job_folder_info(job)
    job.folder_name = fname
    job.folder_url = reverse('library:folder_detail', args=[fid]) if fid else ''
    snapshot = list(job.added_items_snapshot or [])
    tracked_ids = list(job.added_log_ids or [])
    legacy_inferred = False

    if not snapshot and job.added_items > 0 and job.status != ImportJob.STATUS_UNDONE:
        legacy_logs = _infer_legacy_job_logs(job)
        if legacy_logs:
            legacy_inferred = True
            tracked_ids = [lg.id for lg in legacy_logs]
            snapshot = [
                {
                    'log_id': lg.id,
                    'media_id': lg.media_id,
                    'title': lg.media.media_title,
                    'media_type': lg.media.media_type,
                    'status': lg.status,
                    'image': sanitize_image_url(lg.media.media_image),
                }
                for lg in legacy_logs
            ]
            # Persist backfilled metadata so future views & undo are instant and exact
            job.added_log_ids = tracked_ids
            job.added_items_snapshot = snapshot
            job.save(update_fields=['added_log_ids', 'added_items_snapshot', 'updated_at'])

    existing_log_ids = set(
        UserLibraryLog.objects.filter(
            user=request.user,
            id__in=tracked_ids,
            is_deleted=False,
        ).values_list('id', flat=True)
    )
    for entry in snapshot:
        entry['still_in_library'] = entry.get('log_id') in existing_log_ids
        entry['outcome'] = 'added'

    skipped_entries = []
    for entry in list(job.skipped_items_snapshot or []):
        row = dict(entry)
        row['outcome'] = 'skipped'
        skipped_entries.append(row)

    unresolved_entries = [
        {
            'title': t,
            'media_type': job.media_type,
            'outcome': 'unresolved',
            'media_id': None,
            'image': '',
            'status': 'Not matched',
        }
        for t in (job.unresolved_titles or [])
    ]

    processed_entries = snapshot + skipped_entries + unresolved_entries
    skipped_tab_count = max(len(skipped_entries), job.skipped_items)
    legacy_skipped_missing = max(0, job.skipped_items - len(skipped_entries))
    all_tab_count = len(processed_entries) + legacy_skipped_missing

    can_cancel = _job_can_cancel(job)
    has_folder_links = _job_has_folder_items(job)
    can_undo = (bool(tracked_ids) or has_folder_links) and job.status not in (
        ImportJob.STATUS_QUEUED,
        ImportJob.STATUS_RUNNING,
        ImportJob.STATUS_UNDONE,
    )
    return render(request, 'library/import_history_detail.html', {
        'job': job,
        'processed_entries': processed_entries,
        'added_entries': snapshot,
        'skipped_entries': skipped_entries,
        'unresolved_entries': unresolved_entries,
        'skipped_tab_count': skipped_tab_count,
        'legacy_skipped_missing': legacy_skipped_missing,
        'all_tab_count': all_tab_count,
        'can_cancel': can_cancel,
        'can_undo': can_undo,
        'still_present_count': len(existing_log_ids),
        'legacy_inferred': legacy_inferred,
    })


@login_required
@require_POST
def import_job_undo_view(request, job_id):
    secret_active = is_secret_mode_active(request)
    is_json = (
        request.headers.get('x-requested-with') == 'XMLHttpRequest'
        or 'application/json' in request.headers.get('Accept', '')
        or request.POST.get('format') == 'json'
    )
    job = ImportJob.objects.filter(
        id=job_id,
        user=request.user,
        is_secret=secret_active,
    ).first()
    if not job:
        if is_json:
            return JsonResponse({'ok': False, 'error': 'Import job not found.'}, status=404)
        messages.error(request, 'Import job not found.')
        return redirect('library:import_history')

    if job.status in (ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING):
        err = 'Wait for the import to finish or cancel it before undoing.'
        if is_json:
            return JsonResponse({'ok': False, 'error': err}, status=409)
        messages.error(request, err)
        return redirect('library:import_history_detail', job_id=job.id)

    if not job.added_log_ids and job.added_items > 0:
        legacy_logs = _infer_legacy_job_logs(job)
        if legacy_logs:
            job.added_log_ids = [lg.id for lg in legacy_logs]
            job.added_items_snapshot = [
                {
                    'log_id': lg.id,
                    'media_id': lg.media_id,
                    'title': lg.media.media_title,
                    'media_type': lg.media.media_type,
                    'status': lg.status,
                    'image': sanitize_image_url(lg.media.media_image),
                }
                for lg in legacy_logs
            ]
            job.save(update_fields=['added_log_ids', 'added_items_snapshot', 'updated_at'])

    removed = undo_import_job(job)
    msg = f'Import undone — removed {removed} added title{"s" if removed != 1 else ""} from your library.'
    if is_json:
        return JsonResponse({'ok': True, 'removed_count': removed, 'message': msg, 'job': _serialize_job(job)})
    messages.success(request, msg)
    return redirect('library:import_history_detail', job_id=job.id)


@login_required
@require_POST
def import_start_view(request):
    secret_active = is_secret_mode_active(request)
    recover_stale_import_jobs(request.user)
    active_job = (
        ImportJob.objects.filter(
            user=request.user,
            status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
        )
        .order_by('-created_at')
        .first()
    )
    if active_job:
        return JsonResponse(
            {
                'ok': False,
                'error': 'An import is already running in the background. Wait for it to finish or cancel it before starting another.',
                'job': _serialize_job(active_job),
            },
            status=409,
        )
    limited, retry_after = is_rate_limited(request, scope='library_import', limit=8, window_seconds=300)
    if limited:
        return JsonResponse({'ok': False, 'error': f'Import rate limit reached. Try again in {retry_after}s.'}, status=429)

    source = (request.POST.get('source') or 'notes').strip().lower()
    media_type = (request.POST.get('media_type') or 'anime').strip().lower()
    notes_text = (request.POST.get('notes_text') or '').strip()
    external_username = (request.POST.get('external_username') or '').strip()[:60]
    uploaded_file = request.FILES.get('import_file')

    if uploaded_file and uploaded_file.size > MAX_IMPORT_UPLOAD_BYTES:
        return JsonResponse({'ok': False, 'error': 'File exceeds the 2 MB upload limit.'}, status=400)

    try:
        if source == 'notes':
            if not notes_text:
                return JsonResponse({'ok': False, 'error': 'Paste at least one title from your notes.'}, status=400)
            items = parse_notes_lines(notes_text, default_media_type=media_type)
        elif source in ('md', 'markdown'):
            if uploaded_file:
                raw_text = uploaded_file.read().decode('utf-8-sig', errors='replace')
            else:
                raw_text = notes_text
            if not raw_text.strip():
                return JsonResponse({'ok': False, 'error': 'Upload a .md file or paste Markdown to import.'}, status=400)
            items = parse_markdown_text(raw_text, default_media_type=media_type)
        elif source == 'txt':
            if uploaded_file:
                raw_text = uploaded_file.read().decode('utf-8-sig', errors='replace')
                fname = (uploaded_file.name or '').lower()
            else:
                raw_text = notes_text
                fname = ''
            if not raw_text.strip():
                return JsonResponse({'ok': False, 'error': 'Provide a .txt file or text list to import.'}, status=400)
            if fname.endswith(('.md', '.markdown')):
                items = parse_markdown_text(raw_text, default_media_type=media_type)
            else:
                items = parse_notes_lines(raw_text, default_media_type=media_type)
        elif source in (
            'csv', 'tmdb_csv', 'letterboxd', 'letterboxd_csv', 'tvtime', 'trakt',
            'simkl', 'netflix', 'imdb', 'goodreads', 'goodreads_csv', 'storygraph',
            'hardcover', 'spotify_csv',
        ):
            if uploaded_file:
                raw_bytes = uploaded_file.read()
            elif notes_text:
                raw_bytes = notes_text.encode('utf-8')
            else:
                return JsonResponse({'ok': False, 'error': 'Upload an export file to import.'}, status=400)
            source_default_map = {
                'tmdb_csv': 'movie',
                'letterboxd': 'movie',
                'letterboxd_csv': 'movie',
                'tvtime': 'movie',
                'trakt': 'movie',
                'simkl': 'anime',
                'netflix': 'movie',
                'imdb': 'movie',
                'goodreads': 'novel',
                'goodreads_csv': 'novel',
                'storygraph': 'novel',
                'hardcover': 'novel',
                'spotify_csv': 'music',
            }
            default_type = source_default_map.get(source, media_type)
            items = parse_csv_bytes(raw_bytes, default_media_type=default_type)
            if items and not request.POST.get('media_type'):
                media_type = default_type
        elif source == 'mal_xml':
            if not uploaded_file:
                return JsonResponse({'ok': False, 'error': 'Upload a MyAnimeList .xml or .xml.gz export file.'}, status=400)
            items = parse_mal_xml_bytes(uploaded_file.read())
        elif source == 'anilist':
            if not external_username:
                return JsonResponse({'ok': False, 'error': 'Enter a public AniList username to sync.'}, status=400)
            items = fetch_anilist_collection(external_username, media_type=media_type)
        else:
            return JsonResponse({'ok': False, 'error': 'Unsupported import source.'}, status=400)
    except ValueError as exc:
        return JsonResponse({'ok': False, 'error': str(exc)}, status=400)
    except Exception:
        return JsonResponse({'ok': False, 'error': 'Could not read that import source right now.'}, status=400)

    if not items:
        return JsonResponse({'ok': False, 'error': 'No valid titles found to import.'}, status=400)

    job = start_import_job(
        user=request.user,
        source=source,
        media_type=media_type,
        items=items,
        is_secret=secret_active,
        run_sync=False,
    )
    return JsonResponse({'ok': True, 'job': _serialize_job(job)}, status=202)


@login_required
@require_POST
def folder_import_start_view(request, folder_id):
    """
    Import pasted text or a file (.txt, .md, .csv) directly into a specific folder:
    1. Checks the user's existing library FIRST (zero API calls).
    2. Optionally skips titles already placed in another custom folder.
    3. Fetches only missing titles via external API, adds them to the user's library,
       and attaches them to this folder.
    """
    secret_active = is_secret_mode_active(request)
    folder = LibraryFolder.objects.filter(
        id=folder_id,
        user=request.user,
        is_deleted=False,
        is_secret=secret_active,
    ).first()
    if not folder:
        return JsonResponse({'ok': False, 'error': 'Folder not found.'}, status=404)

    recover_stale_import_jobs(request.user)
    active_job = (
        ImportJob.objects.filter(
            user=request.user,
            status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
        )
        .order_by('-created_at')
        .first()
    )
    if active_job:
        return JsonResponse(
            {
                'ok': False,
                'error': 'An import is already running in the background. Wait for it to finish or cancel it first.',
                'job': _serialize_job(active_job),
            },
            status=409,
        )

    limited, retry_after = is_rate_limited(request, scope='library_import', limit=8, window_seconds=300)
    if limited:
        return JsonResponse({'ok': False, 'error': f'Import rate limit reached. Try again in {retry_after}s.'}, status=429)

    media_type = (request.POST.get('media_type') or 'anime').strip().lower()
    notes_text = (request.POST.get('notes_text') or '').strip()
    uploaded_file = request.FILES.get('import_file')
    skip_other_raw = (request.POST.get('skip_in_other_folders') or '1').strip().lower()
    skip_in_other_folders = skip_other_raw in ('1', 'true', 'on', 'yes')

    if uploaded_file and uploaded_file.size > MAX_IMPORT_UPLOAD_BYTES:
        return JsonResponse({'ok': False, 'error': 'File exceeds the 2 MB upload limit.'}, status=400)

    try:
        if uploaded_file:
            fname = (uploaded_file.name or '').lower()
            raw_bytes = uploaded_file.read()
            if fname.endswith('.csv') or fname.endswith('.json') or fname.endswith('.zip'):
                items = parse_csv_bytes(raw_bytes, default_media_type=media_type)
            elif fname.endswith(('.md', '.markdown')):
                items = parse_markdown_text(raw_bytes.decode('utf-8-sig', errors='replace'), default_media_type=media_type)
            else:
                raw_text = raw_bytes.decode('utf-8-sig', errors='replace')
                items = parse_notes_lines(raw_text, default_media_type=media_type)
        elif notes_text:
            looks_markdown = (
                '| ---' in notes_text
                or '|---' in notes_text
                or '\n## ' in notes_text
                or notes_text.startswith('## ')
                or '- [x]' in notes_text.lower()
                or '- [ ]' in notes_text
            )
            items = (
                parse_markdown_text(notes_text, default_media_type=media_type)
                if looks_markdown
                else parse_notes_lines(notes_text, default_media_type=media_type)
            )
        else:
            return JsonResponse({'ok': False, 'error': 'Paste a list of titles or upload a .txt, .md, or .csv file.'}, status=400)
    except ValueError as exc:
        return JsonResponse({'ok': False, 'error': str(exc)}, status=400)
    except Exception:
        return JsonResponse({'ok': False, 'error': 'Could not read that file or text list.'}, status=400)

    if not items:
        return JsonResponse({'ok': False, 'error': 'No valid titles found to import.'}, status=400)

    job = start_import_job(
        user=request.user,
        source='folder_import',
        media_type=media_type,
        items=items,
        is_secret=secret_active,
        run_sync=False,
        target_folder_id=folder.id,
        skip_in_other_folders=skip_in_other_folders,
    )
    return JsonResponse({'ok': True, 'job': _serialize_job(job)}, status=202)


@login_required
@require_GET
def import_active_view(request):
    secret_active = is_secret_mode_active(request)
    recover_stale_import_jobs(request.user)
    job = (
        ImportJob.objects.filter(
            user=request.user,
            is_secret=secret_active,
            status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
        )
        .order_by('-created_at')
        .first()
    )
    if not job:
        cutoff = timezone.now() - timedelta(minutes=8)
        job = (
            ImportJob.objects.filter(
                user=request.user,
                is_secret=secret_active,
                updated_at__gte=cutoff,
            )
            .order_by('-updated_at')
            .first()
        )
    return JsonResponse({'job': _serialize_job(job) if job else None})


@login_required
@require_GET
def import_job_detail_view(request, job_id):
    secret_active = is_secret_mode_active(request)
    job = ImportJob.objects.filter(id=job_id, user=request.user, is_secret=secret_active).first()
    if not job:
        return JsonResponse({'ok': False, 'error': 'Import job not found.'}, status=404)
    return JsonResponse({'ok': True, 'job': _serialize_job(job, include_entries=True)})


@login_required
@require_POST
def import_job_cancel_view(request, job_id):
    secret_active = is_secret_mode_active(request)
    is_json = (
        request.headers.get('x-requested-with') == 'XMLHttpRequest'
        or 'application/json' in request.headers.get('Accept', '')
        or request.POST.get('format') == 'json'
        or not request.POST.get('redirect_back')
    )
    updated = ImportJob.objects.filter(
        id=job_id,
        user=request.user,
        is_secret=secret_active,
        status__in=(ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING),
    ).update(
        status=ImportJob.STATUS_CANCELLED,
        current_label='Cancelled by user',
        updated_at=timezone.now(),
    )
    if not updated:
        if is_json:
            return JsonResponse({'ok': False, 'error': 'Active import job not found.'}, status=404)
        messages.error(request, 'Active import job not found or already finished.')
        return redirect('library:import_history')
    if is_json:
        job = ImportJob.objects.filter(id=job_id, user=request.user).first()
        return JsonResponse({'ok': True, 'job': _serialize_job(job) if job else None})
    messages.success(request, 'Import cancelled. Any titles already added can still be inspected or undone.')
    target = (request.POST.get('redirect_back') or '').strip()
    if target == 'detail':
        return redirect('library:import_history_detail', job_id=job_id)
    if target == 'import_export':
        return redirect('library:import_export')
    return redirect('library:import_history')


@login_required
@require_GET
def library_export_view(request):
    fmt = (request.GET.get('fmt') or 'csv').strip().lower()
    if fmt not in ('csv', 'txt', 'md', 'markdown', 'xml', 'json', 'letterboxd_csv', 'goodreads_csv', 'music_csv'):
        fmt = 'csv'
    media_type = (request.GET.get('media_type') or '').strip().lower()
    if media_type not in ('anime', 'manga', 'movie', 'novel', 'music'):
        media_type = ''
    secret_active = is_secret_mode_active(request)
    content, content_type, filename = build_library_export(
        request.user,
        fmt=fmt,
        is_secret=secret_active,
        media_type=media_type,
    )
    resp = HttpResponse(content, content_type=content_type)
    resp['Content-Disposition'] = f'attachment; filename="{filename}"'
    return resp


def _build_notifications_feed(user, secret_active: bool, job_limit: int = 12, log_limit: int = 12, total_limit: int = 20):
    feed = []
    jobs = list(
        ImportJob.objects.filter(user=user, is_secret=secret_active)
        .order_by('-updated_at')[:job_limit]
    )
    folder_map = _build_folder_name_map(user, jobs)
    for job in jobs:
        ts = job.updated_at or job.created_at
        label = _source_label(job.source)
        _, fname = _extract_job_folder_info(job, folder_name_map=folder_map)
        if fname:
            label = f'{label} · {fname}'
        if job.status in (ImportJob.STATUS_QUEUED, ImportJob.STATUS_RUNNING):
            kind = 'running'
            category = 'imports'
            title = f'Importing from {label}'
            subtitle = f'{job.processed_items}/{job.total_items} processed · {job.current_label or "Running…"}'
        elif job.status == ImportJob.STATUS_FAILED:
            kind = 'error'
            category = 'alerts'
            title = f'Import failed ({label})'
            subtitle = job.error_message or 'Something went wrong during import.'
        elif job.status == ImportJob.STATUS_UNDONE:
            kind = 'info'
            category = 'imports'
            title = f'Import undone ({label})'
            subtitle = job.current_label or 'Added items were rolled back.'
        elif job.failed_items > 0:
            kind = 'warning'
            category = 'alerts'
            title = f'{label} finished (+{job.added_items} added)'
            subtitle = f'{job.failed_items} unresolved · {job.skipped_items} skipped — click to inspect.'
        else:
            kind = 'success'
            category = 'imports'
            title = f'{label} completed (+{job.added_items} added)'
            subtitle = f'{job.processed_items} processed · {job.skipped_items} skipped'
        feed.append({
            'id': f'job-{job.id}-{job.status}',
            'kind': kind,
            'category': category,
            'title': title,
            'subtitle': subtitle,
            'url': reverse('library:import_history_detail', args=[job.id]),
            'ts': ts.isoformat(),
            'time_label': timezone.localtime(ts).strftime('%b %d, %H:%M'),
            'timestamp': ts,
            'epoch_ms': int(ts.timestamp() * 1000),
        })

    recent_logs = list(
        UserLibraryLog.objects.filter(
            user=user,
            is_deleted=False,
            is_secret=secret_active,
        )
        .select_related('media')
        .order_by('-updated_at')[:log_limit]
    )
    for log in recent_logs:
        ts = log.updated_at or log.date_added
        rate_str = f' · ★ {log.personal_rate}/5' if log.personal_rate else ''
        feed.append({
            'id': f'log-{log.id}-{int(ts.timestamp())}',
            'kind': 'activity',
            'category': 'activity',
            'title': log.media.media_title,
            'subtitle': f'{log.media.media_type.title()} · {log.status.title()}{rate_str}',
            'url': f"{reverse('library:detail', args=[log.media_id])}?back=/library/notifications/all/",
            'ts': ts.isoformat(),
            'time_label': timezone.localtime(ts).strftime('%b %d, %H:%M'),
            'timestamp': ts,
            'epoch_ms': int(ts.timestamp() * 1000),
        })

    feed.sort(key=lambda item: item['epoch_ms'], reverse=True)
    return feed[:total_limit]


@login_required
@require_GET
def notifications_feed_view(request):
    """Return recent background import status, errors, and library activity for the header bell and live notifications page."""
    secret_active = is_secret_mode_active(request)
    limit = clamp_int(request.GET.get('limit', 12), 1, 80, default=12)
    job_limit = 40 if limit > 12 else 8
    log_limit = 40 if limit > 12 else 6
    feed = _build_notifications_feed(request.user, secret_active, job_limit=job_limit, log_limit=log_limit, total_limit=limit)
    json_items = [{k: v for k, v in item.items() if k != 'timestamp'} for item in feed]
    latest_ms = json_items[0]['epoch_ms'] if json_items else 0
    counts = {
        'all': len(json_items),
        'imports': sum(1 for it in json_items if it['category'] == 'imports'),
        'alerts': sum(1 for it in json_items if it['category'] == 'alerts'),
        'activity': sum(1 for it in json_items if it['category'] == 'activity'),
    }
    return JsonResponse({
        'ok': True,
        'secret_mode': secret_active,
        'has_running': any(it['kind'] == 'running' for it in json_items),
        'latest_ms': latest_ms,
        'counts': counts,
        'items': json_items,
    })


@login_required
@require_GET
def notifications_page_view(request):
    """Full Notifications page styled to match Settings."""
    secret_active = is_secret_mode_active(request)
    items = _build_notifications_feed(request.user, secret_active, job_limit=40, log_limit=40, total_limit=80)
    counts = {
        'all': len(items),
        'imports': sum(1 for it in items if it['category'] == 'imports'),
        'alerts': sum(1 for it in items if it['category'] == 'alerts'),
        'activity': sum(1 for it in items if it['category'] == 'activity'),
    }
    return render(request, 'library/notifications.html', {
        'notifications': items,
        'counts': counts,
        'latest_ms': items[0]['epoch_ms'] if items else 0,
    })


@login_required
@require_GET
def suggestions_view(request):
    secret_active = is_secret_mode_active(request)
    limit = clamp_int(request.GET.get('limit', 12), 1, 24, default=12)
    media_type = (request.GET.get('media_type') or '').strip().lower()
    payload = get_suggested_titles(
        request.user,
        is_secret=secret_active,
        limit=limit,
        media_type=media_type,
    )
    return JsonResponse({'ok': True, **payload})
