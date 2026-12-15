(function () {
  'use strict';

  const searchForm = document.getElementById('searchForm');
  const searchInput = document.getElementById('searchInput');
  const mediaTypePills = document.getElementById('mediaTypePills');
  const mediaTypeSelect = document.getElementById('mediaTypeSelect');
  const genreSelect = document.getElementById('genreSelect');
  const searchGenreChipsRow = document.getElementById('searchGenreChipsRow');
  const filterToggleBtn = document.getElementById('filterToggleBtn');
  const advancedFilters = document.getElementById('advancedFilters');
  const filterActiveBadge = document.getElementById('filterActiveBadge');
  const resetFiltersBtn = document.getElementById('resetFiltersBtn');
  const applyFiltersBtn = document.getElementById('applyFiltersBtn');
  const searchSpinner = document.getElementById('searchSpinner');
  const searchClearBtn = document.getElementById('searchClearBtn');
  const resultsContainer = document.getElementById('resultsContainer');
  const toastContainer = document.getElementById('toastContainer');
  const mediaGenresDataEl = document.getElementById('mediaGenresData');
  const initialSearchStateEl = document.getElementById('initialSearchState');

  if (!searchForm || !searchInput || !resultsContainer) return;

  const VIRTUALIZE_THRESHOLD = 60;
  const OVERSCAN_ROWS = 3;
  const HYSTERESIS_MARGIN = 1;

  let mediaGenres = {};
  if (mediaGenresDataEl) {
    try {
      mediaGenres = JSON.parse(mediaGenresDataEl.textContent || '{}');
    } catch (e) {
      console.warn('Failed to parse media genres', e);
    }
  }

  const state = {
    items: [],
    seenKeys: new Set(),
    addedStates: new Map(), // key -> 'added' | 'in_library'
    query: (searchInput.value || '').trim(),
    genre: genreSelect ? genreSelect.value : 'all',
    mediaType: mediaTypeSelect ? mediaTypeSelect.value : 'anime',
    page: 0,
    hasNextPage: false,
    provider: '',
    totalCount: null,
    totalTrusted: false,
    depthLimitReached: false,
    isLoading: false,
    isLoadingMore: false,
    autoLoadPaused: false,
    generation: 0,
    renderedStart: -1,
    renderedEnd: -1,
    renderedStartRow: -1,
    renderedEndRow: -1,
    renderedTotalRows: 0,
    gridTopDoc: 0,
    lastGridWidth: 0,
    colCount: 4,
    colGap: 20,
    rowHeight: 460,
    rowGap: 20,
    isMeasured: false,
  };

  const mountedCards = new Map(); // index -> HTMLElement
  const mountedRows = new Map(); // rowIndex -> HTMLElement
  let debounceTimer = null;
  let activeAbortController = null;
  let appendAbortController = null;
  let gridEl = null;
  let footerEl = null;
  let statusTextEl = null;
  let pageControlsEl = null;
  let loadMoreBtnEl = null;
  let endNoticeEl = null;
  let inlineErrorEl = null;
  let sentinelEl = null;
  let sentinelObserver = null;
  let resizeObserver = null;
  let scrollRafId = null;

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.content) return meta.content;

    const cookieMatch = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (cookieMatch) return decodeURIComponent(cookieMatch[1]);

    const hiddenInput = document.querySelector('input[name="csrfmiddlewaretoken"]');
    if (hiddenInput) return hiddenInput.value;

    return '';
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

  function truncateWords(text, count = 25) {
    if (!text) return 'No description available.';
    const words = String(text).trim().split(/\s+/);
    if (words.length <= count) return text;
    return words.slice(0, count).join(' ') + '…';
  }

  function capitalize(str) {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function safeImageUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed || /[\s"'<>()`\\]/.test(trimmed)) return '';
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }

  function getItemKey(item) {
    const mtype = String(item.media_type || state.mediaType || 'anime').toLowerCase();
    const extId = String(item.external_id || '').trim();
    const fallbackTitle = String(item.media_title || '').trim().toLowerCase();
    return `${mtype}:${extId || fallbackTitle}`;
  }

  function showToast(message, type = 'success') {
    if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
      window.ReNoteUX.showToast({ key: 'add-title', message, type });
      return;
    }
    if (!toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    const icon = type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ';
    toast.innerHTML = `
      <span class="toast-icon">${icon}</span>
      <span class="toast-msg">${escapeHtml(message)}</span>
    `;

    toastContainer.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.add('visible');
    });

    setTimeout(() => {
      toast.classList.remove('visible');
      toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    }, 3500);
  }

  function renderSkeleton() {
    return `
      <div class="results-grid">
        ${[1, 2, 3, 4, 5, 6].map(() => `
          <div class="result-card skeleton-card">
            <div class="skeleton-cover"></div>
            <div class="card-body">
              <div class="skeleton-line line-title"></div>
              <div class="skeleton-line line-meta"></div>
              <div class="skeleton-line line-desc"></div>
              <div class="skeleton-btn"></div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function buildCardElement(item, index, csrfToken, disableAnim = false) {
    const key = getItemKey(item);
    const title = item.media_title || 'Untitled';
    const escapedTitle = escapeHtml(title);
    const mediaType = item.media_type || state.mediaType || 'anime';
    const year = item.media_year
      ? `<span class="card-year">${escapeHtml(item.media_year)}</span>`
      : '';
    const rating = item.media_rate
      ? `<span class="card-rating">★ ${escapeHtml(item.media_rate)}</span>`
      : '';
    const desc = escapeHtml(truncateWords(item.media_description, 25));
    const safeImg = safeImageUrl(item.media_image);

    const coverHtml = safeImg
      ? `<img src="${escapeHtml(safeImg)}" alt="${escapedTitle}" loading="lazy" decoding="async" width="230" height="345">`
      : `<div class="cover-placeholder">${escapedTitle}</div>`;

    const genreInputs = (item.genre || [])
      .map((g) => `<input type="hidden" name="genre" value="${escapeHtml(g)}">`)
      .join('\n');

    const addedState = state.addedStates.get(key);
    let btnHtml = '<button type="submit" class="btn-add">Add to library</button>';
    if (addedState === 'added') {
      btnHtml = '<button type="submit" class="btn-add btn-added" disabled><span>✓</span> Added</button>';
    } else if (addedState === 'in_library') {
      btnHtml = '<button type="submit" class="btn-add btn-added btn-in-library" disabled><span>✓</span> In library</button>';
    }

    const card = document.createElement('div');
    card.className = 'result-card';
    card.dataset.itemIndex = String(index);
    card.dataset.itemKey = key;
    if (disableAnim) {
      card.style.animation = 'none';
    }

    card.innerHTML = `
      <div class="cover" data-type="${escapeHtml(mediaType)}" title="View details for ${escapedTitle}">
        ${coverHtml}
      </div>
      <div class="card-body">
        <h3 class="card-title">
          <a href="#preview" class="card-title-link js-preview-trigger" title="View details for ${escapedTitle}">${escapedTitle}</a>
        </h3>
        <div class="card-meta">
          ${year}
          ${rating}
        </div>
        <p class="card-desc">${desc}</p>
        <form method="post" action="/library/save/" class="add-form">
          <input type="hidden" name="csrfmiddlewaretoken" value="${escapeHtml(csrfToken)}">
          <input type="hidden" name="external_id" value="${escapeHtml(item.external_id || '')}">
          <input type="hidden" name="media_type" value="${escapeHtml(mediaType)}">
          <input type="hidden" name="media_title" value="${escapedTitle}">
          <input type="hidden" name="media_description" value="${escapeHtml(item.media_description || '')}">
          <input type="hidden" name="media_image" value="${escapeHtml(safeImg)}">
          <input type="hidden" name="media_release_date" value="${escapeHtml(item.media_release_date || '')}">
          <input type="hidden" name="media_rate" value="${escapeHtml(item.media_rate || '')}">
          ${genreInputs}
          ${btnHtml}
        </form>
      </div>
    `;
    return card;
  }

  function disconnectObservers() {
    if (sentinelObserver) {
      sentinelObserver.disconnect();
      sentinelObserver = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    mountedRows.clear();
    mountedCards.clear();
    state.renderedStart = -1;
    state.renderedEnd = -1;
    state.renderedStartRow = -1;
    state.renderedEndRow = -1;
    state.renderedTotalRows = 0;
    state.isMeasured = false;
    state.gridTopDoc = 0;
    gridEl = null;
    footerEl = null;
    statusTextEl = null;
    pageControlsEl = null;
    loadMoreBtnEl = null;
    endNoticeEl = null;
    inlineErrorEl = null;
    sentinelEl = null;
  }

  function ensureShellMounted() {
    if (gridEl && gridEl.isConnected && footerEl && footerEl.isConnected) {
      return;
    }

    disconnectObservers();
    resultsContainer.innerHTML = '';

    gridEl = document.createElement('div');
    gridEl.className = 'results-grid';
    gridEl.id = 'catalogResultsGrid';

    footerEl = document.createElement('div');
    footerEl.className = 'catalog-results-footer renote-pagination-bar';
    footerEl.id = 'catalogResultsFooter';

    statusTextEl = document.createElement('p');
    statusTextEl.className = 'catalog-status-text library-count-summary';
    statusTextEl.id = 'catalogStatusText';

    inlineErrorEl = document.createElement('div');
    inlineErrorEl.className = 'catalog-error-inline';
    inlineErrorEl.id = 'catalogInlineError';
    inlineErrorEl.hidden = true;

    pageControlsEl = document.createElement('nav');
    pageControlsEl.className = 'renote-page-controls';
    pageControlsEl.id = 'catalogPageControls';
    pageControlsEl.setAttribute('aria-label', 'Search results pagination');

    footerEl.appendChild(statusTextEl);
    footerEl.appendChild(inlineErrorEl);
    footerEl.appendChild(pageControlsEl);

    resultsContainer.appendChild(gridEl);
    resultsContainer.appendChild(footerEl);

    if ('ResizeObserver' in window) {
      state.lastGridWidth = gridEl.clientWidth || 0;
      resizeObserver = new ResizeObserver((entries) => {
        const w = entries[0] ? Math.round(entries[0].contentRect.width) : (gridEl ? gridEl.clientWidth : 0);
        if (w > 0 && w !== state.lastGridWidth) {
          state.lastGridWidth = w;
          if (state.items.length > VIRTUALIZE_THRESHOLD) {
            scheduleVirtualRender(true);
          }
        }
      });
      resizeObserver.observe(gridEl);
    }
  }

  function computeCatalogTotalPages() {
    if (state.totalTrusted && typeof state.totalCount === 'number' && state.totalCount > 0) {
      const perPage = Math.max(1, state.items.length || 20);
      return Math.max(state.page || 1, Math.ceil(state.totalCount / perPage));
    }
    return null;
  }

  function buildCatalogPageWindow(curr, knownTotal, hasNext) {
    if (knownTotal && knownTotal <= 7) {
      return Array.from({ length: knownTotal }, (_, i) => i + 1);
    }
    if (knownTotal) {
      const pages = [1];
      const winStart = Math.max(2, curr - 1);
      const winEnd = Math.min(knownTotal - 1, curr + 1);
      if (winStart > 2) pages.push('…');
      for (let p = winStart; p <= winEnd; p++) pages.push(p);
      if (winEnd < knownTotal - 1) pages.push('…');
      pages.push(knownTotal);
      return pages;
    }
    // Unknown total (e.g., AniList where total is unreliable): show 1 ... curr-1, curr, curr+1..curr+2
    const pages = [];
    if (curr <= 4) {
      const end = hasNext ? curr + 2 : curr;
      for (let p = 1; p <= end; p++) pages.push(p);
    } else {
      pages.push(1, '…', curr - 1, curr);
      if (hasNext) pages.push(curr + 1, curr + 2);
    }
    return pages;
  }

  function updateFooterUI(errorMsg = null) {
    if (!footerEl) return;

    const count = state.items.length;
    footerEl.hidden = count === 0;
    if (count === 0) return;

    const currPage = Math.max(1, state.page || 1);
    const knownTotal = computeCatalogTotalPages();
    const noun = count === 1 ? 'title' : 'titles';

    if (statusTextEl) {
      if (knownTotal) {
        statusTextEl.textContent = `Page ${currPage} of ${knownTotal.toLocaleString()} · ${count} ${noun} on this page (${state.totalCount.toLocaleString()} total)`;
      } else if (!state.hasNextPage) {
        statusTextEl.textContent = `Page ${currPage} (last page) · ${count} ${noun} shown`;
      } else {
        statusTextEl.textContent = `Page ${currPage} · ${count} ${noun} shown`;
      }
    }

    if (inlineErrorEl) {
      if (errorMsg) {
        inlineErrorEl.hidden = false;
        inlineErrorEl.innerHTML = `
          <span>${escapeHtml(errorMsg)}</span>
          <button type="button" class="btn-retry-inline" id="retryNextPageBtn">Retry</button>
        `;
        const retryBtn = document.getElementById('retryNextPageBtn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => {
            updateFooterUI(null);
            goToCatalogPage(currPage);
          });
        }
      } else {
        inlineErrorEl.hidden = true;
        inlineErrorEl.innerHTML = '';
      }
    }

    if (pageControlsEl) {
      pageControlsEl.innerHTML = '';
      const makeBtn = (label, targetPage, { disabled = false, current = false, ariaLabel = '' } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `renote-page-btn${current ? ' is-current' : ''}`;
        btn.textContent = label;
        if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
        if (current) btn.setAttribute('aria-current', 'page');
        btn.disabled = disabled || state.isLoadingMore;
        if (!disabled && !current) {
          btn.addEventListener('click', () => goToCatalogPage(targetPage));
        }
        return btn;
      };

      pageControlsEl.appendChild(makeBtn('«', 1, { disabled: currPage <= 1, ariaLabel: 'First page' }));
      pageControlsEl.appendChild(makeBtn('Prev', currPage - 1, { disabled: currPage <= 1, ariaLabel: 'Previous page' }));

      buildCatalogPageWindow(currPage, knownTotal, state.hasNextPage).forEach((entry) => {
        if (entry === '…') {
          const ell = document.createElement('span');
          ell.className = 'renote-page-ellipsis';
          ell.textContent = '…';
          pageControlsEl.appendChild(ell);
        } else {
          pageControlsEl.appendChild(makeBtn(String(entry), entry, { current: entry === currPage, ariaLabel: `Page ${entry}` }));
        }
      });

      pageControlsEl.appendChild(makeBtn('Next', currPage + 1, { disabled: !state.hasNextPage, ariaLabel: 'Next page' }));
      if (knownTotal) {
        pageControlsEl.appendChild(makeBtn('»', knownTotal, { disabled: currPage >= knownTotal, ariaLabel: 'Last page' }));
      }

      const jumpForm = document.createElement('form');
      jumpForm.className = 'renote-page-jump';
      jumpForm.setAttribute('aria-label', 'Jump to page');
      const lbl = document.createElement('span');
      lbl.textContent = 'Go to';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.max = String(knownTotal || 500);
      input.value = String(currPage);
      input.setAttribute('aria-label', 'Page number');
      const goBtn = document.createElement('button');
      goBtn.type = 'submit';
      goBtn.textContent = 'Go';
      jumpForm.appendChild(lbl);
      jumpForm.appendChild(input);
      jumpForm.appendChild(goBtn);
      jumpForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const maxP = knownTotal || 500;
        const val = Math.max(1, Math.min(maxP, parseInt(input.value, 10) || 1));
        if (val !== currPage) {
          goToCatalogPage(val);
        }
      });
      pageControlsEl.appendChild(jumpForm);
    }
  }

  function measureGridGeometry() {
    if (!gridEl || !gridEl.isConnected || state.items.length === 0) return;

    gridEl.classList.remove('is-virtualized');
    gridEl.style.height = '';

    let sampleCard = null;
    for (const child of gridEl.children) {
      if (child.classList.contains('result-card') && !child.classList.contains('skeleton-card')) {
        sampleCard = child;
        break;
      }
    }
    let tempSeed = null;
    if (!sampleCard) {
      tempSeed = buildCardElement(state.items[0], 0, getCsrfToken(), true);
      gridEl.appendChild(tempSeed);
      sampleCard = tempSeed;
    }

    const gridRect = gridEl.getBoundingClientRect();
    state.gridTopDoc = gridRect.top + (window.scrollY || window.pageYOffset || 0);
    state.lastGridWidth = Math.round(gridRect.width) || state.lastGridWidth;

    const style = window.getComputedStyle(gridEl);
    const cols = (style.gridTemplateColumns || '')
      .split(' ')
      .map((s) => s.trim())
      .filter(Boolean).length;
    if (cols > 0) {
      state.colCount = cols;
    }

    const colGap = parseFloat(style.columnGap || style.gap || '20');
    if (Number.isFinite(colGap) && colGap >= 0) {
      state.colGap = colGap;
    }

    const rowGap = parseFloat(style.rowGap || style.gap || '20');
    if (Number.isFinite(rowGap) && rowGap >= 0) {
      state.rowGap = rowGap;
    }

    if (sampleCard) {
      const h = sampleCard.getBoundingClientRect().height;
      if (Number.isFinite(h) && h > 180) {
        state.rowHeight = h;
      }
    }

    if (tempSeed) {
      tempSeed.remove();
    }
    state.isMeasured = true;
  }

  function clearMountedCards() {
    for (const rowEl of mountedRows.values()) {
      rowEl.remove();
    }
    mountedRows.clear();
    for (const card of mountedCards.values()) {
      card.remove();
    }
    mountedCards.clear();
    state.renderedStart = -1;
    state.renderedEnd = -1;
    state.renderedStartRow = -1;
    state.renderedEndRow = -1;
    state.renderedTotalRows = 0;
    state.isMeasured = false;
    if (gridEl) {
      gridEl.textContent = '';
      gridEl.classList.remove('is-virtualized');
      gridEl.style.height = '';
    }
  }

  function renderResultsWindow(forceMeasure = false) {
    if (!gridEl || !gridEl.isConnected) return;
    const total = state.items.length;
    const csrfToken = getCsrfToken();

    if (total === 0) return;

    if (total <= VIRTUALIZE_THRESHOLD) {
      if (
        gridEl.classList.contains('is-virtualized') ||
        mountedRows.size > 0 ||
        mountedCards.size > total ||
        state.renderedStart > 0
      ) {
        clearMountedCards();
      }

      const frag = document.createDocumentFragment();
      for (let i = 0; i < total; i++) {
        if (!mountedCards.has(i)) {
          const card = buildCardElement(state.items[i], i, csrfToken, i < state.renderedEnd);
          mountedCards.set(i, card);
          frag.appendChild(card);
        }
      }
      if (frag.childNodes.length > 0) {
        gridEl.appendChild(frag);
      }
      state.renderedStart = 0;
      state.renderedEnd = total;
      state.renderedStartRow = -1;
      state.renderedEndRow = -1;
      state.renderedTotalRows = 0;
      return;
    }

    const enteringVirtualized = !gridEl.classList.contains('is-virtualized');
    const needsMeasure = forceMeasure || enteringVirtualized || !state.isMeasured || state.gridTopDoc === 0;
    if (needsMeasure) {
      clearMountedCards();
      measureGridGeometry();
    }

    gridEl.classList.add('is-virtualized');

    const cols = Math.max(1, state.colCount);
    const totalRows = Math.ceil(total / cols);
    const stride = state.rowHeight + state.rowGap;
    const totalHeight = Math.max(0, totalRows * state.rowHeight + Math.max(0, totalRows - 1) * state.rowGap);

    if (needsMeasure || totalRows !== state.renderedTotalRows || !gridEl.style.height) {
      gridEl.style.height = `${Math.round(totalHeight)}px`;
    }

    const scrollY = window.scrollY || window.pageYOffset || 0;
    const viewportHeight = window.innerHeight || 800;
    const visibleTopPx = Math.max(0, scrollY - state.gridTopDoc);
    const visibleBottomPx = Math.max(0, scrollY + viewportHeight - state.gridTopDoc);

    const visibleStartRow = Math.max(0, Math.floor(visibleTopPx / stride));
    const visibleEndRow = Math.min(totalRows, Math.ceil(visibleBottomPx / stride));

    // Preserve focused card's row during keyboard Tab navigation
    const activeCard = document.activeElement && document.activeElement.closest
      ? document.activeElement.closest('.result-card[data-item-index]')
      : null;
    let focusedRow = -1;
    if (activeCard && gridEl.contains(activeCard)) {
      const activeIdx = parseInt(activeCard.dataset.itemIndex || '-1', 10);
      if (activeIdx >= 0 && activeIdx < total) {
        focusedRow = Math.floor(activeIdx / cols);
      }
    }
    const activeOutsideMounted = focusedRow >= 0 && !mountedRows.has(focusedRow);

    if (
      !needsMeasure &&
      !activeOutsideMounted &&
      state.renderedTotalRows === totalRows &&
      state.renderedStartRow >= 0 &&
      visibleStartRow >= (state.renderedStartRow === 0 ? 0 : state.renderedStartRow + HYSTERESIS_MARGIN) &&
      visibleEndRow <= (state.renderedEndRow === totalRows ? totalRows : state.renderedEndRow - HYSTERESIS_MARGIN)
    ) {
      return;
    }

    let startRow = Math.max(0, visibleStartRow - OVERSCAN_ROWS);
    let endRow = Math.min(totalRows, visibleEndRow + OVERSCAN_ROWS);

    if (endRow <= startRow) {
      endRow = Math.min(totalRows, startRow + OVERSCAN_ROWS * 2 + 1);
    }

    const startIdx = startRow * cols;
    const endIdx = Math.min(total, endRow * cols);

    if (!needsMeasure && state.renderedTotalRows === totalRows && startIdx === state.renderedStart && endIdx === state.renderedEnd) {
      return;
    }

    // Remove out-of-window rows while keeping focused row alive
    for (const [r, rowEl] of mountedRows.entries()) {
      if (r < startRow || r >= endRow) {
        if (r === focusedRow) continue;
        for (const card of rowEl.children) {
          const idx = parseInt(card.dataset.itemIndex || '-1', 10);
          if (idx >= 0) mountedCards.delete(idx);
        }
        rowEl.remove();
        mountedRows.delete(r);
      }
    }

    let anchor = null;
    if (focusedRow >= endRow && mountedRows.has(focusedRow)) {
      anchor = mountedRows.get(focusedRow);
    }

    // Incrementally mount missing rows (or extend partial last row) in ascending DOM order
    for (let r = endRow - 1; r >= startRow; r--) {
      const rowFirstIdx = r * cols;
      const rowLastIdx = Math.min(total, (r + 1) * cols);
      let rowEl = mountedRows.get(r);
      if (!rowEl) {
        rowEl = document.createElement('div');
        rowEl.className = 'results-virtual-row';
        rowEl.dataset.rowIndex = String(r);
        rowEl.style.transform = `translateY(${Math.round(r * stride)}px)`;
        rowEl.style.height = `${Math.round(state.rowHeight)}px`;
        rowEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        rowEl.style.columnGap = `${state.colGap}px`;
        const rowFrag = document.createDocumentFragment();
        for (let idx = rowFirstIdx; idx < rowLastIdx; idx++) {
          const card = buildCardElement(state.items[idx], idx, csrfToken, true);
          mountedCards.set(idx, card);
          rowFrag.appendChild(card);
        }
        rowEl.appendChild(rowFrag);
        mountedRows.set(r, rowEl);
        gridEl.insertBefore(rowEl, anchor);
      } else {
        const expectedCount = rowLastIdx - rowFirstIdx;
        if (rowEl.childElementCount < expectedCount) {
          for (let idx = rowFirstIdx + rowEl.childElementCount; idx < rowLastIdx; idx++) {
            const card = buildCardElement(state.items[idx], idx, csrfToken, true);
            mountedCards.set(idx, card);
            rowEl.appendChild(card);
          }
        }
      }
      anchor = rowEl;
    }

    state.renderedStart = startIdx;
    state.renderedEnd = endIdx;
    state.renderedStartRow = startRow;
    state.renderedEndRow = endRow;
    state.renderedTotalRows = totalRows;
  }

  function scheduleVirtualRender(forceMeasure = false) {
    if (scrollRafId !== null) return;
    scrollRafId = window.requestAnimationFrame(() => {
      scrollRafId = null;
      renderResultsWindow(forceMeasure);
    });
  }

  function appendUniqueItems(rawItems) {
    let addedCount = 0;
    for (const item of rawItems || []) {
      const key = getItemKey(item);
      if (state.seenKeys.has(key)) continue;
      state.seenKeys.add(key);
      state.items.push(item);
      addedCount++;
    }
    return addedCount;
  }

  function syncMediaTypePills(mediaType) {
    if (!mediaTypePills) return;
    mediaTypePills.querySelectorAll('.watchlist-status-btn').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.mediaType || '').toLowerCase() === (mediaType || 'anime').toLowerCase());
    });
  }

  function syncFilterBadge(genre) {
    const clean = (genre || 'all').trim().toLowerCase();
    const isActive = Boolean(clean && clean !== 'all');
    if (filterActiveBadge) {
      filterActiveBadge.hidden = !isActive;
    }
    if (filterToggleBtn) {
      const isExpanded = Boolean(advancedFilters && advancedFilters.classList.contains('show'));
      filterToggleBtn.classList.toggle('has-filters', isActive);
      filterToggleBtn.classList.toggle('active', isExpanded);
    }
  }

  function updateGenreOptions(mediaType, selectedGenre = 'all') {
    const genresList = mediaGenres[mediaType] || mediaGenres['anime'] || [];

    if (genreSelect) {
      genreSelect.innerHTML = '<option value="all">All Genres</option>';
      genresList.forEach((g) => {
        const opt = document.createElement('option');
        opt.value = g;
        opt.textContent = g;
        if (g.toLowerCase() === (selectedGenre || '').toLowerCase()) {
          opt.selected = true;
        }
        genreSelect.appendChild(opt);
      });
      if (selectedGenre && selectedGenre.toLowerCase() !== 'all') {
        genreSelect.value = selectedGenre;
      }
    }

    if (searchGenreChipsRow) {
      searchGenreChipsRow.innerHTML = `<button type="button" class="watchlist-genre-btn ${!selectedGenre || selectedGenre.toLowerCase() === 'all' ? 'active' : ''}" data-genre="all">All</button>`;
      genresList.forEach((g) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `watchlist-genre-btn ${selectedGenre && selectedGenre.toLowerCase() === g.toLowerCase() ? 'active' : ''}`;
        btn.dataset.genre = g;
        btn.textContent = g;
        searchGenreChipsRow.appendChild(btn);
      });
    }

    syncFilterBadge(selectedGenre);
  }

  function updateUrl(query, mediaType, genre, push = false, page = 1) {
    const url = new URL(window.location.href);
    if (query) {
      url.searchParams.set('q', query);
    } else {
      url.searchParams.delete('q');
    }
    url.searchParams.set('media_type', mediaType);

    if (genre && genre.toLowerCase() !== 'all') {
      url.searchParams.set('genre', genre);
    } else {
      url.searchParams.delete('genre');
    }

    if (page && page > 1 && (query || (genre && genre.toLowerCase() !== 'all'))) {
      url.searchParams.set('page', String(page));
    } else {
      url.searchParams.delete('page');
    }

    if (push) {
      window.history.pushState({ q: query, media_type: mediaType, genre: genre, page: page }, '', url.toString());
    } else {
      window.history.replaceState({ q: query, media_type: mediaType, genre: genre, page: page }, '', url.toString());
    }
  }

  async function fetchCatalogPage({ query, mediaType, genre, page, provider, signal }) {
    const cleanGenre = (genre || 'all').trim();
    const isGenreActive = cleanGenre && cleanGenre.toLowerCase() !== 'all';
    const params = new URLSearchParams();
    params.set('media_type', mediaType);
    if (query) params.set('q', query);
    if (isGenreActive) params.set('genre', cleanGenre);
    if (page > 1) params.set('page', String(page));
    if (provider && page > 1) params.set('provider', provider);
    params.set('format', 'json');

    const baseAction = searchForm.getAttribute('action') || '/library/add/';
    const res = await fetch(`${baseAction}?${params.toString()}`, {
      signal,
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json',
      },
    });

    if (res.status === 429) {
      const payload = await res.json().catch(() => ({}));
      const err = new Error(payload.error || 'Too many requests. Please wait a moment and retry.');
      err.isRateLimit = true;
      throw err;
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    return res.json();
  }

  async function performSearch(query, mediaType, genre = 'all', options = { pushUrl: false }) {
    const cleanQuery = (query || '').trim();
    const cleanGenre = (genre || 'all').trim();
    const isGenreActive = cleanGenre && cleanGenre.toLowerCase() !== 'all';

    if (!cleanQuery && !isGenreActive) {
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      if (appendAbortController) {
        appendAbortController.abort();
        appendAbortController = null;
      }
      disconnectObservers();
      state.generation++;
      state.items = [];
      state.seenKeys.clear();
      state.page = 0;
      state.hasNextPage = false;
      state.provider = '';
      state.totalCount = null;
      state.totalTrusted = false;
      state.depthLimitReached = false;
      state.isLoading = false;
      state.isLoadingMore = false;
      state.autoLoadPaused = false;
      state.renderedStart = -1;
      state.renderedEnd = -1;
      state.query = '';
      state.mediaType = mediaType;
      state.genre = 'all';

      if (searchSpinner) searchSpinner.hidden = true;
      if (searchClearBtn) searchClearBtn.hidden = true;
      const suggestedShelfEl = document.getElementById('suggestedShelf');
      if (suggestedShelfEl) suggestedShelfEl.hidden = false;
      resultsContainer.innerHTML =
        '<p class="empty-state">Pick a media type and search by title, or pick a genre above to explore titles.</p>';
      updateUrl('', mediaType, 'all', options.pushUrl);
      return;
    }

    const suggestedShelfActiveEl = document.getElementById('suggestedShelf');
    if (suggestedShelfActiveEl) suggestedShelfActiveEl.hidden = true;

    if (searchClearBtn) {
      searchClearBtn.hidden = !cleanQuery;
    }

    if (
      cleanQuery === state.query &&
      mediaType === state.mediaType &&
      cleanGenre.toLowerCase() === (state.genre || 'all').toLowerCase() &&
      !options.force
    ) {
      return;
    }

    if (activeAbortController) activeAbortController.abort();
    if (appendAbortController) appendAbortController.abort();
    activeAbortController = new AbortController();
    appendAbortController = null;

    state.generation++;
    const gen = state.generation;
    state.query = cleanQuery;
    state.mediaType = mediaType;
    state.genre = cleanGenre;
    state.items = [];
    state.seenKeys.clear();
    state.page = 0;
    state.hasNextPage = false;
    state.provider = '';
    state.totalCount = null;
    state.totalTrusted = false;
    state.depthLimitReached = false;
    state.isLoading = true;
    state.isLoadingMore = false;
    state.autoLoadPaused = false;
    state.renderedStart = -1;
    state.renderedEnd = -1;

    disconnectObservers();
    if (searchSpinner) searchSpinner.hidden = false;
    resultsContainer.innerHTML = renderSkeleton();
    updateUrl(cleanQuery, mediaType, cleanGenre, options.pushUrl);

    try {
      const data = await fetchCatalogPage({
        query: cleanQuery,
        mediaType,
        genre: cleanGenre,
        page: 1,
        provider: '',
        signal: activeAbortController.signal,
      });

      if (gen !== state.generation) return;

      if (data.error && (!data.results || data.results.length === 0)) {
        resultsContainer.innerHTML = `
          <div class="flash-message error" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <span>${escapeHtml(data.error)}</span>
            <button type="button" class="btn-retry-inline" id="retrySearchBtn">Retry</button>
          </div>
        `;
        const retryBtn = document.getElementById('retrySearchBtn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => {
            performSearch(cleanQuery, mediaType, cleanGenre, { pushUrl: false, force: true });
          });
        }
        return;
      }

      appendUniqueItems(data.results || []);
      state.page = data.page || 1;
      state.hasNextPage = Boolean(data.has_next_page);
      state.provider = data.provider || '';
      state.totalCount = typeof data.total_count === 'number' ? data.total_count : null;
      state.totalTrusted = Boolean(data.total_trusted);
      state.depthLimitReached = Boolean(data.depth_limit_reached);

      if (state.items.length === 0) {
        const filterDesc = [
          cleanQuery ? `"${cleanQuery}"` : '',
          isGenreActive ? `in genre ${cleanGenre}` : '',
          `in ${capitalize(mediaType)}`,
        ]
          .filter(Boolean)
          .join(' ');
        resultsContainer.innerHTML = `
          <p class="empty-state">No results found for ${escapeHtml(filterDesc)}. Try a different search term or genre.</p>
        `;
        return;
      }

      ensureShellMounted();
      renderResultsWindow(true);
      updateFooterUI(data.error || null);
    } catch (err) {
      if (err.name === 'AbortError' || gen !== state.generation) return;
      console.error('Search error:', err);
      const errMsg = err.isRateLimit
        ? err.message
        : "Couldn't reach the search service right now. Try again in a moment.";
      resultsContainer.innerHTML = `
        <div class="flash-message error" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <span>${escapeHtml(errMsg)}</span>
          <button type="button" class="btn-retry-inline" id="retrySearchBtn">Retry</button>
        </div>
      `;
      const retryBtn = document.getElementById('retrySearchBtn');
      if (retryBtn) {
        retryBtn.addEventListener('click', () => {
          performSearch(cleanQuery, mediaType, cleanGenre, { pushUrl: false, force: true });
        });
      }
    } finally {
      if (gen === state.generation) {
        state.isLoading = false;
        if (searchSpinner) searchSpinner.hidden = true;
      }
    }
  }

  async function goToCatalogPage(targetPage) {
    const pageNum = Math.max(1, Math.min(500, parseInt(targetPage, 10) || 1));
    if (state.isLoading || state.isLoadingMore) return;

    const gen = state.generation;
    state.isLoadingMore = true;
    if (searchSpinner) searchSpinner.hidden = false;
    updateFooterUI(null);

    if (appendAbortController) appendAbortController.abort();
    appendAbortController = new AbortController();

    try {
      const data = await fetchCatalogPage({
        query: state.query,
        mediaType: state.mediaType,
        genre: state.genre,
        page: pageNum,
        provider: state.provider,
        signal: appendAbortController.signal,
      });

      if (gen !== state.generation) return;

      if (data.error && (!data.results || data.results.length === 0)) {
        state.isLoadingMore = false;
        updateFooterUI(data.error);
        return;
      }

      state.items = [];
      state.seenKeys.clear();
      clearMountedCards();
      appendUniqueItems(data.results || []);
      state.page = data.page || pageNum;
      state.hasNextPage = Boolean(data.has_next_page);
      if (data.provider) state.provider = data.provider;
      state.depthLimitReached = Boolean(data.depth_limit_reached);
      if (data.total_trusted && typeof data.total_count === 'number') {
        state.totalCount = data.total_count;
        state.totalTrusted = true;
      }

      state.isLoadingMore = false;
      updateUrl(state.query, state.mediaType, state.genre, true, state.page);

      if (state.items.length === 0) {
        updateFooterUI(`No titles found on page ${pageNum}. Try an earlier page.`);
        return;
      }

      ensureShellMounted();
      renderResultsWindow(true);
      updateFooterUI(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err.name === 'AbortError' || gen !== state.generation) return;
      console.error('Pagination error:', err);
      state.isLoadingMore = false;
      const errMsg = err.isRateLimit
        ? err.message
        : `Could not load page ${pageNum} right now.`;
      updateFooterUI(errMsg);
    } finally {
      appendAbortController = null;
      if (gen === state.generation && searchSpinner) {
        searchSpinner.hidden = true;
      }
    }
  }

  function hydrateInitialState() {
    if (!initialSearchStateEl) return;
    let payload = null;
    try {
      payload = JSON.parse(initialSearchStateEl.textContent || 'null');
    } catch (e) {
      return;
    }
    if (!payload || (!payload.query && !payload.genre)) return;

    state.query = (payload.query || '').trim();
    state.mediaType = payload.media_type || state.mediaType;
    state.genre = payload.genre || 'all';

    if (!payload.results || payload.results.length === 0) {
      state.page = payload.page || 1;
      state.hasNextPage = false;
      state.provider = payload.provider || '';
      return;
    }

    appendUniqueItems(payload.results);
    state.page = payload.page || 1;
    state.hasNextPage = Boolean(payload.has_next_page);
    state.provider = payload.provider || '';
    state.totalCount = typeof payload.total_count === 'number' ? payload.total_count : null;
    state.totalTrusted = Boolean(payload.total_trusted);
    state.depthLimitReached = Boolean(payload.depth_limit_reached);

    ensureShellMounted();
    renderResultsWindow(true);
    updateFooterUI(payload.error || null);
  }

  window.addEventListener('scroll', () => {
    if (state.items.length > VIRTUALIZE_THRESHOLD) {
      scheduleVirtualRender(false);
    }
  }, { passive: true });

  window.addEventListener('resize', () => {
    if (state.items.length > VIRTUALIZE_THRESHOLD) {
      scheduleVirtualRender(true);
    }
  }, { passive: true });

  searchInput.addEventListener('input', () => {
    const query = searchInput.value.trim();
    const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
    const genre = genreSelect ? genreSelect.value : 'all';

    if (searchClearBtn) {
      searchClearBtn.hidden = !query;
    }

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      performSearch(query, mediaType, genre, { pushUrl: false });
    }, 350);
  });

  if (filterToggleBtn && advancedFilters) {
    filterToggleBtn.addEventListener('click', () => {
      const isShowing = advancedFilters.classList.toggle('show');
      filterToggleBtn.setAttribute('aria-expanded', isShowing ? 'true' : 'false');
      syncFilterBadge(genreSelect ? genreSelect.value : 'all');
    });
  }

  if (mediaTypePills) {
    mediaTypePills.addEventListener('click', (e) => {
      const btn = e.target.closest('.watchlist-status-btn[data-media-type]');
      if (!btn) return;
      const mediaType = btn.dataset.mediaType || 'anime';
      if (mediaTypeSelect) mediaTypeSelect.value = mediaType;
      syncMediaTypePills(mediaType);
      updateGenreOptions(mediaType, 'all');
      const query = searchInput.value.trim();
      performSearch(query, mediaType, 'all', { pushUrl: true, force: true });
    });
  }

  if (mediaTypeSelect) {
    mediaTypeSelect.addEventListener('change', () => {
      const mediaType = mediaTypeSelect.value;
      syncMediaTypePills(mediaType);
      updateGenreOptions(mediaType, 'all');
      const query = searchInput.value.trim();
      performSearch(query, mediaType, 'all', { pushUrl: true, force: true });
    });
  }

  if (genreSelect) {
    genreSelect.addEventListener('change', () => {
      const genre = genreSelect.value;
      if (searchGenreChipsRow) {
        searchGenreChipsRow.querySelectorAll('.watchlist-genre-btn').forEach((c) => {
          c.classList.toggle('active', (c.dataset.genre || '').toLowerCase() === genre.toLowerCase());
        });
      }
      syncFilterBadge(genre);
      const query = searchInput.value.trim();
      const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
      performSearch(query, mediaType, genre, { pushUrl: true, force: true });
    });
  }

  if (searchGenreChipsRow) {
    searchGenreChipsRow.addEventListener('click', (e) => {
      const chip = e.target.closest('.watchlist-genre-btn');
      if (!chip) return;
      const rawGenre = chip.dataset.genre || 'all';
      const currentGenre = genreSelect ? genreSelect.value : 'all';
      const genre = (rawGenre.toLowerCase() !== 'all' && rawGenre.toLowerCase() === currentGenre.toLowerCase())
        ? 'all'
        : rawGenre;

      if (genreSelect) {
        genreSelect.value = genre;
      }
      searchGenreChipsRow.querySelectorAll('.watchlist-genre-btn').forEach((c) => {
        c.classList.toggle('active', (c.dataset.genre || '').toLowerCase() === genre.toLowerCase());
      });
      syncFilterBadge(genre);

      const query = searchInput.value.trim();
      const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
      performSearch(query, mediaType, genre, { pushUrl: true, force: true });
    });
  }

  if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener('click', () => {
      searchInput.value = '';
      if (searchClearBtn) searchClearBtn.hidden = true;
      if (mediaTypeSelect) mediaTypeSelect.value = 'anime';
      syncMediaTypePills('anime');
      updateGenreOptions('anime', 'all');
      performSearch('', 'anime', 'all', { pushUrl: true, force: true });
    });
  }

  if (applyFiltersBtn) {
    applyFiltersBtn.addEventListener('click', () => {
      clearTimeout(debounceTimer);
      const query = searchInput.value.trim();
      const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
      const genre = genreSelect ? genreSelect.value : 'all';
      if (advancedFilters) {
        advancedFilters.classList.remove('show');
      }
      if (filterToggleBtn) {
        filterToggleBtn.setAttribute('aria-expanded', 'false');
      }
      syncFilterBadge(genre);
      performSearch(query, mediaType, genre, { pushUrl: true, force: state.items.length === 0 });
    });
  }

  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(debounceTimer);
    const query = searchInput.value.trim();
    const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
    const genre = genreSelect ? genreSelect.value : 'all';
    performSearch(query, mediaType, genre, { pushUrl: true, force: true });
  });

  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchInput.focus();
      searchClearBtn.hidden = true;
      const mediaType = mediaTypeSelect ? mediaTypeSelect.value : 'anime';
      const genre = genreSelect ? genreSelect.value : 'all';
      performSearch('', mediaType, genre, { pushUrl: true, force: true });
    });
  }

  function openResultPreview(card) {
    const addForm = card.querySelector('.add-form');
    if (!addForm) return;

    const previewForm = document.createElement('form');
    previewForm.method = 'POST';
    previewForm.action = resultsContainer.dataset.previewUrl || '/library/preview/';
    previewForm.style.display = 'none';

    const appendField = (name, value) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value ?? '';
      previewForm.appendChild(input);
    };

    appendField('csrfmiddlewaretoken', getCsrfToken());

    addForm.querySelectorAll('input[type="hidden"]').forEach((field) => {
      if (field.name && field.name !== 'csrfmiddlewaretoken') {
        appendField(field.name, field.value);
      }
    });

    appendField('search_q', searchInput.value.trim());
    appendField('search_media_type', mediaTypeSelect ? mediaTypeSelect.value : 'anime');
    appendField('search_genre', genreSelect ? genreSelect.value : 'all');
    appendField('search_page', String(state.page || 1));

    document.body.appendChild(previewForm);
    previewForm.submit();
  }

  resultsContainer.addEventListener('click', (e) => {
    if (e.target.closest('.add-form') || e.target.closest('.catalog-results-footer')) return;

    const card = e.target.closest('.result-card:not(.skeleton-card)');
    if (!card) return;

    if (e.target.closest('.js-preview-trigger')) {
      e.preventDefault();
    }
    openResultPreview(card);
  });

  resultsContainer.addEventListener('submit', async (e) => {
    const form = e.target.closest('.add-form');
    if (!form) return;

    e.preventDefault();
    const card = form.closest('.result-card');
    const cardKey = card ? card.dataset.itemKey : '';
    const submitBtn = form.querySelector('button[type="submit"]');
    if (!submitBtn || submitBtn.disabled) return;

    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="btn-spinner"></span> Saving…';

    try {
      const formData = new FormData(form);
      formData.append('format', 'json');

      const csrfToken = getCsrfToken();

      const response = await fetch(form.action || '/library/save/', {
        method: 'POST',
        body: formData,
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRFToken': csrfToken,
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();

      if (data.success) {
        if (data.created) {
          if (cardKey) state.addedStates.set(cardKey, 'added');
          submitBtn.classList.add('btn-added');
          submitBtn.innerHTML = '<span>✓</span> Added';
          showToast(data.message || `Added "${data.media_title}" to your library!`, 'success');
        } else {
          if (cardKey) state.addedStates.set(cardKey, 'in_library');
          submitBtn.classList.add('btn-added', 'btn-in-library');
          submitBtn.innerHTML = '<span>✓</span> In library';
          showToast(data.message || `"${data.media_title}" is already in your library.`, 'info');
        }
      } else {
        throw new Error(data.error || 'Failed to save');
      }
    } catch (err) {
      console.error('Save error:', err);
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
      showToast('Could not save to library. Please try again.', 'error');
    }
  });

  window.addEventListener('popstate', () => {
    const url = new URL(window.location.href);
    const q = url.searchParams.get('q') || '';
    const mediaType = url.searchParams.get('media_type') || 'anime';
    const genre = url.searchParams.get('genre') || 'all';
    const page = parseInt(url.searchParams.get('page') || '1', 10) || 1;

    searchInput.value = q;
    if (mediaTypeSelect) mediaTypeSelect.value = mediaType;
    syncMediaTypePills(mediaType);
    updateGenreOptions(mediaType, genre);
    if (searchClearBtn) searchClearBtn.hidden = !q;

    if (page > 1 && (q || (genre && genre.toLowerCase() !== 'all'))) {
      state.query = q.trim();
      state.mediaType = mediaType;
      state.genre = genre;
      goToCatalogPage(page);
    } else {
      performSearch(q, mediaType, genre, { pushUrl: false, force: true });
    }
  });

  if (searchInput.value.trim() && searchClearBtn) {
    searchClearBtn.hidden = false;
  }

  syncMediaTypePills(state.mediaType);
  syncFilterBadge(state.genre);
  hydrateInitialState();

  // Suggested for You shelf: media type filter pills & instant AJAX Add to library
  const suggestFilterBar = document.getElementById('suggestTypeFilter');
  const suggestionsGrid = document.getElementById('suggestionsPosterGrid');
  const suggestionsEmpty = document.getElementById('suggestionsFilterEmpty');
  if (suggestFilterBar && suggestionsGrid) {
    const pills = Array.from(suggestFilterBar.querySelectorAll('.suggest-filter-pill'));
    const cards = Array.from(suggestionsGrid.querySelectorAll('.suggestion-poster-card'));
    pills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const chosen = (pill.dataset.suggestType || 'all').toLowerCase();
        pills.forEach((p) => p.classList.toggle('active', p === pill));
        let shown = 0;
        cards.forEach((card) => {
          const cardType = (card.dataset.suggestType || '').toLowerCase();
          const match = chosen === 'all' || cardType === chosen;
          card.style.display = match ? '' : 'none';
          if (match) shown += 1;
        });
        if (suggestionsEmpty) {
          suggestionsEmpty.style.display = shown === 0 ? 'block' : 'none';
        }
      });
    });

    suggestionsGrid.addEventListener('submit', async (e) => {
      const form = e.target.closest('.js-suggest-save-form');
      if (!form) return;
      e.preventDefault();
      const submitBtn = form.querySelector('button[type="submit"]');
      if (!submitBtn || submitBtn.disabled) return;
      const origText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Adding…';
      try {
        const fd = new FormData(form);
        fd.append('format', 'json');
        const res = await fetch(form.action, {
          method: 'POST',
          headers: {
            'X-Requested-With': 'XMLHttpRequest',
            'X-CSRFToken': getCsrfToken(),
            Accept: 'application/json',
          },
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          submitBtn.textContent = data.created ? '✓ Added to Library' : '✓ Already in Library';
          submitBtn.classList.add('btn-added');
          showToast(data.message || 'Added to your library!', 'success');
        } else {
          throw new Error(data.error || 'Could not save title.');
        }
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
        showToast(err.message || 'Could not save title.', 'error');
      }
    });
  }

  const backToTopBtn = document.getElementById('backToTopBtn');
  if (backToTopBtn && !backToTopBtn.dataset.initialized) {
    backToTopBtn.dataset.initialized = 'true';
    let isTicking = false;
    const toggleVisibility = () => {
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollY > 300) {
        backToTopBtn.classList.add('visible');
      } else {
        backToTopBtn.classList.remove('visible');
      }
      isTicking = false;
    };

    window.addEventListener('scroll', () => {
      if (!isTicking) {
        window.requestAnimationFrame(toggleVisibility);
        isTicking = true;
      }
    }, { passive: true });

    backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    toggleVisibility();
  }
})();
