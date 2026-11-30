// c:\Users\venzv\OneDrive\Desktop\ReNote\static\js\library\library.js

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

  // Header and controls
  const statusPillsContainer = document.getElementById("watchlistStatusPills");
  const sortSelect = document.getElementById("watchlistSortSelect");

  // Search and Drawer Toggle
  const searchInput = document.getElementById("watchlistSearchInput");
  const searchBtn = document.getElementById("watchlistSearchBtn");
  const searchClearBtn = document.getElementById("watchlistSearchClearBtn");
  const filterToggleBtn = document.getElementById("filterToggleBtn");
  const advancedFilters = document.getElementById("advancedFilters");

  // Advanced Filters
  const filterTypeSelect = document.getElementById("filterTypeSelect");
  const filterSeasonSelect = document.getElementById("filterSeasonSelect");
  const filterYearSelect = document.getElementById("filterYearSelect");
  const genreContainer = document.getElementById("watchlistGenreContainer");
  const resetFiltersBtn = document.getElementById("resetFiltersBtn");
  const applyFiltersBtn = document.getElementById("applyFiltersBtn");

  const LIBRARY_SCROLL_KEY = "renote:libraryScroll";

  let currentStatus = "all";
  let currentSort = "last_added";
  let currentSearch = "";
  let currentType = "all";
  let currentSeason = "all";
  let currentYear = "all";
  let selectedGenres = new Set();

  function normalizeSearch(str) {
    return (str || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  // Toggle Filters Drawer
  if (filterToggleBtn && advancedFilters) {
    filterToggleBtn.addEventListener("click", () => {
      const isExpanded = advancedFilters.classList.toggle("show");
      filterToggleBtn.classList.toggle("active", isExpanded);
      filterToggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    });
  }

  // Sort Cards in DOM
  function sortLibraryCards(sortBy) {
    const cards = Array.from(libraryGrid.querySelectorAll(".media-card"));
    if (cards.length === 0) return;

    cards.sort((a, b) => {
      if (sortBy === "rating_desc") {
        const rateA = parseFloat(a.dataset.rate) || 0;
        const rateB = parseFloat(b.dataset.rate) || 0;
        return rateB - rateA;
      } else if (sortBy === "rating_asc") {
        const rateA = parseFloat(a.dataset.rate) || 0;
        const rateB = parseFloat(b.dataset.rate) || 0;
        return rateA - rateB;
      } else if (sortBy === "name_asc") {
        const titleA = (a.dataset.title || "").toLowerCase();
        const titleB = (b.dataset.title || "").toLowerCase();
        return titleA.localeCompare(titleB);
      } else if (sortBy === "name_desc") {
        const titleA = (a.dataset.title || "").toLowerCase();
        const titleB = (b.dataset.title || "").toLowerCase();
        return titleB.localeCompare(titleA);
      } else {
        // default: last_added
        const dateA = parseInt(a.dataset.date, 10) || 0;
        const dateB = parseInt(b.dataset.date, 10) || 0;
        return dateB - dateA;
      }
    });

    cards.forEach((card) => libraryGrid.appendChild(card));
  }

  function statusMatchesCard(cardStatus) {
    if (currentStatus === "all") return true;
    if (currentStatus === "in_progress") {
      return cardStatus === "watching" || cardStatus === "reading" || cardStatus === "in_progress";
    }
    if (currentStatus === "planned") {
      return cardStatus === "plan to watch" || cardStatus === "plan to read" || cardStatus === "planned";
    }
    if (currentStatus === "completed") {
      return cardStatus === "completed";
    }
    if (currentStatus === "on hold") {
      return cardStatus === "on hold" || cardStatus === "on-hold";
    }
    if (currentStatus === "dropped") {
      return cardStatus === "dropped";
    }
    return cardStatus === currentStatus;
  }

  function buildLibraryReturnUrl() {
    const params = new URLSearchParams();
    if (currentStatus && currentStatus !== "all") params.set("status", currentStatus);
    if (currentType && currentType !== "all") params.set("type", currentType);
    if (currentSeason && currentSeason !== "all") params.set("season", currentSeason);
    if (currentYear && currentYear !== "all") params.set("year", currentYear);
    if (currentSort && currentSort !== "last_added") params.set("sort", currentSort);
    if (selectedGenres.size > 0) params.set("genres", Array.from(selectedGenres).join(","));
    if (currentSearch && currentSearch.trim()) params.set("q", currentSearch.trim());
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

  function applyFilters() {
    if (filterSeasonSelect) currentSeason = filterSeasonSelect.value.toLowerCase();
    if (filterTypeSelect) currentType = filterTypeSelect.value.toLowerCase();
    if (filterYearSelect) currentYear = filterYearSelect.value;
    if (searchInput) currentSearch = searchInput.value;

    const cards = libraryGrid.querySelectorAll(".media-card");
    let matchCount = 0;
    const query = currentSearch.trim().toLowerCase();
    const queryClean = normalizeSearch(query);

    cards.forEach((card) => {
      const cardType = (card.dataset.type || "").toLowerCase().trim();
      const cardStatus = (card.dataset.status || "").toLowerCase().trim();
      const cardYear = (card.dataset.year || "").trim();
      const cardTitle = (card.dataset.title || card.querySelector(".card-title")?.textContent || "").toLowerCase().trim();
      const cardTitleClean = normalizeSearch(cardTitle);

      const cardGenresRaw = (card.dataset.genres || "").toLowerCase();
      const cardGenres = cardGenresRaw.split(",").map((s) => s.trim()).filter(Boolean);

      // Status Match
      const statusMatches = statusMatchesCard(cardStatus);

      // Type Match
      const typeMatches = currentType === "all" || cardType === currentType;

      // Season Match
      const cardSeason = (card.dataset.season || "").toLowerCase().trim();
      const seasonMatches = currentSeason === "all" || cardSeason === currentSeason;

      // Year Match
      let yearMatches = true;
      if (currentYear !== "all") {
        if (currentYear === "older") {
          const y = parseInt(cardYear, 10);
          yearMatches = !isNaN(y) && y < 2020;
        } else {
          yearMatches = cardYear === currentYear;
        }
      }

      // Genre Match
      let genreMatches = true;
      if (selectedGenres.size > 0) {
        genreMatches = Array.from(selectedGenres).every((g) =>
          cardGenres.some((cg) => cg === g || cg.includes(g) || g.includes(cg))
        );
      }

      // Search Query Match
      const searchMatches = !query || cardTitle.includes(query) || cardTitleClean.includes(queryClean);

      const isVisible = statusMatches && typeMatches && seasonMatches && yearMatches && genreMatches && searchMatches;
      card.style.display = isVisible ? "" : "none";
      if (isVisible) matchCount++;
    });

    if (noMatchState) {
      if (matchCount === 0 && cards.length > 0) {
        if (query) {
          noMatchState.textContent = `No titles found matching "${currentSearch.trim()}".`;
        } else {
          noMatchState.textContent = "No titles found matching the selected filters.";
        }
        noMatchState.style.display = "block";
      } else {
        noMatchState.style.display = "none";
      }
    }

    syncUrlAndCardLinks();
  }

  // Status Pills Click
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

  // Sort Select Change
  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      currentSort = sortSelect.value;
      sortLibraryCards(currentSort);
      syncUrlAndCardLinks();
    });
  }

  // Search Input & Clear
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentSearch = searchInput.value;
      if (searchClearBtn) {
        searchClearBtn.hidden = !currentSearch.trim();
      }
      applyFilters();
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyFilters();
      } else if (e.key === "Escape") {
        searchInput.value = "";
        currentSearch = "";
        if (searchClearBtn) searchClearBtn.hidden = true;
        applyFilters();
      }
    });
  }

  if (searchBtn) {
    searchBtn.addEventListener("click", () => {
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
      applyFilters();
    });
  }

  // Type Dropdown Change
  if (filterTypeSelect) {
    filterTypeSelect.addEventListener("change", () => {
      currentType = filterTypeSelect.value.toLowerCase();
      applyFilters();
    });
  }

  // Season Dropdown Change
  if (filterSeasonSelect) {
    filterSeasonSelect.addEventListener("change", () => {
      currentSeason = filterSeasonSelect.value.toLowerCase();
      applyFilters();
    });
  }

  // Year Dropdown Change
  if (filterYearSelect) {
    filterYearSelect.addEventListener("change", () => {
      currentYear = filterYearSelect.value;
      applyFilters();
    });
  }

  // Genre Chips Click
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

  // Reset All Button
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
      sortLibraryCards("last_added");

      applyFilters();
    });
  }

  // Apply Filters Button
  if (applyFiltersBtn) {
    applyFiltersBtn.addEventListener("click", () => {
      applyFilters();
    });
  }

  // Track detail click for scroll preservation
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

  // Restore State from URL
  const urlParams = new URLSearchParams(window.location.search);
  const initialStatus = urlParams.get("status");
  const initialType = urlParams.get("type") || urlParams.get("tab");
  const initialSeason = urlParams.get("season");
  const initialYear = urlParams.get("year");
  const initialSort = urlParams.get("sort");
  const initialGenres = urlParams.get("genres");
  const initialSearch = urlParams.get("q") || "";

  if (initialStatus) {
    currentStatus = initialStatus.toLowerCase();
    if (statusPillsContainer) {
      statusPillsContainer.querySelectorAll(".watchlist-status-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.status.toLowerCase() === currentStatus);
      });
    }
  }

  if (initialType && filterTypeSelect) {
    currentType = initialType.toLowerCase();
    filterTypeSelect.value = currentType;
  }

  if (initialSeason && filterSeasonSelect) {
    currentSeason = initialSeason.toLowerCase();
    filterSeasonSelect.value = currentSeason;
  }

  if (initialYear && filterYearSelect) {
    currentYear = initialYear;
    filterYearSelect.value = currentYear;
  }

  if (initialSort && sortSelect) {
    currentSort = initialSort;
    sortSelect.value = currentSort;
  }

  if (initialGenres && genreContainer) {
    const gList = initialGenres.split(",").map((s) => s.trim().toLowerCase());
    gList.forEach((g) => selectedGenres.add(g));
    genreContainer.querySelectorAll(".watchlist-genre-btn").forEach((b) => {
      b.classList.toggle("active", selectedGenres.has((b.dataset.genre || "").toLowerCase()));
    });
  }

  if (initialSearch) {
    currentSearch = initialSearch;
    if (searchInput) searchInput.value = currentSearch;
    if (searchClearBtn) searchClearBtn.hidden = !currentSearch.trim();
  }

  if (currentSort !== "last_added") {
    sortLibraryCards(currentSort);
  }

  applyFilters();

  // Scroll Restoration
  try {
    const rawScroll = sessionStorage.getItem(LIBRARY_SCROLL_KEY);
    if (rawScroll) {
      sessionStorage.removeItem(LIBRARY_SCROLL_KEY);
      const saved = JSON.parse(rawScroll);
      if (saved && saved.url === buildLibraryReturnUrl() && typeof saved.y === "number" && saved.y > 0) {
        const scrollFn = () => window.scrollTo(0, saved.y);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(scrollFn);
        } else {
          scrollFn();
        }
      }
    }
  } catch (err) {}
})();
