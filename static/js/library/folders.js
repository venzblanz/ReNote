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
      return cardStatus === "watching" || cardStatus === "reading" || cardStatus === "in_progress";
    }
    if (currentStatus === "planned") {
      return cardStatus === "plan to watch" || cardStatus === "plan to read" || cardStatus === "planned";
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

  // Duplicate form submission protection on folder mutations
  if (window.ReNoteUX && typeof window.ReNoteUX.bindOnceSubmit === 'function') {
    window.ReNoteUX.bindOnceSubmit(document.getElementById('newFolderForm'), 'Creating…');
    window.ReNoteUX.bindOnceSubmit(document.getElementById('addTitlesForm'), 'Adding…');
    window.ReNoteUX.bindOnceSubmit(document.querySelector('.modal-delete-folder-form'), 'Deleting…');
  }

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
