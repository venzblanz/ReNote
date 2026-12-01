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

  let currentPage = parseInt(libraryGrid.dataset.page, 10) || 1;
  let hasNext = libraryGrid.dataset.hasNext === "true";
  let totalMatching = parseInt(libraryGrid.dataset.totalMatching, 10) || 0;
  let loadedThrough = parseInt(libraryGrid.dataset.loadedThrough, 10) || 0;
  let isLoadingMore = false;
  let activeController = null;
  let searchDebounce = null;
  let lastFailedRequest = null;

  const loadedLogIds = new Set();
  libraryGrid.querySelectorAll(".media-card[data-log-id]").forEach((card) => {
    if (card.dataset.logId) loadedLogIds.add(String(card.dataset.logId));
  });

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
    const query = params.toString();
    const basePath = window.location.pathname || "/library/";
    return query ? `${basePath}?${query}` : basePath;
  }

  function syncUrlAndCardLinks() {
    const returnUrl = buildLibraryReturnUrl();
    if (window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", returnUrl);
    }

    const basePath = window.location.pathname || "/library/";
    const hasActiveFilters = returnUrl !== basePath;
    libraryGrid.querySelectorAll(".card-cover-link, .card-title-link").forEach((link) => {
      if (!link.dataset.baseHref) {
        link.dataset.baseHref = link.getAttribute("href") || "";
      }
      const baseHref = link.dataset.baseHref;
      if (!baseHref) return;
      link.setAttribute(
        "href",
        hasActiveFilters ? `${baseHref}?back=${encodeURIComponent(returnUrl)}` : baseHref
      );
    });
  }

  function updatePaginationUi() {
    if (paginationRow) {
      paginationRow.hidden = totalMatching === 0;
    }
    if (countSummaryEl) {
      countSummaryEl.textContent = `Showing ${loadedThrough} of ${totalMatching} title${totalMatching === 1 ? "" : "s"}`;
    }
    if (loadMoreBtn) {
      loadMoreBtn.hidden = !hasNext;
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Load more titles";
    }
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

  function renderCardHtml(item) {
    const title = escapeHtml(item.title || "Untitled");
    const detailUrl = escapeHtml(safeRelativeUrl(item.detail_url));
    const safeImg = safeImageUrl(item.image);
    const typeDisp = escapeHtml(item.media_type_display || "Media");
    const statusDisp = escapeHtml(item.status_display || "");
    const statusSlug = escapeHtml(item.status_slug || "unknown");

    const coverHtml = safeImg
      ? `<img src="${escapeHtml(safeImg)}" alt="${title}" loading="lazy" decoding="async">`
      : `<div class="cover-placeholder">${title}</div>`;

    const rateHtml = item.personal_rate
      ? `<span class="stars">★ ${escapeHtml(item.personal_rate)}/5</span>`
      : `<span class="stars unrated">Unrated</span>`;

    const rw = Number(item.rewatch_count) || 0;
    const rewatchHtml = rw > 0
      ? `<span class="rewatch">${rw} rewatch${rw === 1 ? "" : "es"}</span>`
      : `<span class="rewatch-zero">0 rewatches</span>`;

    return `
      <div class="media-card" data-log-id="${escapeHtml(item.log_id)}" data-type="${escapeHtml(item.media_type || "")}" data-status="${escapeHtml(item.status || "")}">
        <a href="${detailUrl}" class="cover card-cover-link" title="View details for ${title}">
          ${coverHtml}
          <span class="type-badge">${typeDisp}</span>
        </a>
        <div class="card-body">
          <h3 class="card-title">
            <a href="${detailUrl}" class="card-title-link" title="${title}">${title}</a>
          </h3>
          <span class="status-pill status-${statusSlug}">${statusDisp}</span>
          <div class="card-meta">
            ${rateHtml}
            ${rewatchHtml}
          </div>
        </div>
      </div>
    `;
  }

  function attachFallbackImages(rootEl) {
    if (!fallbackImg) return;
    rootEl.querySelectorAll(".cover img").forEach((img) => {
      if (img.dataset.fallbackBound) return;
      img.dataset.fallbackBound = "true";
      img.addEventListener("error", () => {
        if (img.src !== fallbackImg) {
          img.src = fallbackImg;
        }
      }, { once: true });
    });
  }

  function showSkeletonCards(count, append) {
    const html = Array.from({ length: count }, () => `
      <div class="library-skeleton-card" aria-hidden="true">
        <div class="library-skeleton-cover"></div>
        <div class="library-skeleton-line"></div>
        <div class="library-skeleton-line short"></div>
      </div>
    `).join("");

    if (append) {
      libraryGrid.insertAdjacentHTML("beforeend", html);
    } else {
      libraryGrid.innerHTML = html;
    }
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

  async function fetchLibraryPage({ page = 1, append = false, focusNew = false } = {}) {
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
      showSkeletonCards(4, true);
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
        libraryGrid.innerHTML = "";
        loadedLogIds.clear();
      }

      const items = Array.isArray(data.items) ? data.items : [];
      const firstNewMarker = loadedLogIds.size;
      const newHtml = [];
      items.forEach((item) => {
        const lid = String(item.log_id);
        if (!loadedLogIds.has(lid)) {
          loadedLogIds.add(lid);
          newHtml.push(renderCardHtml(item));
        }
      });

      if (newHtml.length > 0) {
        libraryGrid.insertAdjacentHTML("beforeend", newHtml.join(""));
        attachFallbackImages(libraryGrid);
      }

      currentPage = data.page || page;
      hasNext = Boolean(data.has_next);
      totalMatching = Number(data.total_matching) || 0;
      loadedThrough = loadedLogIds.size;

      updatePaginationUi();
      syncUrlAndCardLinks();
      announce(`Showing ${loadedThrough} of ${totalMatching} matching titles.`);

      if (focusNew && append && newHtml.length > 0) {
        const allCards = libraryGrid.querySelectorAll(".media-card");
        const firstNewCard = allCards[firstNewMarker];
        const link = firstNewCard?.querySelector(".card-title-link");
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

  updatePaginationUi();
  syncUrlAndCardLinks();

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
