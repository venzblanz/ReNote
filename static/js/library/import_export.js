(function () {
  'use strict';

  const shell = document.getElementById('ieShell');
  const serviceGrid = document.getElementById('ieServiceGrid');
  const modal = document.getElementById('serviceImportModal');
  const modalCloseBtn = document.getElementById('svcModalCloseBtn');
  const cancelModalBtn = document.getElementById('svcCancelBtn');
  const modalIcon = document.getElementById('svcModalIcon');
  const modalTitle = document.getElementById('svcModalTitle');
  const modalSubtitle = document.getElementById('svcModalSubtitle');
  const oauthBox = document.getElementById('svcOAuthBox');
  const oauthHeading = document.getElementById('svcOAuthHeading');
  const oauthAnimeBtn = document.getElementById('svcOAuthAnimeBtn');
  const oauthMangaBtn = document.getElementById('svcOAuthMangaBtn');
  const oauthInlineNote = document.getElementById('svcOAuthInlineNote');
  const oauthOrText = document.getElementById('svcOAuthOrText');
  const howtoText = document.getElementById('svcHowtoText');
  const importForm = document.getElementById('svcImportForm');
  const sourceInput = document.getElementById('svcSourceInput');
  const usernameWrap = document.getElementById('svcUsernameWrap');
  const usernameInput = document.getElementById('svcUsernameInput');
  const mediaTypeWrap = document.getElementById('svcMediaTypeWrap');
  const mediaTypeSelect = document.getElementById('svcMediaTypeSelect');
  const notesWrap = document.getElementById('svcNotesWrap');
  const notesTextarea = document.getElementById('svcNotesTextarea');
  const fileWrap = document.getElementById('svcFileWrap');
  const fileLabel = document.getElementById('svcFileLabel');
  const fileInput = document.getElementById('svcFileInput');
  const feedbackEl = document.getElementById('svcFeedback');
  const submitBtn = document.getElementById('svcSubmitBtn');

  const liveCard = document.getElementById('ieLiveStatusCard');
  const liveTitle = document.getElementById('ieLiveTitle');
  const liveSub = document.getElementById('ieLiveSub');
  const liveFill = document.getElementById('ieLiveFill');
  const liveStats = document.getElementById('ieLiveStats');
  const liveDetailsLink = document.getElementById('ieLiveDetailsLink');
  const cancelJobBtn = document.getElementById('ieCancelJobBtn');
  const skippedBox = document.getElementById('ieSkippedBox');
  const skippedList = document.getElementById('ieSkippedList');
  const unresolvedBox = document.getElementById('ieUnresolvedBox');
  const unresolvedList = document.getElementById('ieUnresolvedList');

  let currentJobId = null;

  const SERVICES = {
    letterboxd: {
      name: 'Letterboxd',
      icon: 'LB',
      iconClass: 'svc-letterboxd',
      subtitle: 'Films watched, ratings & dates',
      source: 'letterboxd',
      mode: 'file',
      accept: '.csv,.zip',
      defaultType: 'movie',
      showTypeSelect: false,
      fileLabel: 'Upload Letterboxd export (.zip or .csv)',
      howto: 'On Letterboxd, go to Settings → Import & Export → Export Your Data. Upload the downloaded .zip file directly (no need to unzip) or any .csv file such as ratings.csv or watched.csv.',
    },
    tvtime: {
      name: 'TV Time',
      icon: 'T',
      iconClass: 'svc-tvtime',
      subtitle: 'Shows, watched episodes & movies',
      source: 'tvtime',
      mode: 'file',
      accept: '.csv,.zip',
      defaultType: 'movie',
      showTypeSelect: true,
      fileLabel: 'Upload TV Time export (.csv or .zip)',
      howto: 'Request your data export from TV Time privacy settings and upload the tracking CSV (or ZIP) file. Titles and statuses are imported in the background.',
    },
    trakt: {
      name: 'Trakt',
      icon: 'TR',
      iconClass: 'svc-trakt',
      subtitle: 'Movies, shows, watched episodes & ratings',
      source: 'trakt',
      mode: 'file',
      accept: '.csv,.json,.zip',
      defaultType: 'movie',
      showTypeSelect: true,
      fileLabel: 'Upload Trakt export (.csv, .json, or .zip)',
      howto: 'Export your Trakt watched history or ratings as CSV or JSON from Trakt Settings → Data Export, then upload it here.',
    },
    simkl: {
      name: 'Simkl',
      icon: 'S',
      iconClass: 'svc-simkl',
      subtitle: 'Movies, shows, anime & watched episodes',
      source: 'simkl',
      mode: 'file',
      accept: '.csv,.json,.zip',
      defaultType: 'anime',
      showTypeSelect: true,
      fileLabel: 'Upload Simkl export (.csv or .json)',
      howto: 'Open Simkl Settings → Backup & Export and download your CSV or JSON backup. Anime titles automatically resolve to their 1st canonical season.',
    },
    netflix: {
      name: 'Netflix',
      icon: 'N',
      iconClass: 'svc-netflix',
      subtitle: 'Films and shows you watched',
      source: 'netflix',
      mode: 'file',
      accept: '.csv',
      defaultType: 'movie',
      showTypeSelect: true,
      fileLabel: 'Upload NetflixViewingHistory.csv',
      howto: 'Open Netflix in a browser → Account → Profile → Viewing Activity → Download all. Upload NetflixViewingHistory.csv — episode suffixes are automatically grouped into unique titles.',
    },
    imdb: {
      name: 'IMDb',
      icon: 'IMDb',
      iconClass: 'svc-imdb',
      subtitle: 'Ratings, watchlist & lists',
      source: 'imdb',
      mode: 'file',
      accept: '.csv',
      defaultType: 'movie',
      showTypeSelect: false,
      fileLabel: 'Upload IMDb export (.csv)',
      howto: 'Open your IMDb Ratings or Watchlist page, click the menu (⋮) → Export, and upload the downloaded .csv file.',
    },
    goodreads: {
      name: 'Goodreads',
      icon: 'g',
      iconClass: 'svc-goodreads',
      subtitle: 'Books, light novels, ratings & shelves',
      source: 'goodreads',
      mode: 'file',
      accept: '.csv',
      defaultType: 'novel',
      showTypeSelect: false,
      fileLabel: 'Upload goodreads_library_export.csv',
      howto: 'On Goodreads (desktop), go to My Books → Import and export → Export Library. Upload the .csv file to bring over shelves, star ratings, and reviews.',
    },
    storygraph: {
      name: 'StoryGraph',
      icon: 'SG',
      iconClass: 'svc-storygraph',
      subtitle: 'Books, star ratings & read dates',
      source: 'storygraph',
      mode: 'file',
      accept: '.csv',
      defaultType: 'novel',
      showTypeSelect: false,
      fileLabel: 'Upload StoryGraph export (.csv)',
      howto: 'In StoryGraph, open Manage Account → Manage Your Data → Export StoryGraph Library, then upload the downloaded .csv file.',
    },
    hardcover: {
      name: 'Hardcover',
      icon: 'HC',
      iconClass: 'svc-hardcover',
      subtitle: 'Books, ratings, statuses & read dates',
      source: 'hardcover',
      mode: 'file',
      accept: '.csv',
      defaultType: 'novel',
      showTypeSelect: false,
      fileLabel: 'Upload Hardcover export (.csv)',
      howto: 'Export your Hardcover library CSV from Account Settings → Exports and upload it here.',
    },
    anilist: {
      name: 'AniList',
      icon: 'AL',
      iconClass: 'svc-anilist',
      subtitle: 'Anime & manga lists, scores & progress',
      source: 'anilist',
      mode: 'username',
      defaultType: 'anime',
      showTypeSelect: true,
      typeOptions: ['anime', 'manga'],
      oauthKey: 'anilist',
      howto: 'Enter your public AniList username below and choose Anime or Manga to sync your scores, statuses, rewatches, and notes in one click.',
    },
    mal_xml: {
      name: 'MyAnimeList',
      icon: 'MAL',
      iconClass: 'svc-mal',
      subtitle: 'Anime & manga lists, scores & dates',
      source: 'mal_xml',
      mode: 'file',
      accept: '.xml,.gz,.xml.gz',
      defaultType: 'anime',
      showTypeSelect: false,
      fileLabel: 'Upload MyAnimeList export (.xml.gz or .xml)',
      oauthKey: 'mal',
      howto: 'On the MyAnimeList website, open myanimelist.net/panel.php?go=export, choose Anime List or Manga List, and click Export My List. Upload the .xml.gz file as it is — no need to unzip it.',
    },
    spotify_csv: {
      name: 'Spotify / YouTube Music',
      icon: '♫',
      iconClass: 'svc-music',
      subtitle: 'Playlists & tracks via CSV',
      source: 'spotify_csv',
      mode: 'file',
      accept: '.csv',
      defaultType: 'music',
      showTypeSelect: false,
      fileLabel: 'Upload playlist CSV (Exportify / Soundiiz / TuneMyMusic)',
      howto: 'Export your Spotify or YouTube Music playlist as a .csv using Exportify, Soundiiz, or TuneMyMusic, then upload it here to match tracks and albums automatically.',
    },
    markdown: {
      name: 'Markdown (.MD)',
      icon: 'MD',
      iconClass: 'svc-md',
      subtitle: 'Obsidian, Notion, GitHub, or ReNote .md exports',
      source: 'markdown',
      mode: 'notes_or_file',
      accept: '.md,.markdown,.txt',
      defaultType: 'anime',
      showTypeSelect: true,
      fileLabel: 'Upload a Markdown file (.md or .markdown)',
      howto: 'Upload any .md file or paste Markdown below. Supports ReNote Markdown tables, checklists (- [x] Completed / - [ ] Planned), bullet lists, and section headings like "## Anime" or "## Manga".',
    },
    notes: {
      name: 'Personal Notes / .TXT / .CSV / .MD',
      icon: 'Aa',
      iconClass: 'svc-notes',
      subtitle: 'Paste written lists or upload .txt, .md, or .csv',
      source: 'notes',
      mode: 'notes_or_file',
      accept: '.txt,.csv,.md,.markdown',
      defaultType: 'anime',
      showTypeSelect: true,
      fileLabel: 'Or upload a .txt / .md / .csv file (optional)',
      howto: 'Paste your list (bullets, numbered items, or plain lines) with optional status tags like "(completed)" or "[watching]", or upload a .txt, .md, or .csv file. Anime titles resolve only the 1st canonical season.',
    },
  };

  function getCsrf() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.content : '';
  }

  function openServiceModal(key) {
    const cfg = SERVICES[key];
    if (!cfg || !modal) return;

    modalIcon.className = `ie-svc-icon ${cfg.iconClass}`;
    modalIcon.textContent = cfg.icon;
    modalTitle.textContent = cfg.name;
    modalSubtitle.textContent = cfg.subtitle;
    howtoText.textContent = cfg.howto;
    sourceInput.value = cfg.source;

    if (feedbackEl) {
      feedbackEl.textContent = '';
      feedbackEl.className = 'ie-feedback';
    }
    if (fileInput) {
      fileInput.value = '';
      if (cfg.accept) fileInput.setAttribute('accept', cfg.accept);
    }
    if (usernameInput) usernameInput.value = '';
    if (notesTextarea) notesTextarea.value = '';

    // Always show Sign-in block for MyAnimeList & AniList (matching Atrium's Step 1 flow)
    let showOAuth = false;
    let oauthReady = false;
    let oauthProviderLabel = '';
    if (cfg.oauthKey === 'mal') {
      showOAuth = true;
      oauthReady = Boolean(shell && shell.dataset.malOauthReady === '1');
      oauthProviderLabel = 'MyAnimeList';
      oauthHeading.textContent = 'Sign in with MyAnimeList to bring in your anime and manga.';
      oauthAnimeBtn.href = shell ? shell.dataset.malOauthAnime : '#';
      oauthAnimeBtn.textContent = 'Sign in with MyAnimeList (Anime)';
      oauthMangaBtn.href = shell ? shell.dataset.malOauthManga : '#';
      oauthMangaBtn.textContent = 'Sign in with MyAnimeList (Manga)';
      oauthOrText.textContent = 'or upload a MyAnimeList export (.xml.gz)';
    } else if (cfg.oauthKey === 'anilist') {
      showOAuth = true;
      oauthReady = Boolean(shell && shell.dataset.anilistOauthReady === '1');
      oauthProviderLabel = 'AniList';
      oauthHeading.textContent = 'Sign in with AniList to bring in your lists (including private entries).';
      oauthAnimeBtn.href = shell ? shell.dataset.anilistOauthAnime : '#';
      oauthAnimeBtn.textContent = 'Sign in with AniList (Anime)';
      oauthMangaBtn.href = shell ? shell.dataset.anilistOauthManga : '#';
      oauthMangaBtn.textContent = 'Sign in with AniList (Manga)';
      oauthOrText.textContent = 'or sync a public AniList username';
    }
    if (oauthBox) {
      oauthBox.hidden = !showOAuth;
      oauthBox.dataset.oauthReady = oauthReady ? '1' : '0';
      oauthBox.dataset.providerLabel = oauthProviderLabel;
    }
    if (oauthInlineNote) {
      oauthInlineNote.hidden = true;
      oauthInlineNote.textContent = '';
    }

    if (usernameWrap) usernameWrap.hidden = cfg.mode !== 'username';
    if (notesWrap) notesWrap.hidden = cfg.mode !== 'notes_or_file';
    if (fileWrap) fileWrap.hidden = cfg.mode !== 'file' && cfg.mode !== 'notes_or_file';
    if (fileLabel && cfg.fileLabel) fileLabel.textContent = cfg.fileLabel;

    if (mediaTypeWrap && mediaTypeSelect) {
      mediaTypeWrap.hidden = !cfg.showTypeSelect;
      Array.from(mediaTypeSelect.options).forEach((opt) => {
        opt.hidden = Array.isArray(cfg.typeOptions) ? !cfg.typeOptions.includes(opt.value) : false;
      });
      mediaTypeSelect.value = cfg.defaultType || 'anime';
    }

    modal.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeServiceModal() {
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
  }

  if (serviceGrid) {
    serviceGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.ie-service-card[data-service]');
      if (!btn) return;
      openServiceModal(btn.dataset.service);
    });
  }

  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeServiceModal);
  if (cancelModalBtn) cancelModalBtn.addEventListener('click', closeServiceModal);

  [oauthAnimeBtn, oauthMangaBtn].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      if (oauthBox && oauthBox.dataset.oauthReady !== '1') {
        e.preventDefault();
        const provider = oauthBox.dataset.providerLabel || 'This service';
        if (oauthInlineNote) {
          oauthInlineNote.textContent = `${provider} OAuth sign-in is not enabled on this server yet. Use the instant option right below, or ask the site owner to register a free ${provider} OAuth app.`;
          oauthInlineNote.hidden = false;
        }
      }
    });
  });
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeServiceModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden) closeServiceModal();
  });

  // Dynamic Media-Type Filter on Universal Export Tiles
  const exportFilter = document.getElementById('ieExportTypeFilter');
  if (exportFilter) {
    const tiles = Array.from(document.querySelectorAll('.js-filtered-export[data-base-export]'));
    exportFilter.addEventListener('change', () => {
      const mtype = exportFilter.value;
      tiles.forEach((tile) => {
        const base = tile.dataset.baseExport;
        tile.href = mtype ? `${base}&media_type=${encodeURIComponent(mtype)}` : base;
      });
    });
  }

  function renderJob(job) {
    if (!job || !liveCard) return;
    currentJobId = job.id;
    liveCard.hidden = false;
    const total = Math.max(1, job.total_items || 1);
    const pct = Math.min(100, Math.round(((job.processed_items || 0) / total) * 100));
    const isRunning = job.status === 'queued' || job.status === 'running';

    if (liveTitle) {
      liveTitle.textContent = isRunning
        ? `Background Import (${job.processed_items}/${job.total_items})`
        : `Import ${job.status.toUpperCase()}`;
    }
    if (liveSub) liveSub.textContent = job.current_label || '';
    if (liveFill) liveFill.style.width = `${pct}%`;
    if (liveStats) {
      liveStats.textContent = `Added: ${job.added_items} • Skipped: ${job.skipped_items} • Unresolved: ${job.failed_items}`;
    }
    if (liveDetailsLink && job.detail_url) {
      liveDetailsLink.href = job.detail_url;
    }
    if (cancelJobBtn) cancelJobBtn.hidden = !isRunning;

    if (skippedBox && skippedList) {
      const skipped = Array.isArray(job.skipped_titles) ? job.skipped_titles : [];
      if (skipped.length > 0) {
        skippedBox.hidden = false;
        skippedList.innerHTML = '';
        skipped.slice(0, 20).forEach((title) => {
          const li = document.createElement('li');
          li.textContent = title;
          skippedList.appendChild(li);
        });
        if (skipped.length > 20) {
          const more = document.createElement('li');
          more.textContent = `…and ${skipped.length - 20} more (open Inspect Job to view all)`;
          skippedList.appendChild(more);
        }
      } else {
        skippedBox.hidden = true;
      }
    }

    if (unresolvedBox && unresolvedList) {
      const missing = Array.isArray(job.unresolved_titles) ? job.unresolved_titles : [];
      if (missing.length > 0) {
        unresolvedBox.hidden = false;
        unresolvedList.innerHTML = '';
        missing.forEach((title) => {
          const li = document.createElement('li');
          li.textContent = title;
          unresolvedList.appendChild(li);
        });
      } else {
        unresolvedBox.hidden = true;
      }
    }
  }

  function syncRecentJobsList(job) {
    const listEl = document.getElementById('ieRecentJobsList');
    const emptyEl = document.getElementById('ieRecentJobsEmpty');
    if (!listEl || !job || !job.id) return;
    listEl.hidden = false;
    if (emptyEl) emptyEl.hidden = true;

    const titleCase = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase());
    let card = listEl.querySelector(`.ie-history-item[data-job-id="${job.id}"]`);
    if (!card) {
      card = document.createElement('article');
      card.className = 'ie-history-item';
      card.dataset.jobId = String(job.id);
      listEl.prepend(card);
    }

    card.innerHTML = '';
    const main = document.createElement('div');
    main.className = 'ie-history-main';
    const row = document.createElement('div');
    row.className = 'ie-history-title-row';
    const strong = document.createElement('strong');
    strong.textContent = job.source_label || job.source || 'Import';
    row.appendChild(strong);
    if (job.folder_name) {
      const chip = document.createElement(job.folder_url ? 'a' : 'span');
      chip.className = 'ie-folder-chip';
      if (job.folder_url) chip.href = job.folder_url;
      chip.textContent = job.folder_name;
      row.appendChild(chip);
    }
    const st = document.createElement('span');
    st.className = `ie-status-text ie-status-${job.status}`;
    st.textContent = titleCase(job.status);
    row.appendChild(st);

    const sub = document.createElement('p');
    sub.className = 'ie-history-subline';
    sub.textContent = `${titleCase(job.media_type)} · ${job.created_label || 'Just now'}`;
    main.append(row, sub);

    const metrics = document.createElement('div');
    metrics.className = 'ie-history-metrics';
    const makeMetric = (valText, lblText, extraClass) => {
      const pair = document.createElement('div');
      pair.className = 'ie-metric-pair';
      const v = document.createElement('span');
      v.className = `ie-metric-val${extraClass ? ` ${extraClass}` : ''}`;
      v.textContent = valText;
      const l = document.createElement('span');
      l.className = 'ie-metric-lbl';
      l.textContent = lblText;
      pair.append(v, l);
      return pair;
    };
    metrics.append(
      makeMetric(`+${job.added_items || 0}`, 'Added', job.added_items ? 'is-added' : 'is-muted'),
      makeMetric(String(job.skipped_items || 0), 'Skipped', job.skipped_items ? '' : 'is-muted'),
      makeMetric(String(job.failed_items || 0), 'Unresolved', job.failed_items ? 'is-warn' : 'is-muted')
    );

    const actions = document.createElement('div');
    actions.className = 'ie-history-actions';
    const inspect = document.createElement('a');
    inspect.href = job.detail_url || `/library/import-history/${job.id}/`;
    inspect.className = 'ie-btn-ghost';
    inspect.textContent = 'Inspect';
    actions.appendChild(inspect);

    if (job.can_cancel && job.cancel_url) {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = job.cancel_url;
      form.addEventListener('submit', (e) => {
        if (!window.confirm('Cancel this running import?')) e.preventDefault();
      });
      const csrf = document.createElement('input');
      csrf.type = 'hidden';
      csrf.name = 'csrfmiddlewaretoken';
      csrf.value = getCsrf();
      const redir = document.createElement('input');
      redir.type = 'hidden';
      redir.name = 'redirect_back';
      redir.value = 'import_export';
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'btn-undo-sm';
      btn.textContent = 'Cancel';
      form.append(csrf, redir, btn);
      actions.appendChild(form);
    }

    if (job.can_undo && job.undo_url) {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = job.undo_url;
      form.addEventListener('submit', (e) => {
        if (!window.confirm('Undo this import? Only newly added titles from this job will be removed.')) e.preventDefault();
      });
      const csrf = document.createElement('input');
      csrf.type = 'hidden';
      csrf.name = 'csrfmiddlewaretoken';
      csrf.value = getCsrf();
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'btn-undo-sm';
      btn.textContent = 'Undo';
      form.append(csrf, btn);
      actions.appendChild(form);
    }

    card.append(main, metrics, actions);
  }

  window.addEventListener('renote:import-progress', (e) => {
    renderJob(e.detail);
    syncRecentJobsList(e.detail);
  });

  if (cancelJobBtn) {
    cancelJobBtn.addEventListener('click', async () => {
      if (!currentJobId) return;
      cancelJobBtn.disabled = true;
      try {
        await fetch(`/library/import/jobs/${currentJobId}/cancel/`, {
          method: 'POST',
          headers: {
            'X-CSRFToken': getCsrf(),
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
        window.dispatchEvent(new CustomEvent('renote:import-started'));
      } finally {
        cancelJobBtn.disabled = false;
      }
    });
  }

  if (importForm) {
    importForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (feedbackEl) {
        feedbackEl.textContent = '';
        feedbackEl.className = 'ie-feedback';
      }
      // If user is in Notes mode and uploaded a .csv/.md/.txt file, switch source automatically
      if (sourceInput.value === 'notes' && fileInput && fileInput.files && fileInput.files.length > 0) {
        const fname = (fileInput.files[0].name || '').toLowerCase();
        if (fname.endsWith('.csv')) {
          sourceInput.value = 'csv';
        } else if (fname.endsWith('.md') || fname.endsWith('.markdown')) {
          sourceInput.value = 'markdown';
        } else {
          sourceInput.value = 'txt';
        }
      }

      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await fetch(importForm.dataset.endpoint, {
          method: 'POST',
          headers: { 'X-CSRFToken': getCsrf() },
          body: new FormData(importForm),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (feedbackEl) {
            feedbackEl.textContent = data.error || 'Could not start import.';
            feedbackEl.classList.add('is-error');
          }
          return;
        }
        renderJob(data.job);
        syncRecentJobsList(data.job);
        window.dispatchEvent(new CustomEvent('renote:import-started'));
        closeServiceModal();
        if (liveCard) {
          liveCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (_err) {
        if (feedbackEl) {
          feedbackEl.textContent = 'Network error starting import.';
          feedbackEl.classList.add('is-error');
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // Auto-open service modal if linked from New User Onboarding (?service=...)
  if (shell && shell.dataset.initialService && SERVICES[shell.dataset.initialService]) {
    openServiceModal(shell.dataset.initialService);
  }
})();
