(function () {
  'use strict';

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }

  // -------------------------------------------------------------------------
  // 1. Accessible Toast & Undo Notifications
  // -------------------------------------------------------------------------
  function ensureToastHost() {
    let host = document.getElementById('renoteToastHost');
    if (!host) {
      host = document.createElement('div');
      host.id = 'renoteToastHost';
      host.className = 'renote-toast-host';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      host.setAttribute('aria-atomic', 'false');
      document.body.appendChild(host);
    }
    return host;
  }

  const activeToastsByKey = new Map();

  function showToast(options) {
    const opts = typeof options === 'string' ? { message: options } : (options || {});
    const message = opts.message || '';
    if (!message) return null;

    const key = opts.key ? String(opts.key).trim() : '';
    const type = opts.type || 'info';
    const undoLabel = opts.undoLabel || 'Undo';
    const onUndo = typeof opts.onUndo === 'function' ? opts.onUndo : null;
    const duration = typeof opts.duration === 'number'
      ? opts.duration
      : (onUndo ? 6000 : 3200);

    // If an active toast with the same key already exists, update it in-place
    if (key && activeToastsByKey.has(key)) {
      const existing = activeToastsByKey.get(key);
      if (existing && existing.el && existing.el.isConnected) {
        existing.update({ message, type, undoLabel, onUndo, duration });
        return { dismiss: existing.dismiss };
      }
      activeToastsByKey.delete(key);
    }

    const host = ensureToastHost();
    // Keep host tidy: cap visible toasts at 3
    while (host.children.length >= 3) {
      const oldest = host.firstElementChild;
      if (oldest && oldest.dataset && oldest.dataset.toastKey) {
        activeToastsByKey.delete(oldest.dataset.toastKey);
      }
      host.removeChild(oldest);
    }

    const toast = document.createElement('div');
    toast.className = `renote-toast renote-toast-${type}`;
    if (key) toast.dataset.toastKey = key;

    const msgSpan = document.createElement('span');
    msgSpan.className = 'renote-toast-msg';
    msgSpan.textContent = message;
    toast.appendChild(msgSpan);

    let currentOnUndo = onUndo;
    let currentDuration = duration;
    let timerId = null;
    let dismissed = false;
    let undoBtn = null;

    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timerId);
      if (key && activeToastsByKey.get(key)?.el === toast) {
        activeToastsByKey.delete(key);
      }
      toast.classList.remove('is-visible');
      if (prefersReducedMotion()) {
        toast.remove();
      } else {
        setTimeout(() => toast.remove(), 220);
      }
    }

    function syncUndoButton(nextOnUndo, nextLabel) {
      currentOnUndo = nextOnUndo;
      if (currentOnUndo) {
        if (!undoBtn) {
          undoBtn = document.createElement('button');
          undoBtn.type = 'button';
          undoBtn.className = 'renote-toast-undo';
          undoBtn.addEventListener('click', async () => {
            const fn = currentOnUndo;
            if (!fn) return;
            undoBtn.disabled = true;
            undoBtn.textContent = 'Undoing…';
            try {
              await fn();
            } finally {
              dismiss();
            }
          });
          toast.insertBefore(undoBtn, closeBtn);
        }
        undoBtn.disabled = false;
        undoBtn.textContent = nextLabel;
      } else if (undoBtn) {
        undoBtn.remove();
        undoBtn = null;
      }
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'renote-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', dismiss);
    toast.appendChild(closeBtn);

    syncUndoButton(onUndo, undoLabel);

    function startTimer() {
      clearTimeout(timerId);
      timerId = setTimeout(dismiss, currentDuration);
    }

    function update(next) {
      toast.className = `renote-toast renote-toast-${next.type} is-visible`;
      msgSpan.textContent = next.message;
      currentDuration = next.duration;
      syncUndoButton(next.onUndo, next.undoLabel);
      startTimer();
    }

    toast.addEventListener('mouseenter', () => clearTimeout(timerId));
    toast.addEventListener('mouseleave', startTimer);
    toast.addEventListener('focusin', () => clearTimeout(timerId));
    toast.addEventListener('focusout', startTimer);

    if (key) {
      activeToastsByKey.set(key, { el: toast, update, dismiss });
    }

    host.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    startTimer();
    return { dismiss };
  }

  // -------------------------------------------------------------------------
  // 2. Global Command & Quick-Jump Palette (Ctrl+K / Cmd+K)
  // -------------------------------------------------------------------------
  const DEFAULT_COMMANDS = [
    { id: 'home', label: 'Go to Dashboard', hint: 'Home', url: '/' },
    { id: 'library', label: 'Open My Library', hint: 'Watchlist & filters', url: '/library/' },
    { id: 'folders', label: 'Open Folders & Collections', hint: 'Organize titles', url: '/library/folders/' },
    { id: 'add', label: 'Search & Add Title', hint: 'Catalog search', url: '/library/add/' },
    { id: 'pick', label: 'Pick for Me (Randomizer)', hint: 'Choose next title', action: 'pick' },
    { id: 'profile', label: 'View Profile & Stats', hint: 'Personal overview', url: '/profile/' },
    { id: 'import_export', label: 'Import, Sync & Export', hint: 'Notes, CSV, AniList, MAL', url: '/library/import-export/' },
    { id: 'secret_mode', label: 'Incognito Mode', hint: 'Unlock or exit hidden library', action: 'secret_mode' },
    { id: 'settings', label: 'Open Settings', hint: 'Account & privacy', url: '/settings/' },
  ];

  function initCommandPalette() {
    if (!document.getElementById('dashHeader')) return;

    let backdrop = document.getElementById('renoteCommandPalette');
    let lastFocused = null;
    let activeIdx = 0;

    function buildPalette() {
      if (backdrop) return backdrop;
      backdrop = document.createElement('div');
      backdrop.id = 'renoteCommandPalette';
      backdrop.className = 'cmd-palette-backdrop';
      backdrop.hidden = true;

      backdrop.innerHTML = `
        <div class="cmd-palette-dialog" role="dialog" aria-modal="true" aria-labelledby="cmdPaletteLabel">
          <div class="cmd-palette-search-row">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <label id="cmdPaletteLabel" for="cmdPaletteInput" class="sr-only">Quick navigation and catalog search</label>
            <input type="text" id="cmdPaletteInput" class="cmd-palette-input" placeholder="Jump to a page or search catalog titles…" autocomplete="off">
            <button type="button" class="cmd-palette-esc" id="cmdPaletteCloseBtn" aria-label="Close command menu">Esc</button>
          </div>
          <ul class="cmd-palette-list" id="cmdPaletteList" role="listbox" aria-label="Commands"></ul>
          <div class="cmd-palette-footer" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
            <span><kbd>↵</kbd> Open</span>
            <span><kbd>/</kbd> Page Search</span>
            <span><kbd>Esc</kbd> Close</span>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      const input = document.getElementById('cmdPaletteInput');
      const closeBtn = document.getElementById('cmdPaletteCloseBtn');

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closePalette();
      });
      closeBtn.addEventListener('click', closePalette);
      input.addEventListener('input', () => {
        activeIdx = 0;
        renderList(input.value);
      });
      input.addEventListener('keydown', handleInputKeydown);
      return backdrop;
    }

    function getFilteredCommands(query) {
      const q = (query || '').trim().toLowerCase();
      const matched = DEFAULT_COMMANDS.filter((c) =>
        !q || c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)
      );
      if (q) {
        matched.push({
          id: 'catalog_query',
          label: `Search catalog for "${query.trim()}"`,
          hint: 'Add Title',
          url: `/library/add/?q=${encodeURIComponent(query.trim())}`,
        });
      }
      return matched;
    }

    let currentItems = [];

    function renderList(query) {
      const list = document.getElementById('cmdPaletteList');
      if (!list) return;
      currentItems = getFilteredCommands(query);
      if (activeIdx >= currentItems.length) activeIdx = Math.max(0, currentItems.length - 1);

      list.innerHTML = '';
      currentItems.forEach((item, idx) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', idx === activeIdx ? 'true' : 'false');
        li.className = `cmd-palette-item${idx === activeIdx ? ' is-active' : ''}`;

        const labelSpan = document.createElement('span');
        labelSpan.className = 'cmd-item-label';
        labelSpan.textContent = item.label;

        const hintSpan = document.createElement('span');
        hintSpan.className = 'cmd-item-hint';
        hintSpan.textContent = item.hint;

        li.appendChild(labelSpan);
        li.appendChild(hintSpan);
        li.addEventListener('mouseenter', () => {
          activeIdx = idx;
          updateActiveHighlight();
        });
        li.addEventListener('click', () => executeCommand(item));
        list.appendChild(li);
      });
    }

    function updateActiveHighlight() {
      const list = document.getElementById('cmdPaletteList');
      if (!list) return;
      Array.from(list.children).forEach((el, idx) => {
        const active = idx === activeIdx;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active) el.scrollIntoView({ block: 'nearest' });
      });
    }

    function executeCommand(item) {
      if (!item) return;
      closePalette();
      if (item.action === 'pick') {
        const navPick = document.getElementById('navRandomBtn');
        if (navPick && window.location.pathname === '/') {
          navPick.click();
          return;
        }
        window.location.href = '/#pickerModal';
        return;
      }
      if (item.action === 'secret_mode') {
        const trigger = document.getElementById('secretModeHeaderBtn');
        if (trigger) trigger.click();
        return;
      }
      if (item.url) {
        window.location.href = item.url;
      }
    }

    function openPalette() {
      const el = buildPalette();
      lastFocused = document.activeElement;
      el.hidden = false;
      document.body.classList.add('modal-open');
      const input = document.getElementById('cmdPaletteInput');
      input.value = '';
      activeIdx = 0;
      renderList('');
      setTimeout(() => input.focus(), 20);
    }

    function closePalette() {
      if (!backdrop || backdrop.hidden) return;
      backdrop.hidden = true;
      document.body.classList.remove('modal-open');
      if (lastFocused && typeof lastFocused.focus === 'function') {
        lastFocused.focus();
      }
    }

    function handleInputKeydown(e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentItems.length > 0) {
          activeIdx = (activeIdx + 1) % currentItems.length;
          updateActiveHighlight();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentItems.length > 0) {
          activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
          updateActiveHighlight();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeCommand(currentItems[activeIdx]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
      }
    }

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (backdrop && !backdrop.hidden) {
          closePalette();
        } else {
          openPalette();
        }
        return;
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(e.target)) {
        const searchEl =
          document.getElementById('watchlistSearchInput') ||
          document.getElementById('searchInput') ||
          document.getElementById('dangoSearchInput') ||
          document.getElementById('headerSearchInput');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
          if (typeof searchEl.select === 'function') searchEl.select();
        }
      }
    });

    // Clicking the Ctrl+K kbd badge opens the command palette directly
    document.querySelectorAll('.header-search-kbd, .dango-search-kbd').forEach((badge) => {
      badge.style.cursor = 'pointer';
      badge.setAttribute('title', 'Open Quick Command Menu (Ctrl+K)');
      badge.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPalette();
      });
    });

    // Auto-open Pick for Me if navigated via /#pickerModal
    if (window.location.hash === '#pickerModal') {
      setTimeout(() => {
        const navPick = document.getElementById('navRandomBtn');
        if (navPick && document.getElementById('pickerModal')) {
          navPick.click();
        }
      }, 60);
    }
  }

  // -------------------------------------------------------------------------
  // 3. Touch Swipe-to-Dismiss for Bottom Sheets
  // -------------------------------------------------------------------------
  function attachSwipeDismiss(sheetEl, closeCallback) {
    if (!sheetEl || sheetEl.dataset.swipeBound) return;
    sheetEl.dataset.swipeBound = 'true';

    let startY = 0;
    let startX = 0;
    let startTime = 0;
    let currentDy = 0;
    let tracking = false;

    sheetEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const handleTarget = e.target.closest('.sheet-drag-handle, .picker-sheet-header, .custom-modal-header');
      const scrollable = sheetEl.querySelector('.add-titles-scroll-list');
      const atTop = !scrollable || scrollable.scrollTop <= 0;
      if (!handleTarget && !atTop) return;

      startY = touch.clientY;
      startX = touch.clientX;
      startTime = Date.now();
      currentDy = 0;
      tracking = true;
    }, { passive: true });

    sheetEl.addEventListener('touchmove', (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        if (currentDy > 0) {
          currentDy = 0;
          sheetEl.style.transform = '';
        }
        return;
      }
      currentDy = dy;
      sheetEl.style.transition = 'none';
      sheetEl.style.transform = `translateY(${Math.min(dy, 280)}px)`;
    }, { passive: true });

    function finishSwipe() {
      if (!tracking) return;
      tracking = false;
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = currentDy / elapsed;
      const shouldDismiss = currentDy > 90 || (currentDy > 36 && velocity > 0.45);

      sheetEl.style.transition = prefersReducedMotion() ? '' : 'transform 180ms ease';
      if (shouldDismiss) {
        sheetEl.style.transform = 'translateY(100%)';
        setTimeout(() => {
          sheetEl.style.transform = '';
          sheetEl.style.transition = '';
          closeCallback();
        }, prefersReducedMotion() ? 0 : 160);
      } else {
        sheetEl.style.transform = '';
        setTimeout(() => {
          sheetEl.style.transition = '';
        }, 180);
      }
      currentDy = 0;
    }

    sheetEl.addEventListener('touchend', finishSwipe, { passive: true });
    sheetEl.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  function initSwipeToDismissSheets() {
    const pickerModal = document.getElementById('pickerModal');
    const pickerSheet = pickerModal?.querySelector('.picker-sheet');
    const closePickerBtn = document.getElementById('closePickerBtn');
    if (pickerSheet && closePickerBtn) {
      attachSwipeDismiss(pickerSheet, () => closePickerBtn.click());
    }

    document.querySelectorAll('.custom-modal-backdrop').forEach((backdrop) => {
      const dialog = backdrop.querySelector('.custom-modal-dialog');
      const closeBtn = backdrop.querySelector('.modal-close-btn');
      if (dialog && closeBtn) {
        attachSwipeDismiss(dialog, () => closeBtn.click());
      }
    });
  }

  // -------------------------------------------------------------------------
  // 4. Duplicate Form Submission Guard
  // -------------------------------------------------------------------------
  function bindOnceSubmit(form, loadingText) {
    if (!form || form.dataset.onceBound) return;
    form.dataset.onceBound = 'true';
    form.addEventListener('submit', (e) => {
      if (form.dataset.submitting === 'true') {
        e.preventDefault();
        return;
      }
      form.dataset.submitting = 'true';
      const btn = form.querySelector('button[type="submit"]');
      if (btn && !btn.disabled) {
        btn.disabled = true;
        if (loadingText) {
          btn.dataset.originalText = btn.textContent;
          btn.textContent = loadingText;
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // 5. Secret Mode Floating Trigger & PIN Modal
  // -------------------------------------------------------------------------
  function getCookie(name) {
    const parts = (document.cookie || '').split(';').map((c) => c.trim());
    for (const part of parts) {
      if (part.startsWith(name + '=')) {
        return decodeURIComponent(part.slice(name.length + 1));
      }
    }
    return '';
  }

  function initSecretModeHeader() {
    const btn = document.getElementById('secretModeHeaderBtn');
    const backdrop = document.getElementById('secretPinBackdrop');
    if (!btn || !backdrop) return;

    const endpoint = btn.dataset.endpoint;
    const closeBtn = document.getElementById('secretPinCloseBtn');
    const cancelBtn = document.getElementById('secretPinCancelBtn');
    const form = document.getElementById('secretPinForm');
    const pinInput = document.getElementById('secretPinModalInput');
    const errEl = document.getElementById('secretPinModalError');

    function closePinModal() {
      backdrop.hidden = true;
      document.body.classList.remove('modal-open');
    }

    function openPinModal() {
      backdrop.hidden = false;
      document.body.classList.add('modal-open');
      if (errEl) errEl.textContent = '';
      if (pinInput) {
        pinInput.value = '';
        setTimeout(() => pinInput.focus(), 30);
      }
    }

    function navigateAfterIncognitoToggle() {
      const path = window.location.pathname || '/';
      if (/^\/library\/folders\/\d+\/?$/.test(path)) {
        window.location.href = '/library/folders/';
        return;
      }
      if (/^\/library\/import-history\/\d+\/?$/.test(path)) {
        window.location.href = '/library/import-history/';
        return;
      }
      if (/^\/library\/media\/\d+\/?$/.test(path)) {
        window.location.href = '/library/';
        return;
      }
      window.location.reload();
    }

    btn.addEventListener('click', async () => {
      if (btn.dataset.unlocked === '1') {
        btn.disabled = true;
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRFToken': getCookie('csrftoken'),
            },
            body: JSON.stringify({ action: 'lock' }),
          });
          if (res.ok) {
            navigateAfterIncognitoToggle();
            return;
          }
        } finally {
          btn.disabled = false;
        }
      }
      openPinModal();
    });

    const ribbonExitBtn = document.getElementById('secretRibbonExitBtn');
    if (ribbonExitBtn) {
      ribbonExitBtn.addEventListener('click', () => {
        if (btn.dataset.unlocked === '1') {
          btn.click();
        }
      });
    }

    if (closeBtn) closeBtn.addEventListener('click', closePinModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closePinModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closePinModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !backdrop.hidden) closePinModal();
    });

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pin = (pinInput?.value || '').trim();
        const formAction = form.dataset.action || 'unlock';
        if (!pin) return;
        if (formAction === 'setup_pin' && (pin.length < 4 || pin.length > 24)) {
          if (errEl) errEl.textContent = 'PIN must be 4 to 24 characters.';
          return;
        }
        const submitBtn = document.getElementById('secretPinSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;
        if (errEl) errEl.textContent = '';
        try {
          const payload = formAction === 'setup_pin'
            ? { action: 'setup_pin', pin, unlock_now: '1' }
            : { action: 'unlock', pin };
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRFToken': getCookie('csrftoken'),
            },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            if (errEl) errEl.textContent = data.error || 'Invalid PIN.';
            return;
          }
          navigateAfterIncognitoToggle();
        } catch (_err) {
          if (errEl) errEl.textContent = 'Network error while updating Incognito Mode.';
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Global Floating Background Import Bar
  // -------------------------------------------------------------------------
  function initGlobalImportBar() {
    if (!document.getElementById('dashHeader')) return;
    const DISMISSED_JOB_KEY = 'renote_import_bar_dismissed_job';
    const AUTO_HIDE_MS = 8000;
    let bar = null;
    let pollTimer = null;
    let autoHideTimer = null;
    let currentJobId = null;
    let isHovered = false;
    let finishedPendingHide = false;

    function clearAutoHide() {
      if (autoHideTimer) {
        clearTimeout(autoHideTimer);
        autoHideTimer = null;
      }
    }

    function dismissBar(jobId) {
      clearAutoHide();
      finishedPendingHide = false;
      if (jobId != null) {
        try { sessionStorage.setItem(DISMISSED_JOB_KEY, String(jobId)); } catch (_e) {}
      }
      if (!bar || bar.hidden) return;
      bar.classList.add('is-hiding');
      setTimeout(() => {
        if (bar) {
          bar.hidden = true;
          bar.classList.remove('is-hiding');
        }
      }, 190);
    }

    function scheduleAutoHide(jobId) {
      clearAutoHide();
      finishedPendingHide = true;
      if (isHovered) return;
      autoHideTimer = setTimeout(() => {
        dismissBar(jobId);
      }, AUTO_HIDE_MS);
    }

    function ensureBar() {
      if (bar) return bar;
      bar = document.createElement('aside');
      bar.id = 'renoteImportFloatingBar';
      bar.className = 'renote-import-bar';
      bar.hidden = true;
      bar.innerHTML = `
        <div class="renote-import-bar-top">
          <div class="renote-import-bar-title-wrap">
            <span class="renote-import-status-dot" aria-hidden="true"></span>
            <span class="renote-import-bar-title" id="renoteImportBarTitle">Importing Library…</span>
          </div>
          <span class="renote-import-bar-pct" id="renoteImportBarPct">0%</span>
        </div>
        <div class="renote-import-bar-sub" id="renoteImportBarSub">Preparing background queue…</div>
        <div class="renote-import-track"><div class="renote-import-fill" id="renoteImportBarFill"></div></div>
        <div class="renote-import-bar-actions">
          <a href="/library/import-history/" id="renoteImportDetailsLink" class="renote-import-btn">View Job</a>
          <button type="button" id="renoteImportCancelBtn" class="renote-import-btn renote-import-btn-danger">Cancel</button>
          <button type="button" id="renoteImportDoneBtn" class="renote-import-btn">Done</button>
          <button type="button" id="renoteImportHideRunningBtn" class="renote-import-btn renote-import-btn-icon" title="Hide" aria-label="Hide">×</button>
        </div>
      `;
      document.body.appendChild(bar);

      bar.addEventListener('mouseenter', () => {
        isHovered = true;
        clearAutoHide();
      });
      bar.addEventListener('mouseleave', () => {
        isHovered = false;
        if (finishedPendingHide && currentJobId != null && bar && !bar.hidden) {
          scheduleAutoHide(currentJobId);
        }
      });

      const detailsLink = document.getElementById('renoteImportDetailsLink');
      if (detailsLink) {
        detailsLink.addEventListener('click', () => {
          if (finishedPendingHide && currentJobId != null) {
            try { sessionStorage.setItem(DISMISSED_JOB_KEY, String(currentJobId)); } catch (_e) {}
          }
        });
      }

      const cancelBtn = document.getElementById('renoteImportCancelBtn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', async () => {
          if (!currentJobId) return;
          cancelBtn.disabled = true;
          cancelBtn.textContent = 'Cancelling…';
          try {
            const csrf = getCookie('csrftoken') || document.querySelector('meta[name="csrf-token"]')?.content || '';
            const res = await fetch(`/library/import/jobs/${currentJobId}/cancel/`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'X-CSRFToken': csrf,
                'X-Requested-With': 'XMLHttpRequest',
              },
            });
            if (res.ok) {
              await pollActive();
            }
          } finally {
            cancelBtn.disabled = false;
            cancelBtn.textContent = 'Cancel';
          }
        });
      }

      const doneBtn = document.getElementById('renoteImportDoneBtn');
      if (doneBtn) {
        doneBtn.addEventListener('click', () => dismissBar(currentJobId));
      }

      const hideRunningBtn = document.getElementById('renoteImportHideRunningBtn');
      if (hideRunningBtn) {
        hideRunningBtn.addEventListener('click', () => dismissBar(currentJobId));
      }

      return bar;
    }

    async function pollActive() {
      if (document.hidden) return;
      try {
        const res = await fetch('/library/import/active/', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = await res.json();
        const job = data.job;
        if (!job) {
          clearAutoHide();
          if (bar) bar.hidden = true;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }
        const total = Math.max(1, job.total_items || 1);
        const pct = Math.min(100, Math.round(((job.processed_items || 0) / total) * 100));
        const active = job.status === 'queued' || job.status === 'running';
        const dismissedId = (() => {
          try { return sessionStorage.getItem(DISMISSED_JOB_KEY); } catch (_e) { return null; }
        })();

        window.dispatchEvent(new CustomEvent('renote:import-progress', { detail: job }));

        if (dismissedId === String(job.id) && !active) {
          if (bar) bar.hidden = true;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          return;
        }

        const el = ensureBar();
        const jobChanged = currentJobId !== job.id;
        currentJobId = job.id;
        el.hidden = false;
        el.classList.remove('is-hiding', 'is-finished', 'is-completed', 'is-cancelled', 'is-failed');

        const titleEl = document.getElementById('renoteImportBarTitle');
        const pctEl = document.getElementById('renoteImportBarPct');
        const subEl = document.getElementById('renoteImportBarSub');
        const fillEl = document.getElementById('renoteImportBarFill');
        const detailsLink = document.getElementById('renoteImportDetailsLink');
        const baseTitle = job.source_label || 'Library Import';
        const sourceTitle = job.folder_name ? `${baseTitle} · ${job.folder_name}` : baseTitle;

        if (detailsLink) {
          if (job.detail_url) detailsLink.href = job.detail_url;
          detailsLink.className = active
            ? 'renote-import-btn'
            : 'renote-import-btn renote-import-btn-primary';
        }

        if (active) {
          finishedPendingHide = false;
          clearAutoHide();
          if (titleEl) titleEl.textContent = `${sourceTitle} · ${job.processed_items}/${job.total_items}`;
          if (pctEl) pctEl.textContent = `${pct}%`;
          if (fillEl) fillEl.style.width = `${pct}%`;
          if (subEl) subEl.textContent = job.current_label || `${job.added_items} added · ${job.skipped_items} skipped`;
          if (!pollTimer) {
            pollTimer = setInterval(pollActive, 1800);
          }
        } else {
          el.classList.add('is-finished', `is-${job.status}`);
          const statusWord = job.status === 'completed'
            ? 'Completed'
            : (job.status === 'cancelled' ? 'Cancelled' : (job.status === 'failed' ? 'Failed' : 'Finished'));
          if (titleEl) titleEl.textContent = `${sourceTitle} — ${statusWord}`;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          if (!autoHideTimer || jobChanged) {
            scheduleAutoHide(job.id);
          }
        }
      } catch (_err) {
        // Ignore transient network hiccups in passive status poll
      }
    }

    window.addEventListener('renote:import-started', () => {
      try { sessionStorage.removeItem(DISMISSED_JOB_KEY); } catch (_e) {}
      clearAutoHide();
      finishedPendingHide = false;
      pollActive();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && pollTimer) {
        pollActive();
      }
    });

    pollActive();
  }

  // -------------------------------------------------------------------------
  // 7. Interactive Header Notification Bell & Activity Popover
  // -------------------------------------------------------------------------
  function formatRelativeTime(epochMs) {
    if (!epochMs) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    const days = Math.floor(diffSec / 86400);
    if (days < 30) return `${days}d ago`;
    return new Date(epochMs).toLocaleDateString();
  }

  function initNotificationsBell() {
    const menu = document.getElementById('notifMenu');
    const bellBtn = document.getElementById('headerBellBtn');
    const dot = document.getElementById('headerBellDot');
    const listEl = document.getElementById('notifList');
    const markReadBtn = document.getElementById('notifMarkReadBtn');
    if (!menu || !bellBtn || !listEl) return;

    const endpoint = bellBtn.dataset.endpoint || '/library/notifications/';
    const SEEN_KEY = 'renote_notif_seen_ms';
    let latestMs = 0;
    let cachedItems = null;

    function getSeenMs() {
      try {
        return parseInt(localStorage.getItem(SEEN_KEY) || '0', 10) || 0;
      } catch (_e) {
        return 0;
      }
    }

    function setSeenMs(ms) {
      try {
        localStorage.setItem(SEEN_KEY, String(ms || Date.now()));
      } catch (_e) {}
      if (dot) dot.hidden = true;
    }

    const unreadBadge = document.getElementById('notifUnreadBadge');

    function kindIconSvg(kind) {
      if (kind === 'success') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
      }
      if (kind === 'running') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
      }
      if (kind === 'warning' || kind === 'error') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
      }
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 16.5l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9L12 3z"/></svg>';
    }

    function renderItems(items) {
      listEl.innerHTML = '';
      if (!items || items.length === 0) {
        if (unreadBadge) unreadBadge.hidden = true;
        const empty = document.createElement('div');
        empty.className = 'notif-empty';
        empty.textContent = 'You’re all caught up — no recent activity yet.';
        listEl.appendChild(empty);
        return;
      }
      const seenMs = getSeenMs();
      let unreadCount = 0;
      items.forEach((item) => {
        const a = document.createElement('a');
        const kind = item.kind || 'activity';
        a.className = `notif-item notif-kind-${kind}`;
        if ((item.epoch_ms || 0) > seenMs) {
          a.classList.add('is-unread');
          unreadCount += 1;
        }
        a.href = item.url || '/library/';

        const iconChip = document.createElement('span');
        iconChip.className = `notif-icon-chip notif-ind-${kind}`;
        iconChip.setAttribute('aria-hidden', 'true');
        iconChip.innerHTML = kindIconSvg(kind);

        const content = document.createElement('div');
        content.className = 'notif-content';

        const headRow = document.createElement('div');
        headRow.className = 'notif-item-head';

        const titleEl = document.createElement('div');
        titleEl.className = 'notif-item-title';
        titleEl.textContent = item.title || 'Update';

        const timeEl = document.createElement('span');
        timeEl.className = 'notif-item-time';
        timeEl.textContent = formatRelativeTime(item.epoch_ms);

        headRow.appendChild(titleEl);
        headRow.appendChild(timeEl);
        content.appendChild(headRow);

        if (item.subtitle) {
          const subRow = document.createElement('div');
          subRow.className = 'notif-item-sub';
          subRow.textContent = item.subtitle;
          content.appendChild(subRow);
        }

        a.appendChild(iconChip);
        a.appendChild(content);
        listEl.appendChild(a);
      });

      if (unreadBadge) {
        unreadBadge.textContent = String(unreadCount);
        unreadBadge.hidden = unreadCount === 0;
      }
    }

    async function loadNotifications(renderIntoMenu = false) {
      try {
        const res = await fetch(endpoint, {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.ok) return;
        cachedItems = Array.isArray(data.items) ? data.items : [];
        latestMs = Number(data.latest_ms || 0);
        const seenMs = getSeenMs();
        const hasRunning = cachedItems.some((it) => it.kind === 'running');
        if (dot) {
          dot.hidden = !(hasRunning || (latestMs > seenMs && cachedItems.length > 0));
        }
        if (renderIntoMenu || menu.classList.contains('open')) {
          renderItems(cachedItems);
        }
      } catch (_err) {
        if (renderIntoMenu) {
          listEl.innerHTML = '<div class="notif-empty">Could not load notifications right now.</div>';
        }
      }
    }

    function closeMenu() {
      if (menu.classList.contains('open')) {
        menu.classList.remove('open');
        bellBtn.setAttribute('aria-expanded', 'false');
      }
    }

    bellBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const profileMenu = document.getElementById('profileMenu');
      if (profileMenu && profileMenu.classList.contains('open')) {
        profileMenu.classList.remove('open');
        const pt = document.getElementById('profileTrigger');
        if (pt) pt.setAttribute('aria-expanded', 'false');
      }
      const isOpen = menu.classList.toggle('open');
      bellBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen) {
        if (cachedItems) renderItems(cachedItems);
        loadNotifications(true);
      }
    });

    if (markReadBtn) {
      markReadBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setSeenMs(Math.max(latestMs, Date.now()));
        listEl.querySelectorAll('.notif-item.is-unread').forEach((el) => el.classList.remove('is-unread'));
        if (unreadBadge) unreadBadge.hidden = true;
      });
    }

    document.addEventListener('click', (e) => {
      if (!menu.contains(e.target)) {
        closeMenu();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMenu();
      }
    });

    window.addEventListener('renote:import-started', () => loadNotifications(false));
    window.addEventListener('renote:import-progress', (e) => {
      const st = e.detail && e.detail.status;
      if (st === 'completed' || st === 'failed' || st === 'cancelled') {
        loadNotifications(false);
      }
    });

    loadNotifications(false);
  }

  // -------------------------------------------------------------------------
  // 8. One-Time "NEW" Badge for Titles Added Within 10 Minutes (Lists Only)
  // -------------------------------------------------------------------------
  function applyNewBadges(containerEl, scopeKey) {
    if (!containerEl) return;
    const STORAGE_KEY = `renote_seen_new_${scopeKey || 'list'}`;
    const WINDOW_SEC = 600; // 10 minutes
    const nowSec = Math.floor(Date.now() / 1000);

    let seenMap = {};
    try {
      seenMap = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
    } catch (_e) {
      seenMap = {};
    }

    // Prune stale entries (> 24h) so storage stays tiny
    Object.keys(seenMap).forEach((k) => {
      if (nowSec - (Number(seenMap[k]) || 0) > 86400) {
        delete seenMap[k];
      }
    });

    let changed = false;
    const cards = containerEl.querySelectorAll('.media-card[data-log-id]');
    cards.forEach((card) => {
      const logId = String(card.dataset.logId || '').trim();
      if (!logId || card.dataset.newChecked === '1') return;
      card.dataset.newChecked = '1';

      const logAddedTs = parseInt(card.dataset.logAdded || '0', 10) || 0;
      const fallbackTs = parseInt(card.dataset.date || '0', 10) || 0;
      const addedTs = logAddedTs || fallbackTs;
      if (!addedTs) return;

      const ageSec = nowSec - addedTs;
      if (ageSec >= -60 && ageSec <= WINDOW_SEC && !seenMap[logId]) {
        const cover = card.querySelector('.cover');
        if (cover && !cover.querySelector('.new-title-badge')) {
          const badge = document.createElement('span');
          badge.className = 'new-title-badge';
          badge.textContent = 'NEW';
          cover.appendChild(badge);
        }
        seenMap[logId] = nowSec;
        changed = true;
      }
    });

    if (changed) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seenMap));
      } catch (_e) {}
    }
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.content) return meta.content;
    const cookieMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (cookieMatch) return decodeURIComponent(cookieMatch[1]);
    const hiddenInput = document.querySelector('input[name="csrfmiddlewaretoken"]');
    return hiddenInput ? hiddenInput.value : '';
  }

  function initBackToTop() {
    const btn = document.getElementById('backToTopBtn');
    if (!btn || btn.dataset.initialized) return;
    btn.dataset.initialized = 'true';

    let isTicking = false;
    const toggleVisibility = () => {
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      btn.classList.toggle('visible', scrollY > 300);
      isTicking = false;
    };

    window.addEventListener('scroll', () => {
      if (!isTicking) {
        window.requestAnimationFrame(toggleVisibility);
        isTicking = true;
      }
    }, { passive: true });

    btn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });

    toggleVisibility();
  }

  window.ReNoteUX = {
    showToast,
    bindOnceSubmit,
    prefersReducedMotion,
    applyNewBadges,
    escapeHtml,
    getCsrfToken,
    initBackToTop,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initBackToTop();
      initCommandPalette();
      initSwipeToDismissSheets();
      initSecretModeHeader();
      initGlobalImportBar();
      initNotificationsBell();
    });
  } else {
    initBackToTop();
    initCommandPalette();
    initSwipeToDismissSheets();
    initSecretModeHeader();
    initGlobalImportBar();
    initNotificationsBell();
  }
})();
