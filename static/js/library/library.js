document.addEventListener("click", (e) => {
  if (e.target.closest(".dash-nav-links a")) {
    try {
      sessionStorage.removeItem("renote:libraryScroll");
    } catch (err) {}
  }
});

function initBackToTop() {
  const btn = document.getElementById("backToTopBtn");
  if (!btn || btn.dataset.initialized) return;
  btn.dataset.initialized = "true";

  let isTicking = false;
  const toggleVisibility = () => {
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    if (scrollY > 300) {
      btn.classList.add("visible");
    } else {
      btn.classList.remove("visible");
    }
    isTicking = false;
  };

  window.addEventListener("scroll", () => {
    if (!isTicking) {
      window.requestAnimationFrame(toggleVisibility);
      isTicking = true;
    }
  }, { passive: true });

  btn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  toggleVisibility();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initBackToTop);
} else {
  initBackToTop();
}

(function initDangoWatchlist() {
  const libraryGrid = document.getElementById("libraryGrid");
  const noMatchState = document.getElementById("noMatchState");
  if (!libraryGrid) return;

  const endpoint = libraryGrid.dataset.endpoint || window.location.pathname || "/library/";
  const fallbackImg = libraryGrid.dataset.fallbackImg || "";

  const statusPillsContainer = document.getElementById("watchlistStatusPills");
  const sortSelect = document.getElementById("watchlistSortSelect");
  const searchInput = document.getElementById("watchlistSearchInput");
  const searchBtn = document.getElementById("watchlistSearchBtn");
  const searchClearBtn = document.getElementById("watchlistSearchClearBtn");
  const filterToggleBtn = document.getElementById("filterToggleBtn");
  const advancedFilters = document.getElementById("advancedFilters");

  const filterTypeSelect = document.getElementById("filterTypeSelect");
  const filterSeasonSelect = document.getElementById("filterSeasonSelect");
  const filterYearSelect = document.getElementById("filterYearSelect");
  const genreContainer = document.getElementById("watchlistGenreContainer");
  const resetFiltersBtn = document.getElementById("resetFiltersBtn");
  const applyFiltersBtn = document.getElementById("applyFiltersBtn");

  const statusLiveEl = document.getElementById("libraryStatusLive");
  const errorBanner = document.getElementById("libraryErrorBanner");
  const errorTextEl = document.getElementById("libraryErrorText");
  const retryBtn = document.getElementById("libraryRetryBtn");
  const paginationRow = document.getElementById("libraryPaginationRow");
  const countSummaryEl = document.getElementById("libraryCountSummary");
  const pageControlsEl = document.getElementById("libraryPageControls");
  const loadMoreBtn = document.getElementById("loadMoreBtn");

  const LIBRARY_SCROLL_KEY = "renote:libraryScroll";

  let currentStatus = statusPillsContainer?.querySelector(".watchlist-status-btn.active")?.dataset.status?.toLowerCase() || "all";
  let currentSort = sortSelect ? sortSelect.value : "last_added";
  let currentSearch = searchInput ? searchInput.value : "";
  let currentType = filterTypeSelect ? filterTypeSelect.value.toLowerCase() : "all";
  let currentSeason = filterSeasonSelect ? filterSeasonSelect.value.toLowerCase() : "all";
  let currentYear = filterYearSelect ? filterYearSelect.value : "all";
  let selectedGenres = new Set();
  if (genreContainer) {
    genreContainer.querySelectorAll(".watchlist-genre-btn.active").forEach((b) => {
      if (b.dataset.genre) selectedGenres.add(b.dataset.genre.toLowerCase());
    });
  }

  const VIRTUALIZE_THRESHOLD = 60;
  const OVERSCAN_ROWS = 3;
  const HYSTERESIS_MARGIN = 1;

  let currentPage = parseInt(libraryGrid.dataset.page, 10) || 1;
  let totalPages = parseInt(libraryGrid.dataset.totalPages, 10) || 1;
  let pageSize = parseInt(libraryGrid.dataset.pageSize, 10) || 24;
  let hasNext = libraryGrid.dataset.hasNext === "true";
  let totalMatching = parseInt(libraryGrid.dataset.totalMatching, 10) || 0;
  let startIndex = parseInt(libraryGrid.dataset.startIndex, 10) || (totalMatching > 0 ? 1 : 0);
  let endIndex = parseInt(libraryGrid.dataset.endIndex, 10) || 0;
  let loadedThrough = parseInt(libraryGrid.dataset.loadedThrough, 10) || 0;
  let isLoadingMore = false;
  let activeController = null;
  let searchDebounce = null;
  let lastFailedRequest = null;

  const allItems = [];
  const loadedLogIds = new Set();
  const mountedCards = new Map(); // index -> HTMLElement
  const mountedRows = new Map(); // rowIndex -> HTMLElement

  const vState = {
    renderedStart: -1,
    renderedEnd: -1,
    renderedStartRow: -1,
    renderedEndRow: -1,
    renderedTotalRows: 0,
    gridTopDoc: 0,
    lastGridWidth: libraryGrid.clientWidth || 0,
    colCount: 4,
    colGap: 16,
    rowHeight: 340,
    rowGap: 16,
    isMeasured: false,
    scrollRafId: null,
  };

  // Extract SSR cards into allItems while reusing their existing DOM nodes
  const initialCards = Array.from(libraryGrid.querySelectorAll(".media-card[data-log-id]"));
  initialCards.forEach((card) => {
    const lid = String(card.dataset.logId || "");
    if (!lid || loadedLogIds.has(lid)) return;
    loadedLogIds.add(lid);
    const titleEl = card.querySelector(".card-title-link");
    const typeEl = card.querySelector(".type-badge");
    const statusEl = card.querySelector(".status-pill");
    const imgEl = card.querySelector(".cover img");
    const rwEl = card.querySelector(".card-meta .rewatch, .card-meta .rewatch-zero");
    const rateVal = parseFloat(card.dataset.rate || "0");
    const rwMatch = rwEl ? (rwEl.textContent || "").match(/\d+/) : null;
    const statusClass = statusEl
      ? (Array.from(statusEl.classList).find((c) => c.startsWith("status-") && c !== "status-pill") || "status-unknown")
      : "status-unknown";

    card.dataset.itemIndex = String(allItems.length);
    mountedCards.set(allItems.length, card);
    allItems.push({
      log_id: lid,
      title: titleEl ? titleEl.textContent.trim() : "Untitled",
      media_type: card.dataset.type || "",
      media_type_display: typeEl ? typeEl.textContent.trim() : "Media",
      status: card.dataset.status || "",
      status_display: statusEl ? statusEl.textContent.trim() : "",
      status_slug: statusClass.replace(/^status-/, ""),
      personal_rate: rateVal > 0 ? rateVal : null,
      rewatch_count: rwMatch ? parseInt(rwMatch[0], 10) : 0,
      image: imgEl ? imgEl.getAttribute("src") || "" : "",
      detail_url: titleEl ? (titleEl.getAttribute("href") || "").split("?")[0] : "#",
    });
  });
  vState.renderedStart = 0;
  vState.renderedEnd = allItems.length;

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str).replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[m]));
  }

  function safeImageUrl(url) {
    if (!url || typeof url !== "string") return "";
    const trimmed = url.trim();
    if (!trimmed || /[\s"'<>()`\\]/.test(trimmed)) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : "";
  }

  function safeRelativeUrl(url) {
    if (!url || typeof url !== "string") return "#";
    const trimmed = url.trim();
    return /^\/[^/]/.test(trimmed) ? trimmed : "#";
  }

  function announce(msg) {
    if (statusLiveEl) {
      statusLiveEl.textContent = msg;
    }
  }

  function buildFilterParams() {
    const params = new URLSearchParams();
    if (currentStatus && currentStatus !== "all") params.set("status", currentStatus);
    if (currentType && currentType !== "all") params.set("type", currentType);
    if (currentSeason && currentSeason !== "all") params.set("season", currentSeason);
    if (currentYear && currentYear !== "all") params.set("year", currentYear);
    if (currentSort && currentSort !== "last_added") params.set("sort", currentSort);
    if (selectedGenres.size > 0) params.set("genres", Array.from(selectedGenres).join(","));
    if (currentSearch && currentSearch.trim()) params.set("q", currentSearch.trim());
    return params;
  }

  function buildLibraryReturnUrl() {
    const params = buildFilterParams();
    if (currentPage > 1) params.set("page", String(currentPage));
    const query = params.toString();
    const basePath = window.location.pathname || "/library/";
    return query ? `${basePath}?${query}` : basePath;
  }

  function buildCardHref(baseHref) {
    const returnUrl = buildLibraryReturnUrl();
    const basePath = window.location.pathname || "/library/";
    const hasActiveState = returnUrl !== basePath;
    if (!baseHref || baseHref === "#") return "#";
    return hasActiveState ? `${baseHref}?back=${encodeURIComponent(returnUrl)}` : baseHref;
  }

  function syncUrlAndCardLinks() {
    const returnUrl = buildLibraryReturnUrl();
    if (window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", returnUrl);
    }

    const basePath = window.location.pathname || "/library/";
    const hasActiveState = returnUrl !== basePath;
    for (const card of mountedCards.values()) {
      card.querySelectorAll(".card-cover-link, .card-title-link").forEach((link) => {
        if (!link.dataset.baseHref) {
          link.dataset.baseHref = (link.getAttribute("href") || "").split("?")[0];
        }
        const baseHref = link.dataset.baseHref;
        if (!baseHref) return;
        link.setAttribute(
          "href",
          hasActiveState ? `${baseHref}?back=${encodeURIComponent(returnUrl)}` : baseHref
        );
      });
    }
  }

  function buildPageNumbers(curr, total) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages = [1];
    const winStart = Math.max(2, curr - 1);
    const winEnd = Math.min(total - 1, curr + 1);
    if (winStart > 2) pages.push("…");
    for (let p = winStart; p <= winEnd; p++) pages.push(p);
    if (winEnd < total - 1) pages.push("…");
    pages.push(total);
    return pages;
  }

  function renderNumberedPagination() {
    if (!pageControlsEl) return;
    pageControlsEl.innerHTML = "";
    if (totalMatching === 0 || totalPages <= 1) {
      return;
    }

    const makeBtn = (label, targetPage, { disabled = false, current = false, ariaLabel = "" } = {}) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `renote-page-btn${current ? " is-current" : ""}`;
      btn.textContent = label;
      if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
      if (current) btn.setAttribute("aria-current", "page");
      btn.disabled = disabled;
      if (!disabled && !current) {
        btn.addEventListener("click", () => {
          fetchLibraryPage({ page: targetPage, append: false, scrollTop: true });
        });
      }
      return btn;
    };

    pageControlsEl.appendChild(makeBtn("«", 1, { disabled: currentPage <= 1, ariaLabel: "First page" }));
    pageControlsEl.appendChild(makeBtn("Prev", currentPage - 1, { disabled: currentPage <= 1, ariaLabel: "Previous page" }));

    buildPageNumbers(currentPage, totalPages).forEach((entry) => {
      if (entry === "…") {
        const ell = document.createElement("span");
        ell.className = "renote-page-ellipsis";
        ell.textContent = "…";
        pageControlsEl.appendChild(ell);
      } else {
        pageControlsEl.appendChild(makeBtn(String(entry), entry, { current: entry === currentPage, ariaLabel: `Page ${entry}` }));
      }
    });

    pageControlsEl.appendChild(makeBtn("Next", currentPage + 1, { disabled: currentPage >= totalPages, ariaLabel: "Next page" }));
    pageControlsEl.appendChild(makeBtn("»", totalPages, { disabled: currentPage >= totalPages, ariaLabel: "Last page" }));

    const jumpForm = document.createElement("form");
    jumpForm.className = "renote-page-jump";
    jumpForm.setAttribute("aria-label", "Jump to page");
    const lbl = document.createElement("span");
    lbl.textContent = "Go to";
    const input = document.createElement("input");
    input.type = "number";
    input.min = "1";
    input.max = String(totalPages);
    input.value = String(currentPage);
    input.setAttribute("aria-label", "Page number");
    const goBtn = document.createElement("button");
    goBtn.type = "submit";
    goBtn.textContent = "Go";
    jumpForm.appendChild(lbl);
    jumpForm.appendChild(input);
    jumpForm.appendChild(goBtn);
    jumpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = Math.max(1, Math.min(totalPages, parseInt(input.value, 10) || 1));
      if (val !== currentPage) {
        fetchLibraryPage({ page: val, append: false, scrollTop: true });
      }
    });
    pageControlsEl.appendChild(jumpForm);
  }

  function updatePaginationUi() {
    if (paginationRow) {
      paginationRow.hidden = totalMatching === 0;
    }
    if (countSummaryEl) {
      if (totalMatching > 0) {
        const rangeText = startIndex > 0 && endIndex >= startIndex
          ? `${startIndex}–${endIndex}`
          : `${allItems.length}`;
        countSummaryEl.textContent = `Showing ${rangeText} of ${totalMatching} title${totalMatching === 1 ? "" : "s"} · Page ${currentPage} of ${totalPages}`;
      } else {
        countSummaryEl.textContent = "0 titles";
      }
    }
    renderNumberedPagination();
    if (noMatchState) {
      if (totalMatching === 0) {
        noMatchState.textContent = currentSearch.trim()
          ? `No titles found matching "${currentSearch.trim()}".`
          : "No titles found matching the selected filters.";
        noMatchState.style.display = "block";
      } else {
        noMatchState.style.display = "none";
      }
    }
  }

  function buildCardElement(item, index, disableAnim = false) {
    const title = escapeHtml(item.title || "Untitled");
    const baseDetailUrl = safeRelativeUrl(item.detail_url);
    const detailHref = escapeHtml(buildCardHref(baseDetailUrl));
    const safeImg = safeImageUrl(item.image);
    const typeDisp = escapeHtml(item.media_type_display || "Media");
    const statusDisp = escapeHtml(item.status_display || "");
    const statusSlug = escapeHtml(item.status_slug || "unknown");

    const coverHtml = safeImg
      ? `<img src="${escapeHtml(safeImg)}" alt="${title}" loading="lazy" decoding="async" width="180" height="270">`
      : `<div class="cover-placeholder">${title}</div>`;

    const rateHtml = item.personal_rate
      ? `<span class="stars">★ ${escapeHtml(item.personal_rate)}/5</span>`
      : `<span class="stars unrated">Unrated</span>`;

    const rw = Number(item.rewatch_count) || 0;
    const rewatchHtml = rw > 0
      ? `<span class="rewatch">${rw} rewatch${rw === 1 ? "" : "es"}</span>`
      : `<span class="rewatch-zero">0 rewatches</span>`;

    const card = document.createElement("div");
    card.className = "media-card";
    card.dataset.itemIndex = String(index);
    card.dataset.logId = String(item.log_id);
    card.dataset.type = item.media_type || "";
    card.dataset.status = item.status || "";
    card.dataset.date = String(item.added_ts || 0);
    if (disableAnim) {
      card.style.animation = "none";
    }
    card.innerHTML = `
      <a href="${detailHref}" data-base-href="${escapeHtml(baseDetailUrl)}" class="cover card-cover-link" title="View details for ${title}">
        ${coverHtml}
        <span class="type-badge">${typeDisp}</span>
      </a>
      <div class="card-body">
        <h3 class="card-title">
          <a href="${detailHref}" data-base-href="${escapeHtml(baseDetailUrl)}" class="card-title-link" title="${title}">${title}</a>
        </h3>
        <span class="status-pill status-${statusSlug}">${statusDisp}</span>
        <div class="card-meta">
          ${rateHtml}
          ${rewatchHtml}
        </div>
      </div>
    `;
    if (fallbackImg) {
      const img = card.querySelector(".cover img");
      if (img) {
        img.dataset.fallbackBound = "true";
        img.addEventListener("error", () => {
          if (img.src !== fallbackImg) img.src = fallbackImg;
        }, { once: true });
      }
    }
    return card;
  }

  function measureLibraryGeometry() {
    if (!libraryGrid.isConnected || allItems.length === 0) return;

    libraryGrid.classList.remove("is-virtualized");
    libraryGrid.style.height = "";

    let sample = null;
    for (const child of libraryGrid.children) {
      if (child.classList.contains("media-card")) {
        sample = child;
        break;
      }
    }
    let tempSeed = null;
    if (!sample) {
      tempSeed = buildCardElement(allItems[0], 0, true);
      libraryGrid.appendChild(tempSeed);
      sample = tempSeed;
    }

    const rect = libraryGrid.getBoundingClientRect();
    vState.gridTopDoc = rect.top + (window.scrollY || window.pageYOffset || 0);
    vState.lastGridWidth = Math.round(rect.width) || vState.lastGridWidth;

    const cs = window.getComputedStyle(libraryGrid);
    const cols = (cs.gridTemplateColumns || "").split(" ").map((s) => s.trim()).filter(Boolean).length;
    if (cols > 0) vState.colCount = cols;

    const colGap = parseFloat(cs.columnGap || cs.gap || "16");
    if (Number.isFinite(colGap) && colGap >= 0) vState.colGap = colGap;

    const rowGap = parseFloat(cs.rowGap || cs.gap || "16");
    if (Number.isFinite(rowGap) && rowGap >= 0) vState.rowGap = rowGap;

    if (sample) {
      const h = sample.getBoundingClientRect().height;
      if (Number.isFinite(h) && h > 180) vState.rowHeight = h;
    }

    if (tempSeed) {
      tempSeed.remove();
    }
    vState.isMeasured = true;
  }

  function clearMountedLibraryCards() {
    for (const rowEl of mountedRows.values()) {
      rowEl.remove();
    }
    mountedRows.clear();
    for (const card of mountedCards.values()) {
      card.remove();
    }
    mountedCards.clear();
    vState.renderedStart = -1;
    vState.renderedEnd = -1;
    vState.renderedStartRow = -1;
    vState.renderedEndRow = -1;
    vState.renderedTotalRows = 0;
    vState.isMeasured = false;
    libraryGrid.textContent = "";
    libraryGrid.classList.remove("is-virtualized");
    libraryGrid.style.height = "";
  }

  function renderLibraryWindow(forceMeasure = false) {
    const total = allItems.length;
    if (total === 0) {
      clearMountedLibraryCards();
      return;
    }

    if (total <= VIRTUALIZE_THRESHOLD) {
      if (
        libraryGrid.classList.contains("is-virtualized") ||
        mountedRows.size > 0 ||
        mountedCards.size > total ||
        vState.renderedStart > 0
      ) {
        clearMountedLibraryCards();
      }
      const frag = document.createDocumentFragment();
      for (let i = 0; i < total; i++) {
        if (!mountedCards.has(i)) {
          const card = buildCardElement(allItems[i], i, i < vState.renderedEnd);
          mountedCards.set(i, card);
          frag.appendChild(card);
        }
      }
      if (frag.childNodes.length > 0) {
        libraryGrid.appendChild(frag);
      }
      vState.renderedStart = 0;
      vState.renderedEnd = total;
      vState.renderedStartRow = -1;
      vState.renderedEndRow = -1;
      vState.renderedTotalRows = 0;
      return;
    }

    const enteringVirtualized = !libraryGrid.classList.contains("is-virtualized");
    const needsMeasure = forceMeasure || enteringVirtualized || !vState.isMeasured || vState.gridTopDoc === 0;
    if (needsMeasure) {
      clearMountedLibraryCards();
      measureLibraryGeometry();
    }

    libraryGrid.classList.add("is-virtualized");

    const cols = Math.max(1, vState.colCount);
    const totalRows = Math.ceil(total / cols);
    const stride = vState.rowHeight + vState.rowGap;
    const totalHeight = Math.max(0, totalRows * vState.rowHeight + Math.max(0, totalRows - 1) * vState.rowGap);

    if (needsMeasure || totalRows !== vState.renderedTotalRows || !libraryGrid.style.height) {
      libraryGrid.style.height = `${Math.round(totalHeight)}px`;
    }

    const scrollY = window.scrollY || window.pageYOffset || 0;
    const viewportHeight = window.innerHeight || 800;
    const visibleTopPx = Math.max(0, scrollY - vState.gridTopDoc);
    const visibleBottomPx = Math.max(0, scrollY + viewportHeight - vState.gridTopDoc);

    const visibleStartRow = Math.max(0, Math.floor(visibleTopPx / stride));
    const visibleEndRow = Math.min(totalRows, Math.ceil(visibleBottomPx / stride));

    const activeCard = document.activeElement && document.activeElement.closest
      ? document.activeElement.closest(".media-card[data-item-index]")
      : null;
    let focusedRow = -1;
    if (activeCard && libraryGrid.contains(activeCard)) {
      const activeIdx = parseInt(activeCard.dataset.itemIndex || "-1", 10);
      if (activeIdx >= 0 && activeIdx < total) {
        focusedRow = Math.floor(activeIdx / cols);
      }
    }
    const activeOutsideMounted = focusedRow >= 0 && !mountedRows.has(focusedRow);

    if (
      !needsMeasure &&
      !activeOutsideMounted &&
      vState.renderedTotalRows === totalRows &&
      vState.renderedStartRow >= 0 &&
      visibleStartRow >= (vState.renderedStartRow === 0 ? 0 : vState.renderedStartRow + HYSTERESIS_MARGIN) &&
      visibleEndRow <= (vState.renderedEndRow === totalRows ? totalRows : vState.renderedEndRow - HYSTERESIS_MARGIN)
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

    if (!needsMeasure && vState.renderedTotalRows === totalRows && startIdx === vState.renderedStart && endIdx === vState.renderedEnd) {
      return;
    }

    for (const [r, rowEl] of mountedRows.entries()) {
      if (r < startRow || r >= endRow) {
        if (r === focusedRow) continue;
        for (const card of rowEl.children) {
          const idx = parseInt(card.dataset.itemIndex || "-1", 10);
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

    for (let r = endRow - 1; r >= startRow; r--) {
      const rowFirstIdx = r * cols;
      const rowLastIdx = Math.min(total, (r + 1) * cols);
      let rowEl = mountedRows.get(r);
      if (!rowEl) {
        rowEl = document.createElement("div");
        rowEl.className = "library-virtual-row";
        rowEl.dataset.rowIndex = String(r);
        rowEl.style.transform = `translateY(${Math.round(r * stride)}px)`;
        rowEl.style.height = `${Math.round(vState.rowHeight)}px`;
        rowEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        rowEl.style.columnGap = `${vState.colGap}px`;
        const rowFrag = document.createDocumentFragment();
        for (let idx = rowFirstIdx; idx < rowLastIdx; idx++) {
          const card = buildCardElement(allItems[idx], idx, true);
          mountedCards.set(idx, card);
          rowFrag.appendChild(card);
        }
        rowEl.appendChild(rowFrag);
        mountedRows.set(r, rowEl);
        libraryGrid.insertBefore(rowEl, anchor);
      } else {
        const expectedCount = rowLastIdx - rowFirstIdx;
        if (rowEl.childElementCount < expectedCount) {
          for (let idx = rowFirstIdx + rowEl.childElementCount; idx < rowLastIdx; idx++) {
            const card = buildCardElement(allItems[idx], idx, true);
            mountedCards.set(idx, card);
            rowEl.appendChild(card);
          }
        }
      }
      anchor = rowEl;
    }

    vState.renderedStart = startIdx;
    vState.renderedEnd = endIdx;
    vState.renderedStartRow = startRow;
    vState.renderedEndRow = endRow;
    vState.renderedTotalRows = totalRows;
  }

  function scheduleLibraryVirtualRender(forceMeasure = false) {
    if (vState.scrollRafId !== null) return;
    vState.scrollRafId = window.requestAnimationFrame(() => {
      vState.scrollRafId = null;
      renderLibraryWindow(forceMeasure);
    });
  }

  function showSkeletonCards(count, append) {
    if (append) return;
    const html = Array.from({ length: count }, () => `
      <div class="library-skeleton-card" aria-hidden="true">
        <div class="library-skeleton-cover"></div>
        <div class="library-skeleton-line"></div>
        <div class="library-skeleton-line short"></div>
      </div>
    `).join("");

    clearMountedLibraryCards();
    libraryGrid.innerHTML = html;
  }

  function removeSkeletonCards() {
    libraryGrid.querySelectorAll(".library-skeleton-card").forEach((el) => el.remove());
  }

  function hideError() {
    if (errorBanner) errorBanner.hidden = true;
    lastFailedRequest = null;
  }

  function showError(msg, page, append) {
    lastFailedRequest = { page, append };
    if (errorTextEl) errorTextEl.textContent = msg;
    if (errorBanner) errorBanner.hidden = false;
    announce(msg);
  }

  async function fetchLibraryPage({ page = 1, append = false, focusNew = false, scrollTop = false } = {}) {
    if (append && isLoadingMore) return;
    if (!append && activeController) {
      activeController.abort();
    }

    const controller = new AbortController();
    activeController = controller;
    if (append) {
      isLoadingMore = true;
      if (loadMoreBtn) {
        loadMoreBtn.disabled = true;
        loadMoreBtn.textContent = "Loading…";
      }
    } else {
      if (noMatchState) noMatchState.style.display = "none";
      showSkeletonCards(8, false);
    }
    hideError();

    const params = buildFilterParams();
    params.set("page", String(page));
    params.set("format", "json");

    try {
      const resp = await fetch(`${endpoint}?${params.toString()}`, {
        signal: controller.signal,
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          "Accept": "application/json",
        },
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = await resp.json();
      removeSkeletonCards();

      if (!append) {
        clearMountedLibraryCards();
        libraryGrid.innerHTML = "";
        allItems.length = 0;
        loadedLogIds.clear();
        vState.gridTopDoc = 0;
      }

      const items = Array.isArray(data.items) ? data.items : [];
      const firstNewIdx = allItems.length;
      let addedNewCount = 0;
      items.forEach((item) => {
        const lid = String(item.log_id);
        if (!loadedLogIds.has(lid)) {
          loadedLogIds.add(lid);
          allItems.push(item);
          addedNewCount++;
        }
      });

      currentPage = data.page || page;
      totalPages = Math.max(1, Number(data.total_pages) || 1);
      hasNext = Boolean(data.has_next);
      totalMatching = Number(data.total_matching) || 0;
      startIndex = Number(data.start_index) || (allItems.length > 0 ? (currentPage - 1) * pageSize + 1 : 0);
      endIndex = Number(data.end_index) || (startIndex > 0 ? startIndex + allItems.length - 1 : 0);
      loadedThrough = endIndex;

      renderLibraryWindow(!append);
      updatePaginationUi();
      syncUrlAndCardLinks();
      if (window.ReNoteUX && typeof window.ReNoteUX.applyNewBadges === "function") {
        window.ReNoteUX.applyNewBadges(libraryGrid, "library");
      }
      if (scrollTop) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      announce(`Page ${currentPage} of ${totalPages}, showing ${allItems.length} of ${totalMatching} matching titles.`);

      if (focusNew && append && addedNewCount > 0) {
        let targetCard = mountedCards.get(firstNewIdx);
        if (!targetCard && allItems.length > VIRTUALIZE_THRESHOLD) {
          const cols = Math.max(1, vState.colCount);
          const stride = vState.rowHeight + vState.rowGap;
          const targetTop = vState.gridTopDoc + Math.floor(firstNewIdx / cols) * stride;
          window.scrollTo({ top: Math.max(0, targetTop - 120), behavior: "instant" });
          renderLibraryWindow(false);
          targetCard = mountedCards.get(firstNewIdx);
        }
        const link = targetCard?.querySelector(".card-title-link");
        if (link) link.focus({ preventScroll: false });
      }
    } catch (err) {
      if (err.name === "AbortError") {
        return;
      }
      removeSkeletonCards();
      showError("Couldn't load library titles. Check your connection and retry.", page, append);
      if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Load more titles";
      }
    } finally {
      if (activeController === controller) activeController = null;
      if (append) isLoadingMore = false;
    }
  }

  function applyFilters() {
    if (filterSeasonSelect) currentSeason = filterSeasonSelect.value.toLowerCase();
    if (filterTypeSelect) currentType = filterTypeSelect.value.toLowerCase();
    if (filterYearSelect) currentYear = filterYearSelect.value;
    if (searchInput) currentSearch = searchInput.value;
    fetchLibraryPage({ page: 1, append: false });
  }

  if (filterToggleBtn && advancedFilters) {
    filterToggleBtn.addEventListener("click", () => {
      const isExpanded = advancedFilters.classList.toggle("show");
      filterToggleBtn.classList.toggle("active", isExpanded);
      filterToggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    });
  }

  if (statusPillsContainer) {
    statusPillsContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".watchlist-status-btn");
      if (!btn) return;
      statusPillsContainer.querySelectorAll(".watchlist-status-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentStatus = (btn.dataset.status || "all").toLowerCase();
      applyFilters();
    });
  }

  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      currentSort = sortSelect.value;
      applyFilters();
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentSearch = searchInput.value;
      if (searchClearBtn) {
        searchClearBtn.hidden = !currentSearch.trim();
      }
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        applyFilters();
      }, 250);
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(searchDebounce);
        applyFilters();
      } else if (e.key === "Escape") {
        searchInput.value = "";
        currentSearch = "";
        if (searchClearBtn) searchClearBtn.hidden = true;
        clearTimeout(searchDebounce);
        applyFilters();
      }
    });
  }

  if (searchBtn) {
    searchBtn.addEventListener("click", () => {
      clearTimeout(searchDebounce);
      applyFilters();
    });
  }

  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      currentSearch = "";
      searchClearBtn.hidden = true;
      clearTimeout(searchDebounce);
      applyFilters();
    });
  }

  if (filterTypeSelect) {
    filterTypeSelect.addEventListener("change", applyFilters);
  }
  if (filterSeasonSelect) {
    filterSeasonSelect.addEventListener("change", applyFilters);
  }
  if (filterYearSelect) {
    filterYearSelect.addEventListener("change", applyFilters);
  }

  if (genreContainer) {
    genreContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".watchlist-genre-btn");
      if (!btn) return;
      const g = (btn.dataset.genre || "").toLowerCase();
      if (selectedGenres.has(g)) {
        selectedGenres.delete(g);
        btn.classList.remove("active");
      } else {
        selectedGenres.add(g);
        btn.classList.add("active");
      }
      applyFilters();
    });
  }

  if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener("click", () => {
      currentStatus = "all";
      if (statusPillsContainer) {
        statusPillsContainer.querySelectorAll(".watchlist-status-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.status === "all");
        });
      }
      currentType = "all";
      if (filterTypeSelect) filterTypeSelect.value = "all";
      currentSeason = "all";
      if (filterSeasonSelect) filterSeasonSelect.value = "all";
      currentYear = "all";
      if (filterYearSelect) filterYearSelect.value = "all";
      currentSearch = "";
      if (searchInput) searchInput.value = "";
      if (searchClearBtn) searchClearBtn.hidden = true;
      selectedGenres.clear();
      if (genreContainer) {
        genreContainer.querySelectorAll(".watchlist-genre-btn").forEach((b) => b.classList.remove("active"));
      }
      currentSort = "last_added";
      if (sortSelect) sortSelect.value = "last_added";
      applyFilters();
    });
  }

  if (applyFiltersBtn) {
    applyFiltersBtn.addEventListener("click", applyFilters);
  }

  if (loadMoreBtn) {
    loadMoreBtn.addEventListener("click", (e) => {
      if (!hasNext || isLoadingMore) return;
      const viaKeyboard = e.detail === 0;
      fetchLibraryPage({ page: currentPage + 1, append: true, focusNew: viaKeyboard });
    });
  }

  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      if (lastFailedRequest) {
        fetchLibraryPage(lastFailedRequest);
      } else {
        fetchLibraryPage({ page: 1, append: false });
      }
    });
  }

  libraryGrid.addEventListener("click", (e) => {
    const link = e.target.closest(".card-cover-link, .card-title-link");
    if (!link) return;
    try {
      sessionStorage.setItem(
        LIBRARY_SCROLL_KEY,
        JSON.stringify({ url: buildLibraryReturnUrl(), y: window.scrollY || 0 })
      );
    } catch (err) {}
  });

  window.addEventListener("scroll", () => {
    if (allItems.length > VIRTUALIZE_THRESHOLD) {
      scheduleLibraryVirtualRender(false);
    }
  }, { passive: true });

  window.addEventListener("resize", () => {
    if (allItems.length > VIRTUALIZE_THRESHOLD) {
      scheduleLibraryVirtualRender(true);
    }
  }, { passive: true });

  if ("ResizeObserver" in window) {
    const gridRo = new ResizeObserver((entries) => {
      const w = entries[0] ? Math.round(entries[0].contentRect.width) : libraryGrid.clientWidth;
      if (w > 0 && w !== vState.lastGridWidth) {
        vState.lastGridWidth = w;
        if (allItems.length > VIRTUALIZE_THRESHOLD) {
          scheduleLibraryVirtualRender(true);
        }
      }
    });
    gridRo.observe(libraryGrid);
  }

  // File-Manager List View Mode Switcher (grid | list-detailed | list-compact | list-text)
  const viewSwitcher = document.getElementById("listViewSwitcher");
  const VIEW_MODE_KEY = "renote_list_view_mode";
  const VALID_MODES = ["grid", "list-detailed", "list-compact", "list-text"];

  function applyListViewMode(mode) {
    const chosen = VALID_MODES.includes(mode) ? mode : "grid";
    VALID_MODES.forEach((m) => libraryGrid.classList.remove(`view-${m}`));
    libraryGrid.classList.add(`view-${chosen}`);
    if (viewSwitcher) {
      viewSwitcher.querySelectorAll(".view-mode-btn").forEach((btn) => {
        const active = btn.dataset.viewMode === chosen;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
    try {
      localStorage.setItem(VIEW_MODE_KEY, chosen);
    } catch (_e) {}
  }

  if (viewSwitcher) {
    viewSwitcher.addEventListener("click", (e) => {
      const btn = e.target.closest(".view-mode-btn[data-view-mode]");
      if (!btn) return;
      applyListViewMode(btn.dataset.viewMode);
    });
  }
  try {
    applyListViewMode(localStorage.getItem(VIEW_MODE_KEY) || "grid");
  } catch (_e) {
    applyListViewMode("grid");
  }

  updatePaginationUi();
  syncUrlAndCardLinks();

  function runNewBadges() {
    if (window.ReNoteUX && typeof window.ReNoteUX.applyNewBadges === "function") {
      window.ReNoteUX.applyNewBadges(libraryGrid, "library");
    }
  }
  if (document.readyState === "complete") {
    runNewBadges();
  } else {
    window.addEventListener("load", runNewBadges, { once: true });
  }

  // Live sync My Library when a background import adds titles or finishes
  let lastLiveImportKey = "";
  let lastLiveImportAdded = -1;
  window.addEventListener("renote:import-progress", (e) => {
    const job = e.detail;
    if (!job || !job.id) return;
    const isRunning = job.status === "queued" || job.status === "running";
    const addedNow = Number(job.added_items || 0);
    const key = `${job.id}:${job.status}:${addedNow}`;
    if (key === lastLiveImportKey) return;
    const addedIncreased = lastLiveImportAdded >= 0 && addedNow > lastLiveImportAdded;
    lastLiveImportKey = key;
    lastLiveImportAdded = addedNow;

    if (addedNow > 0 && (!isRunning || (addedIncreased && window.scrollY < 160))) {
      fetchLibraryPage({ page: currentPage, append: false, scrollTop: false });
    }
  });

  try {
    const rawScroll = sessionStorage.getItem(LIBRARY_SCROLL_KEY);
    if (rawScroll) {
      sessionStorage.removeItem(LIBRARY_SCROLL_KEY);
      const saved = JSON.parse(rawScroll);
      if (saved && saved.url === buildLibraryReturnUrl() && typeof saved.y === "number" && saved.y > 0) {
        window.requestAnimationFrame(() => window.scrollTo(0, saved.y));
      }
    }
  } catch (err) {}
})();
