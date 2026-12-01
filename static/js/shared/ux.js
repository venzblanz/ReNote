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

  function showToast(options) {
    const opts = typeof options === 'string' ? { message: options } : (options || {});
    const message = opts.message || '';
    if (!message) return null;

    const type = opts.type || 'info';
    const undoLabel = opts.undoLabel || 'Undo';
    const onUndo = typeof opts.onUndo === 'function' ? opts.onUndo : null;
    const duration = typeof opts.duration === 'number'
      ? opts.duration
      : (onUndo ? 6000 : 3200);

    const host = ensureToastHost();
    // Keep host tidy: cap visible toasts at 3
    while (host.children.length >= 3) {
      host.removeChild(host.firstElementChild);
    }

    const toast = document.createElement('div');
    toast.className = `renote-toast renote-toast-${type}`;

    const msgSpan = document.createElement('span');
    msgSpan.className = 'renote-toast-msg';
    msgSpan.textContent = message;
    toast.appendChild(msgSpan);

    let timerId = null;
    let dismissed = false;

    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timerId);
      toast.classList.remove('is-visible');
      if (prefersReducedMotion()) {
        toast.remove();
      } else {
        setTimeout(() => toast.remove(), 220);
      }
    }

    if (onUndo) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'renote-toast-undo';
      undoBtn.textContent = undoLabel;
      undoBtn.addEventListener('click', async () => {
        undoBtn.disabled = true;
        undoBtn.textContent = 'Undoing…';
        try {
          await onUndo();
        } finally {
          dismiss();
        }
      });
      toast.appendChild(undoBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'renote-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', dismiss);
    toast.appendChild(closeBtn);

    function startTimer() {
      clearTimeout(timerId);
      timerId = setTimeout(dismiss, duration);
    }

    toast.addEventListener('mouseenter', () => clearTimeout(timerId));
    toast.addEventListener('mouseleave', startTimer);
    toast.addEventListener('focusin', () => clearTimeout(timerId));
    toast.addEventListener('focusout', startTimer);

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

  window.ReNoteUX = {
    showToast,
    bindOnceSubmit,
    prefersReducedMotion,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initCommandPalette();
      initSwipeToDismissSheets();
    });
  } else {
    initCommandPalette();
    initSwipeToDismissSheets();
  }
})();
