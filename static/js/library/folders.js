/**
 * ReNote Folders & Multi-Select Management
 * Handles folder creation, title addition, selection mode, and bulk deletion.
 */

document.addEventListener('DOMContentLoaded', () => {
  // ---------------------------------------------------------------------------
  // Modal Utilities
  // ---------------------------------------------------------------------------
  function openModal(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('img[data-src]').forEach((img) => {
      if (!img.getAttribute('src')) {
        img.src = img.dataset.src;
      }
      img.removeAttribute('data-src');
    });
    modalEl.removeAttribute('hidden');
    document.body.classList.add('modal-open');
    const firstInput = modalEl.querySelector('input:not([type="hidden"]), textarea');
    if (firstInput) {
      setTimeout(() => firstInput.focus(), 60);
    }
  }

  function closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.setAttribute('hidden', '');
    document.body.classList.remove('modal-open');
  }

  // Close modals on Escape key or clicking outside dialog
  document.querySelectorAll('.custom-modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        closeModal(backdrop);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.custom-modal-backdrop:not([hidden])').forEach((modal) => {
        closeModal(modal);
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 1. Create New Folder Modal & Form
  // ---------------------------------------------------------------------------
  const newFolderModal = document.getElementById('newFolderModal');
  const btnOpenNewFolder = document.getElementById('btnOpenNewFolderModal');
  const btnOpenNewFolderEmpty = document.getElementById('btnOpenNewFolderModalEmpty');
  const btnCloseNewFolder = document.getElementById('btnCloseNewFolderModal');
  const btnCancelNewFolder = document.getElementById('btnCancelNewFolder');
  const folderNameInput = document.getElementById('folderNameInput');
  const folderDescInput = document.getElementById('folderDescInput');
  const folderNameCharCount = document.getElementById('folderNameCharCount');
  const folderDescCharCount = document.getElementById('folderDescCharCount');

  if (btnOpenNewFolder) {
    btnOpenNewFolder.addEventListener('click', () => openModal(newFolderModal));
  }
  if (btnOpenNewFolderEmpty) {
    btnOpenNewFolderEmpty.addEventListener('click', () => openModal(newFolderModal));
  }
  if (btnCloseNewFolder) {
    btnCloseNewFolder.addEventListener('click', () => closeModal(newFolderModal));
  }
  if (btnCancelNewFolder) {
    btnCancelNewFolder.addEventListener('click', () => closeModal(newFolderModal));
  }

  // Character counters
  if (folderNameInput && folderNameCharCount) {
    folderNameInput.addEventListener('input', () => {
      folderNameCharCount.textContent = folderNameInput.value.length;
    });
  }
  if (folderDescInput && folderDescCharCount) {
    folderDescInput.addEventListener('input', () => {
      folderDescCharCount.textContent = folderDescInput.value.length;
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Folder Detail: Multi-Select Mode & Bulk Removal
  // ---------------------------------------------------------------------------
  const folderMain = document.getElementById('folderDetailMain');
  const folderItemsGrid = document.getElementById('folderItemsGrid');
  const btnToggleEditMode = document.getElementById('btnToggleEditMode');
  const multiSelectToolbar = document.getElementById('multiSelectToolbar');
  const selectedCountDisplay = document.getElementById('selectedCountDisplay');
  const btnToggleSelectAll = document.getElementById('btnToggleSelectAll');
  const btnDeleteSelected = document.getElementById('btnDeleteSelected');
  const btnExitEditMode = document.getElementById('btnExitEditMode');
  const folderCountBadge = document.getElementById('folderItemsCountBadge');
  const folderDynamicEmptyState = document.getElementById('folderDynamicEmptyState');

  let isEditMode = false;

  function updateSelectionState() {
    if (!folderItemsGrid) return;
    const cards = Array.from(folderItemsGrid.querySelectorAll('.folder-item-card'));
    const visibleCards = cards.filter((card) => card.style.display !== 'none');
    const selectedCards = cards.filter((card) => card.classList.contains('is-selected'));
    const count = selectedCards.length;

    if (selectedCountDisplay) {
      selectedCountDisplay.textContent = `${count} selected`;
    }

    if (btnDeleteSelected) {
      btnDeleteSelected.disabled = count === 0;
      const span = btnDeleteSelected.querySelector('span');
      if (span) {
        span.textContent = count > 0 ? `Delete Selected (${count})` : 'Delete Selected';
      }
    }

    if (btnToggleSelectAll) {
      const visibleSelected = visibleCards.filter((card) => card.classList.contains('is-selected'));
      if (visibleCards.length > 0 && visibleSelected.length === visibleCards.length) {
        btnToggleSelectAll.textContent = 'Deselect All';
      } else {
        btnToggleSelectAll.textContent = 'Select All';
      }
    }
  }

  function setEditMode(enable) {
    isEditMode = enable;
    if (!folderItemsGrid) return;

    if (isEditMode) {
      folderItemsGrid.classList.add('edit-mode');
      if (multiSelectToolbar) {
        multiSelectToolbar.removeAttribute('hidden');
      }
      if (btnToggleEditMode) {
        btnToggleEditMode.classList.add('active');
        const label = document.getElementById('btnEditLabel');
        if (label) label.textContent = 'Editing...';
      }
    } else {
      folderItemsGrid.classList.remove('edit-mode');
      if (multiSelectToolbar) {
        multiSelectToolbar.setAttribute('hidden', '');
      }
      if (btnToggleEditMode) {
        btnToggleEditMode.classList.remove('active');
        const label = document.getElementById('btnEditLabel');
        if (label) label.textContent = 'Edit';
      }
      // Clear all selected states when exiting
      folderItemsGrid.querySelectorAll('.folder-item-card.is-selected').forEach((card) => {
        card.classList.remove('is-selected');
      });
    }
    updateSelectionState();
  }

  if (btnToggleEditMode) {
    btnToggleEditMode.addEventListener('click', () => {
      setEditMode(!isEditMode);
    });
  }

  if (btnExitEditMode) {
    btnExitEditMode.addEventListener('click', () => {
      setEditMode(false);
    });
  }

  // Handle card click inside folder items grid
  if (folderItemsGrid) {
    folderItemsGrid.addEventListener('click', (e) => {
      if (!isEditMode) return;

      const card = e.target.closest('.folder-item-card');
      if (!card) return;

      // Prevent navigating link in edit mode
      e.preventDefault();
      e.stopPropagation();

      card.classList.toggle('is-selected');
      updateSelectionState();
    });
  }

  // Select All / Deselect All (visible cards only)
  if (btnToggleSelectAll && folderItemsGrid) {
    btnToggleSelectAll.addEventListener('click', () => {
      const cards = Array.from(folderItemsGrid.querySelectorAll('.folder-item-card')).filter((c) => c.style.display !== 'none');
      if (cards.length === 0) return;
      const allSelected = cards.every((card) => card.classList.contains('is-selected'));

      cards.forEach((card) => {
        if (allSelected) {
          card.classList.remove('is-selected');
        } else {
          card.classList.add('is-selected');
        }
      });
      updateSelectionState();
    });
  }

  // Bulk Delete Action ("Delete all at once")
  if (btnDeleteSelected && folderMain) {
    btnDeleteSelected.addEventListener('click', async () => {
      const selectedCards = Array.from(folderItemsGrid.querySelectorAll('.folder-item-card.is-selected'));
      const count = selectedCards.length;
      if (count === 0) return;

      const confirmMsg = count === 1
        ? 'Remove this title from this folder?'
        : `Remove all ${count} selected titles from this folder?`;

      if (!window.confirm(confirmMsg)) return;

      const itemIds = selectedCards.map((card) => card.getAttribute('data-item-id')).filter(Boolean);
      const removedLogIds = selectedCards.map((card) => card.getAttribute('data-log-id')).filter(Boolean);
      const removeUrl = folderMain.getAttribute('data-remove-url');
      const addUrl = folderMain.getAttribute('data-add-url');
      const csrfToken = folderMain.getAttribute('data-csrf') || (document.querySelector('[name=csrfmiddlewaretoken]')?.value);

      btnDeleteSelected.disabled = true;
      btnDeleteSelected.querySelector('span').textContent = 'Removing...';

      try {
        const response = await fetch(removeUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': csrfToken,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ item_ids: itemIds }),
        });

        const data = await response.json();

        if (response.ok && data.success) {
          // Animate and remove cards
          selectedCards.forEach((card) => {
            card.classList.add('item-removing');
          });

          setTimeout(() => {
            selectedCards.forEach((card) => card.remove());

            // Recalculate remaining cards
            const remainingCards = folderItemsGrid.querySelectorAll('.folder-item-card');
            const remainingCount = remainingCards.length;

            if (folderCountBadge) {
              folderCountBadge.textContent = `${remainingCount} title${remainingCount !== 1 ? 's' : ''}`;
            }

            if (remainingCount === 0) {
              setEditMode(false);
              folderItemsGrid.style.display = 'none';
              if (btnToggleEditMode) btnToggleEditMode.style.display = 'none';
              if (folderDynamicEmptyState) folderDynamicEmptyState.style.display = 'flex';
            } else {
              updateSelectionState();
              setEditMode(false);
            }

            if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function' && addUrl && removedLogIds.length > 0) {
              window.ReNoteUX.showToast({
                message: `Removed ${count} title${count !== 1 ? 's' : ''} from folder`,
                onUndo: async () => {
                  const undoResp = await fetch(addUrl, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'X-CSRFToken': csrfToken,
                      'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: JSON.stringify({ log_ids: removedLogIds }),
                  });
                  if (undoResp.ok) {
                    window.location.reload();
                  }
                },
              });
            }
          }, 300);
        } else {
          alert('Could not remove selected titles. Please try again.');
          btnDeleteSelected.disabled = false;
          updateSelectionState();
        }
      } catch (err) {
        console.error('Error removing items:', err);
        alert('A network error occurred. Please refresh and try again.');
        btnDeleteSelected.disabled = false;
        updateSelectionState();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 2.1 Folder Items Filtering & Sorting (Dango Watchlist Pattern)
  // ---------------------------------------------------------------------------
  const statusPillsContainer = document.getElementById("watchlistStatusPills");
  const sortSelect = document.getElementById("watchlistSortSelect");
  const searchInput = document.getElementById("watchlistSearchInput");
  const searchClearBtn = document.getElementById("watchlistSearchClearBtn");
  const searchBtn = document.getElementById("watchlistSearchBtn");
  const filterToggleBtn = document.getElementById("filterToggleBtn");
  const advancedFilters = document.getElementById("advancedFilters");
  const filterTypeSelect = document.getElementById("filterTypeSelect");
  const filterSeasonSelect = document.getElementById("filterSeasonSelect");
  const filterYearSelect = document.getElementById("filterYearSelect");
  const genreContainer = document.getElementById("watchlistGenreContainer");
  const resetFiltersBtn = document.getElementById("resetFiltersBtn");
  const applyFiltersBtn = document.getElementById("applyFiltersBtn");
  const folderNoMatches = document.getElementById("folderNoMatches");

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

  // Sort Folder Cards
  function sortFolderCards(sortBy) {
    if (!folderItemsGrid) return;
    const cards = Array.from(folderItemsGrid.querySelectorAll(".folder-item-card"));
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

    cards.forEach((card) => folderItemsGrid.appendChild(card));
  }

  function statusMatchesCard(cardStatus) {
    if (currentStatus === "all") return true;
    if (currentStatus === "in_progress" || currentStatus === "watching") {
      return cardStatus === "watching" || cardStatus === "reading" || cardStatus === "listening" || cardStatus === "in_progress";
    }
    if (currentStatus === "planned") {
      return cardStatus === "plan to watch" || cardStatus === "plan to read" || cardStatus === "plan to listen" || cardStatus === "planned";
    }
    if (currentStatus === "completed") {
      return cardStatus === "completed";
    }
    if (currentStatus === "on hold" || currentStatus === "on-hold") {
      return cardStatus === "on hold" || cardStatus === "on-hold";
    }
    if (currentStatus === "dropped") {
      return cardStatus === "dropped";
    }
    return cardStatus === currentStatus;
  }

  function buildFolderReturnUrl() {
    const params = new URLSearchParams();
    if (currentStatus && currentStatus !== "all") params.set("status", currentStatus);
    if (currentType && currentType !== "all") params.set("type", currentType);
    if (currentSeason && currentSeason !== "all") params.set("season", currentSeason);
    if (currentYear && currentYear !== "all") params.set("year", currentYear);
    if (currentSort && currentSort !== "last_added") params.set("sort", currentSort);
    if (selectedGenres.size > 0) params.set("genres", Array.from(selectedGenres).join(","));
    if (currentSearch && currentSearch.trim()) params.set("q", currentSearch.trim());
    const qs = params.toString();
    const basePath = window.location.pathname || "/library/folders/";
    return qs ? `${basePath}?${qs}` : basePath;
  }

  function syncFolderUrlAndCardLinks() {
    if (!folderItemsGrid) return;
    const returnUrl = buildFolderReturnUrl();
    if (window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", returnUrl);
    }
    const encoded = encodeURIComponent(returnUrl);
    folderItemsGrid.querySelectorAll(".card-cover-link, .card-title-link").forEach((link) => {
      if (!link.dataset.baseHref) {
        link.dataset.baseHref = (link.getAttribute("href") || "").split("?")[0];
      }
      if (link.dataset.baseHref) {
        link.setAttribute("href", `${link.dataset.baseHref}?back=${encoded}`);
      }
    });
  }

  function restoreFolderFiltersFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const st = (params.get("status") || "all").toLowerCase();
    const tp = (params.get("type") || "all").toLowerCase();
    const sn = (params.get("season") || "all").toLowerCase();
    const yr = params.get("year") || "all";
    const srt = params.get("sort") || "last_added";
    const q = params.get("q") || "";
    const genresRaw = params.get("genres") || "";

    currentStatus = st;
    if (statusPillsContainer) {
      statusPillsContainer.querySelectorAll(".watchlist-status-btn").forEach((b) => {
        b.classList.toggle("active", (b.dataset.status || "all").toLowerCase() === st);
      });
    }
    currentType = tp;
    if (filterTypeSelect) filterTypeSelect.value = tp;
    currentSeason = sn;
    if (filterSeasonSelect) filterSeasonSelect.value = sn;
    currentYear = yr;
    if (filterYearSelect) filterYearSelect.value = yr;
    currentSort = srt;
    if (sortSelect) sortSelect.value = srt;
    currentSearch = q;
    if (searchInput) searchInput.value = q;
    if (searchClearBtn) searchClearBtn.hidden = !q.trim();

    selectedGenres.clear();
    genresRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).forEach((g) => selectedGenres.add(g));
    if (genreContainer) {
      genreContainer.querySelectorAll(".watchlist-genre-btn").forEach((b) => {
        b.classList.toggle("active", selectedGenres.has((b.dataset.genre || "").toLowerCase()));
      });
    }
  }

  function applyFolderFilters() {
    if (!folderItemsGrid) return;

    if (filterSeasonSelect) currentSeason = filterSeasonSelect.value.toLowerCase();
    if (filterTypeSelect) currentType = filterTypeSelect.value.toLowerCase();
    if (filterYearSelect) currentYear = filterYearSelect.value;
    if (searchInput) currentSearch = searchInput.value;

    const cards = folderItemsGrid.querySelectorAll(".folder-item-card");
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

    if (folderNoMatches) {
      if (matchCount === 0 && cards.length > 0) {
        if (query) {
          folderNoMatches.textContent = `No titles found matching "${currentSearch.trim()}".`;
        } else {
          folderNoMatches.textContent = "No titles found matching the selected filters.";
        }
        folderNoMatches.style.display = "block";
      } else {
        folderNoMatches.style.display = "none";
      }
    }

    if (typeof updateSelectionState === "function") {
      updateSelectionState();
    }
    syncFolderUrlAndCardLinks();
  }

  // Status Pills Click
  if (statusPillsContainer) {
    statusPillsContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".watchlist-status-btn");
      if (!btn) return;
      statusPillsContainer.querySelectorAll(".watchlist-status-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentStatus = (btn.dataset.status || "all").toLowerCase();
      applyFolderFilters();
    });
  }

  // Sort Select Change
  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      currentSort = sortSelect.value;
      sortFolderCards(currentSort);
      syncFolderUrlAndCardLinks();
    });
  }

  // Search Input & Clear
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentSearch = searchInput.value;
      if (searchClearBtn) {
        searchClearBtn.hidden = !currentSearch.trim();
      }
      applyFolderFilters();
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyFolderFilters();
      } else if (e.key === "Escape") {
        searchInput.value = "";
        currentSearch = "";
        if (searchClearBtn) searchClearBtn.hidden = true;
        applyFolderFilters();
      }
    });
  }

  if (searchBtn) {
    searchBtn.addEventListener("click", () => {
      applyFolderFilters();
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
      applyFolderFilters();
    });
  }

  // Type Dropdown Change
  if (filterTypeSelect) {
    filterTypeSelect.addEventListener("change", () => {
      currentType = filterTypeSelect.value.toLowerCase();
      applyFolderFilters();
    });
  }

  // Season Dropdown Change
  if (filterSeasonSelect) {
    filterSeasonSelect.addEventListener("change", () => {
      currentSeason = filterSeasonSelect.value.toLowerCase();
      applyFolderFilters();
    });
  }

  // Year Dropdown Change
  if (filterYearSelect) {
    filterYearSelect.addEventListener("change", () => {
      currentYear = filterYearSelect.value;
      applyFolderFilters();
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
      applyFolderFilters();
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
      sortFolderCards("last_added");

      applyFolderFilters();
    });
  }

  // Apply Filters Button
  if (applyFiltersBtn) {
    applyFiltersBtn.addEventListener("click", () => {
      applyFolderFilters();
    });
  }

  if (folderItemsGrid) {
    // File-Manager List View Mode Switcher (shared preference with Library)
    const viewSwitcher = document.getElementById("listViewSwitcher");
    const VIEW_MODE_KEY = "renote_list_view_mode";
    const VALID_MODES = ["grid", "list-detailed", "list-compact", "list-text"];

    function applyFolderViewMode(mode) {
      const chosen = VALID_MODES.includes(mode) ? mode : "grid";
      VALID_MODES.forEach((m) => folderItemsGrid.classList.remove(`view-${m}`));
      folderItemsGrid.classList.add(`view-${chosen}`);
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
        applyFolderViewMode(btn.dataset.viewMode);
      });
    }
    try {
      applyFolderViewMode(localStorage.getItem(VIEW_MODE_KEY) || "grid");
    } catch (_e) {
      applyFolderViewMode("grid");
    }

    restoreFolderFiltersFromUrl();
    if (currentSort && currentSort !== "last_added") {
      sortFolderCards(currentSort);
    }
    applyFolderFilters();

    const folderId = folderMain ? folderMain.getAttribute("data-folder-id") : "default";
    const runFolderNewBadges = () => {
      if (window.ReNoteUX && typeof window.ReNoteUX.applyNewBadges === "function") {
        window.ReNoteUX.applyNewBadges(folderItemsGrid, `folder_${folderId}`);
      }
    };
    if (document.readyState === "complete") {
      runFolderNewBadges();
    } else {
      window.addEventListener("load", runFolderNewBadges, { once: true });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Add Titles to Folder Modal
  // ---------------------------------------------------------------------------
  const addTitlesModal = document.getElementById('addTitlesModal');
  const btnOpenAddTitlesModal = document.getElementById('btnOpenAddTitlesModal');
  const btnOpenAddTitlesModalEmpty = document.getElementById('btnOpenAddTitlesModalEmpty');
  const btnCloseAddTitlesModal = document.getElementById('btnCloseAddTitlesModal');
  const btnCancelAddTitles = document.getElementById('btnCancelAddTitles');
  const btnCancelAddTitlesEmpty = document.getElementById('btnCancelAddTitlesEmpty');
  const addTitlesSearchInput = document.getElementById('addTitlesSearchInput');
  const btnAddTitlesSearchClear = document.getElementById('btnAddTitlesSearchClear');
  const availableTitlesList = document.getElementById('availableTitlesList');
  const btnModalSelectAllAvailable = document.getElementById('btnModalSelectAllAvailable');
  const btnSubmitAddTitles = document.getElementById('btnSubmitAddTitles');
  const modalNoResultsMsg = document.getElementById('modalNoResultsMsg');
  const availableTitlesCount = document.getElementById('availableTitlesCount');

  if (btnOpenAddTitlesModal) {
    btnOpenAddTitlesModal.addEventListener('click', () => openModal(addTitlesModal));
  }
  if (btnOpenAddTitlesModalEmpty) {
    btnOpenAddTitlesModalEmpty.addEventListener('click', () => openModal(addTitlesModal));
  }
  if (btnCloseAddTitlesModal) {
    btnCloseAddTitlesModal.addEventListener('click', () => closeModal(addTitlesModal));
  }
  if (btnCancelAddTitles) {
    btnCancelAddTitles.addEventListener('click', () => closeModal(addTitlesModal));
  }
  if (btnCancelAddTitlesEmpty) {
    btnCancelAddTitlesEmpty.addEventListener('click', () => closeModal(addTitlesModal));
  }

  function updateAddTitlesModalSelection() {
    if (!availableTitlesList || !btnSubmitAddTitles) return;
    const checkedCheckboxes = availableTitlesList.querySelectorAll('.available-checkbox:checked');
    const count = checkedCheckboxes.length;

    btnSubmitAddTitles.disabled = count === 0;
    btnSubmitAddTitles.textContent = count > 0 ? `Add Selected (${count})` : 'Add Selected (0)';

    // Update parent item styles
    availableTitlesList.querySelectorAll('.available-title-item').forEach((item) => {
      const cb = item.querySelector('.available-checkbox');
      if (cb && cb.checked) {
        item.classList.add('selected');
      } else {
        item.classList.remove('selected');
      }
    });
  }

  if (availableTitlesList) {
    availableTitlesList.addEventListener('change', (e) => {
      if (e.target.matches('.available-checkbox')) {
        updateAddTitlesModalSelection();
      }
    });
  }

  // Filter titles inside Add Titles Modal
  if (addTitlesSearchInput && availableTitlesList) {
    addTitlesSearchInput.addEventListener('input', () => {
      const query = addTitlesSearchInput.value.trim().toLowerCase();
      const items = Array.from(availableTitlesList.querySelectorAll('.available-title-item'));
      let visibleCount = 0;

      if (btnAddTitlesSearchClear) {
        btnAddTitlesSearchClear.hidden = query.length === 0;
      }

      items.forEach((item) => {
        const title = item.getAttribute('data-title') || '';
        const type = item.getAttribute('data-type') || '';
        const matches = query === '' || title.includes(query) || type.includes(query);

        item.style.display = matches ? 'flex' : 'none';
        if (matches) visibleCount++;
      });

      if (modalNoResultsMsg) {
        modalNoResultsMsg.style.display = visibleCount === 0 ? 'block' : 'none';
      }
      if (availableTitlesCount) {
        availableTitlesCount.textContent = `${visibleCount} available`;
      }
    });

    if (btnAddTitlesSearchClear) {
      btnAddTitlesSearchClear.addEventListener('click', () => {
        addTitlesSearchInput.value = '';
        addTitlesSearchInput.dispatchEvent(new Event('input'));
        addTitlesSearchInput.focus();
      });
    }
  }

  // Select all visible items in Add Titles Modal
  if (btnModalSelectAllAvailable && availableTitlesList) {
    btnModalSelectAllAvailable.addEventListener('click', () => {
      const visibleCheckboxes = Array.from(availableTitlesList.querySelectorAll('.available-title-item'))
        .filter((item) => item.style.display !== 'none')
        .map((item) => item.querySelector('.available-checkbox'))
        .filter(Boolean);

      const allChecked = visibleCheckboxes.length > 0 && visibleCheckboxes.every((cb) => cb.checked);

      visibleCheckboxes.forEach((cb) => {
        cb.checked = !allChecked;
      });

      btnModalSelectAllAvailable.textContent = allChecked ? 'Select All' : 'Deselect All';
      updateAddTitlesModalSelection();
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Delete Folder Confirmation Modal
  // ---------------------------------------------------------------------------
  const deleteFolderModal = document.getElementById('deleteFolderModal');
  const btnOpenDeleteFolderModal = document.getElementById('btnOpenDeleteFolderModal');
  const btnCloseDeleteFolderModal = document.getElementById('btnCloseDeleteFolderModal');
  const btnCancelDeleteFolder = document.getElementById('btnCancelDeleteFolder');

  if (btnOpenDeleteFolderModal) {
    btnOpenDeleteFolderModal.addEventListener('click', () => openModal(deleteFolderModal));
  }
  if (btnCloseDeleteFolderModal) {
    btnCloseDeleteFolderModal.addEventListener('click', () => closeModal(deleteFolderModal));
  }
  if (btnCancelDeleteFolder) {
    btnCancelDeleteFolder.addEventListener('click', () => closeModal(deleteFolderModal));
  }

  // ---------------------------------------------------------------------------
  // 4b. Segmented Visibility Option Cards & Folder Rename/Share Modal
  // ---------------------------------------------------------------------------
  document.querySelectorAll('.visibility-option-grid').forEach((grid) => {
    const targetId = grid.dataset.targetInput;
    const targetInput = targetId ? document.getElementById(targetId) : null;
    const cards = Array.from(grid.querySelectorAll('.visibility-option-card'));
    cards.forEach((card) => {
      card.addEventListener('click', () => {
        if (card.disabled) return;
        cards.forEach((c) => {
          const active = c === card;
          c.classList.toggle('is-selected', active);
          c.setAttribute('aria-checked', active ? 'true' : 'false');
        });
        if (targetInput) {
          targetInput.value = card.dataset.vis || 'private';
        }
      });
    });
  });

  const folderSettingsModal = document.getElementById('folderSettingsModal');
  const btnOpenFolderSettingsModal = document.getElementById('btnOpenFolderSettingsModal');
  const btnCloseFolderSettingsModal = document.getElementById('btnCloseFolderSettingsModal');
  const btnCancelFolderSettings = document.getElementById('btnCancelFolderSettings');
  const folderSettingsForm = document.getElementById('folderSettingsForm');
  const copyFolderShareUrlBtn = document.getElementById('copyFolderShareUrlBtn');
  const folderShareUrlInput = document.getElementById('folderShareUrlInput');
  const quickCopyFolderLinkBtn = document.getElementById('quickCopyFolderLinkBtn');

  if (btnOpenFolderSettingsModal) {
    btnOpenFolderSettingsModal.addEventListener('click', () => {
      const feedbackEl = document.getElementById('folderSettingsFeedback');
      if (feedbackEl) feedbackEl.textContent = '';
      openModal(folderSettingsModal);
    });
  }
  if (btnCloseFolderSettingsModal) {
    btnCloseFolderSettingsModal.addEventListener('click', () => closeModal(folderSettingsModal));
  }
  if (btnCancelFolderSettings) {
    btnCancelFolderSettings.addEventListener('click', () => closeModal(folderSettingsModal));
  }
  if (copyFolderShareUrlBtn && folderShareUrlInput) {
    copyFolderShareUrlBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(folderShareUrlInput.value);
        copyFolderShareUrlBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyFolderShareUrlBtn.textContent = 'Copy';
        }, 1500);
      } catch (_err) {
        folderShareUrlInput.select();
      }
    });
  }
  if (quickCopyFolderLinkBtn) {
    quickCopyFolderLinkBtn.addEventListener('click', async () => {
      const shareUrl = quickCopyFolderLinkBtn.dataset.url || '';
      if (!shareUrl) return;
      try {
        await navigator.clipboard.writeText(shareUrl);
        quickCopyFolderLinkBtn.textContent = 'Copied!';
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
          window.ReNoteUX.showToast({ message: 'Share link copied to clipboard!' });
        }
        setTimeout(() => {
          quickCopyFolderLinkBtn.textContent = 'Copy Link';
        }, 1600);
      } catch (_err) {
        // Fallback: open modal so user can manually select the link
        openModal(folderSettingsModal);
      }
    });
  }

  if (folderSettingsForm && folderSettingsModal) {
    folderSettingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const updateUrl = folderSettingsModal.dataset.updateUrl;
      const csrfInput = folderSettingsForm.querySelector('[name=csrfmiddlewaretoken]');
      const saveBtn = document.getElementById('btnSaveFolderSettings');
      const feedbackEl = document.getElementById('folderSettingsFeedback');
      const nameVal = (document.getElementById('editFolderNameInput')?.value || '').trim();
      const descVal = (document.getElementById('editFolderDescInput')?.value || '').trim();
      const visInput = document.getElementById('editFolderVisibilitySelect');
      const visVal = visInput ? visInput.value : 'private';

      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
      }
      if (feedbackEl) feedbackEl.textContent = '';

      try {
        const res = await fetch(updateUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': csrfInput ? csrfInput.value : '',
          },
          body: JSON.stringify({
            name: nameVal,
            description: descVal,
            visibility: visVal,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (feedbackEl) {
            feedbackEl.textContent = data.error || 'Could not update folder.';
            feedbackEl.className = 'folder-settings-feedback is-error';
          }
          return;
        }
        const headingName = document.getElementById('folderHeadingName');
        const headingDesc = document.getElementById('folderHeadingDesc');
        const visBadge = document.getElementById('folderVisibilityBadge');
        const shareBox = document.getElementById('folderShareLinkBox');
        const quickShareBar = document.getElementById('folderQuickShareBar');
        const quickOpenGuestLink = document.getElementById('quickOpenGuestLink');
        const quickDownloadQrLink = document.getElementById('quickDownloadQrLink');
        const modalDownloadQrLink = document.getElementById('downloadFolderQrLink');
        const modalPreviewLink = document.getElementById('openFolderGuestPreviewLink');

        if (headingName) headingName.textContent = data.name;
        const bcName = document.getElementById('folderBreadcrumbName');
        if (bcName) bcName.textContent = data.name;
        document.title = `${data.name} — renote`;
        if (headingDesc) {
          if (data.description) {
            headingDesc.textContent = data.description;
          } else {
            const count = folderItemsGrid ? folderItemsGrid.querySelectorAll('.folder-item-card').length : 0;
            headingDesc.textContent = `Track and manage this collection · ${count} title${count !== 1 ? 's' : ''}`;
          }
        }
        if (visBadge) {
          const cap = data.visibility.charAt(0).toUpperCase() + data.visibility.slice(1);
          visBadge.innerHTML = `<span class="vis-dot"></span>${cap}`;
          visBadge.className = `visibility-badge visibility-${data.visibility}`;
        }
        if (shareBox && folderShareUrlInput) {
          if (data.share_url) {
            shareBox.hidden = false;
            folderShareUrlInput.value = data.share_url;
            if (modalDownloadQrLink && data.qr_png_url) modalDownloadQrLink.href = `${data.qr_png_url}?download=1`;
            if (modalPreviewLink) modalPreviewLink.href = data.share_url;
          } else {
            shareBox.hidden = true;
            folderShareUrlInput.value = '';
          }
        }
        if (quickShareBar) {
          if (data.share_url) {
            quickShareBar.hidden = false;
            if (quickCopyFolderLinkBtn) quickCopyFolderLinkBtn.dataset.url = data.share_url;
            if (quickOpenGuestLink) quickOpenGuestLink.href = data.share_url;
            if (quickDownloadQrLink && data.qr_png_url) quickDownloadQrLink.href = `${data.qr_png_url}?download=1`;
          } else {
            quickShareBar.hidden = true;
          }
        }
        // Automatically close the modal after saving cleanly
        closeModal(folderSettingsModal);
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
          window.ReNoteUX.showToast({ message: `Saved "${data.name}" (${data.visibility})` });
        }
      } catch (_err) {
        if (feedbackEl) {
          feedbackEl.textContent = 'Network error updating folder.';
          feedbackEl.className = 'folder-settings-feedback is-error';
        }
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save Changes';
        }
      }
    });
  }

  // Duplicate form submission protection on folder mutations
  if (window.ReNoteUX && typeof window.ReNoteUX.bindOnceSubmit === 'function') {
    window.ReNoteUX.bindOnceSubmit(document.getElementById('newFolderForm'), 'Creating…');
    window.ReNoteUX.bindOnceSubmit(document.getElementById('addTitlesForm'), 'Adding…');
    window.ReNoteUX.bindOnceSubmit(document.querySelector('.modal-delete-folder-form'), 'Deleting…');
  }

  // ---------------------------------------------------------------------------
  // 4b. Import List into This Folder (Library-First -> API Fallback)
  // ---------------------------------------------------------------------------
  const folderImportModal = document.getElementById('importFolderListModal');
  const btnOpenFolderImportModal = document.getElementById('btnOpenFolderImportModal');
  const btnCloseFolderImportModal = document.getElementById('btnCloseFolderImportModal');
  const btnCancelFolderImport = document.getElementById('btnCancelFolderImport');
  const folderImportForm = document.getElementById('folderImportForm');
  const folderImportFeedback = document.getElementById('folderImportFeedback');
  const btnSubmitFolderImport = document.getElementById('btnSubmitFolderImport');
  const folderImportNotesText = document.getElementById('folderImportNotesText');
  const folderImportFileInput = document.getElementById('folderImportFileInput');
  const folderImportSkipOther = document.getElementById('folderImportSkipOther');

  let activeFolderImportJobId = null;

  if (btnOpenFolderImportModal && folderImportModal) {
    btnOpenFolderImportModal.addEventListener('click', () => {
      if (folderImportFeedback) {
        folderImportFeedback.textContent = '';
        folderImportFeedback.className = 'folder-settings-feedback';
      }
      openModal(folderImportModal);
      if (folderImportNotesText) setTimeout(() => folderImportNotesText.focus(), 40);
    });
  }
  if (btnCloseFolderImportModal && folderImportModal) {
    btnCloseFolderImportModal.addEventListener('click', () => closeModal(folderImportModal));
  }
  if (btnCancelFolderImport && folderImportModal) {
    btnCancelFolderImport.addEventListener('click', () => closeModal(folderImportModal));
  }
  if (folderImportModal) {
    folderImportModal.addEventListener('click', (e) => {
      if (e.target === folderImportModal) closeModal(folderImportModal);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !folderImportModal.hidden) closeModal(folderImportModal);
    });
  }

  if (folderImportForm && folderMain) {
    const importUrl = folderMain.getAttribute('data-import-url');
    folderImportForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!importUrl) return;
      if (folderImportFeedback) {
        folderImportFeedback.textContent = '';
        folderImportFeedback.className = 'folder-settings-feedback';
      }
      const fd = new FormData(folderImportForm);
      fd.set('skip_in_other_folders', folderImportSkipOther && folderImportSkipOther.checked ? '1' : '0');

      if (btnSubmitFolderImport) {
        btnSubmitFolderImport.disabled = true;
        btnSubmitFolderImport.textContent = 'Starting…';
      }
      try {
        const res = await fetch(importUrl, {
          method: 'POST',
          headers: {
            'X-CSRFToken': folderMain.getAttribute('data-csrf') || '',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (folderImportFeedback) {
            folderImportFeedback.textContent = data.error || 'Could not start folder import.';
            folderImportFeedback.className = 'folder-settings-feedback is-error';
          }
          return;
        }
        activeFolderImportJobId = data.job ? data.job.id : null;
        if (folderImportNotesText) folderImportNotesText.value = '';
        if (folderImportFileInput) folderImportFileInput.value = '';
        closeModal(folderImportModal);
        window.dispatchEvent(new CustomEvent('renote:import-started'));
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
          window.ReNoteUX.showToast({ message: 'Folder import started — checking your library first.' });
        }
      } catch (_err) {
        if (folderImportFeedback) {
          folderImportFeedback.textContent = 'Network error starting folder import.';
          folderImportFeedback.className = 'folder-settings-feedback is-error';
        }
      } finally {
        if (btnSubmitFolderImport) {
          btnSubmitFolderImport.disabled = false;
          btnSubmitFolderImport.textContent = 'Start Folder Import';
        }
      }
    });
  }

  window.addEventListener('renote:import-progress', (e) => {
    const job = e.detail;
    if (!job || !activeFolderImportJobId || job.id !== activeFolderImportJobId) return;
    if (job.status === 'completed' || job.status === 'cancelled') {
      activeFolderImportJobId = null;
      if ((job.added_items || 0) > 0) {
        window.location.reload();
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Back to Top Button
  // ---------------------------------------------------------------------------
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
});
