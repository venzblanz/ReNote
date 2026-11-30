document.addEventListener("DOMContentLoaded", () => {
  // Interactive Chooser Modal & Bottom Sheet
  const pickerModal = document.getElementById("pickerModal");
  const navRandomBtn = document.getElementById("navRandomBtn");
  const closePickerBtn = document.getElementById("closePickerBtn");
  const spinPickBtn = document.getElementById("spinPickBtn");
  const modalPickResult = document.getElementById("modalPickResult");
  const modalFilterType = document.getElementById("modalFilterType");
  const modalFilterStatus = document.getElementById("modalFilterStatus");
  const mobileDockPickerBtn = document.getElementById("mobileDockPickerBtn");

  // Segmented chips for format & status
  const formatChips = document.querySelectorAll("#formatChips .filter-chip");
  formatChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      formatChips.forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      if (modalFilterType) modalFilterType.value = chip.dataset.val;
    });
  });

  const statusChips = document.querySelectorAll("#statusChips .filter-chip");
  statusChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      statusChips.forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      if (modalFilterStatus) modalFilterStatus.value = chip.dataset.val;
    });
  });

  function openModal() {
    if (pickerModal) {
      pickerModal.classList.add("open");
      document.body.classList.add("modal-open");
      if (modalPickResult) modalPickResult.textContent = "";
    }
  }

  function closeModal() {
    if (pickerModal) {
      pickerModal.classList.remove("open");
      document.body.classList.remove("modal-open");
    }
  }

  if (navRandomBtn) navRandomBtn.addEventListener("click", (e) => { e.preventDefault(); openModal(); });
  if (mobileDockPickerBtn) mobileDockPickerBtn.addEventListener("click", (e) => { e.preventDefault(); openModal(); });
  if (closePickerBtn) closePickerBtn.addEventListener("click", closeModal);

  if (pickerModal) {
    pickerModal.addEventListener("click", (e) => {
      if (e.target === pickerModal) closeModal();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pickerModal && pickerModal.classList.contains("open")) {
      closeModal();
    }
  });

  function escapeHtml(str) {
    if (!str) return "";
    return String(str).replace(/[&<>"']/g, function(m) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[m];
    });
  }

  function getUserLibraryItems() {
    const cards = document.querySelectorAll("#libraryGrid .media-card");
    const items = [];
    cards.forEach((card) => {
      const titleEl = card.querySelector(".card-title");
      const typeEl = card.querySelector(".type-badge");
      const statusEl = card.querySelector(".status-pill");
      const imgEl = card.querySelector(".cover img");
      const linkEl = card.querySelector("a.card-cover-link, a.card-title-link, a[href*='/library/media/']");
      const detailUrl = card.dataset.detailUrl || (linkEl ? linkEl.getAttribute("href") : "");
      const type = (card.dataset.type || (typeEl ? typeEl.textContent : "")).trim().toLowerCase();
      const status = statusEl ? statusEl.textContent.trim().toLowerCase() : "";
      if (titleEl) {
        items.push({
          title: titleEl.textContent.trim(),
          type: typeEl ? typeEl.textContent.trim() : "Title",
          typeRaw: type,
          status: status,
          img: imgEl ? imgEl.src : "",
          url: detailUrl
        });
      }
    });
    return items;
  }

  let spinTimer = null;
  if (spinPickBtn && modalPickResult) {
    spinPickBtn.addEventListener("click", () => {
      clearInterval(spinTimer);
      const allUserItems = getUserLibraryItems();

      if (allUserItems.length === 0) {
        modalPickResult.innerHTML = `
          <div class="pick-empty-notice">
            <p class="pick-empty-text">Your library is currently empty.</p>
            <span class="pick-empty-sub">Add titles from the catalog first to roll a pick!</span>
          </div>
        `;
        return;
      }

      const typeFilter = modalFilterType ? modalFilterType.value.toLowerCase() : "all";
      const statusFilter = modalFilterStatus ? modalFilterStatus.value.toLowerCase() : "all";

      const pool = allUserItems.filter((item) => {
        const typeMatch = typeFilter === "all" || item.typeRaw === typeFilter;
        const statusMatch = statusFilter === "all" || item.status.includes(statusFilter);
        return typeMatch && statusMatch;
      });

      if (pool.length === 0) {
        modalPickResult.innerHTML = `
          <div class="pick-empty-notice">
            <p class="pick-empty-text">No matching titles found in your library.</p>
            <span class="pick-empty-sub">Try changing the format or status filters.</span>
          </div>
        `;
        return;
      }

      modalPickResult.classList.add("is-spinning");
      if (spinPickBtn) {
        spinPickBtn.classList.add("is-rolling");
        spinPickBtn.disabled = true;
      }
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      let ticks = 0;

      spinTimer = setInterval(() => {
        const temp = pool[Math.floor(Math.random() * pool.length)];
        modalPickResult.textContent = `Rolling: ${temp.title} (${temp.type})…`;
        ticks++;
        if (ticks > 8) {
          clearInterval(spinTimer);
          modalPickResult.classList.remove("is-spinning");
          if (spinPickBtn) {
            spinPickBtn.classList.remove("is-rolling");
            spinPickBtn.disabled = false;
          }
          const safeTitle = escapeHtml(chosen.title);
          const safeType = escapeHtml(chosen.type);
          const safeStatus = escapeHtml(chosen.status || "In Library");
          const detailUrl = chosen.url || "#";

          modalPickResult.innerHTML = `
            <a href="${detailUrl}" class="pick-result-card" title="Open details for ${safeTitle}">
              ${chosen.img ? `<img src="${chosen.img}" alt="${safeTitle}" class="pick-result-cover">` : '<div class="pick-result-cover placeholder">★</div>'}
              <div class="pick-result-info">
                <span class="pick-result-badge">SELECTED PICK</span>
                <strong class="pick-result-title">${safeTitle}</strong>
                <div class="pick-result-meta">
                  <span class="pick-result-type">${safeType}</span>
                  <span class="pick-result-dot">•</span>
                  <span class="pick-result-status">${safeStatus}</span>
                </div>
              </div>
              <div class="pick-result-action">
                <span class="btn-pick-open">
                  <span>View</span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                </span>
              </div>
            </a>
          `;
        }
      }, 75);
    });
  }

  // Filter tabs for library overview on home (Dango Format Strip)
  const filterTabs = document.getElementById("filterTabs");
  const libraryGrid = document.getElementById("libraryGrid");
  const showAllRow = document.getElementById("showAllRow");
  const showAllBtn = document.getElementById("showAllBtn");
  const showAllText = document.getElementById("showAllText");

  function filterLibraryCards(filter) {
    if (!libraryGrid) return;
    const cards = libraryGrid.querySelectorAll(".media-card");
    const normalizedFilter = (filter || "all").toLowerCase();

    let matchingCount = 0;
    let visibleCount = 0;

    cards.forEach((card) => {
      const cardType = (card.dataset.type || "").toLowerCase();
      const matches = normalizedFilter === "all" || cardType === normalizedFilter;

      if (matches) {
        matchingCount++;
        if (visibleCount < 12) {
          card.style.display = "";
          visibleCount++;
        } else {
          card.style.display = "none";
        }
      } else {
        card.style.display = "none";
      }
    });

    if (showAllRow && showAllBtn) {
      if (matchingCount > 12) {
        showAllRow.style.display = "flex";
        const label = normalizedFilter === "all" ? "All Media" : (normalizedFilter.charAt(0).toUpperCase() + normalizedFilter.slice(1));
        if (showAllText) {
          showAllText.textContent = `Show All ${label} (${matchingCount})`;
        }
        showAllBtn.href = `/library/?tab=${encodeURIComponent(normalizedFilter)}`;
      } else {
        showAllRow.style.display = "none";
      }
    }
  }

  filterLibraryCards("all");

  if (filterTabs && libraryGrid) {
    filterTabs.addEventListener("click", (e) => {
      const btn = e.target.closest(".dango-format-tab, .tab-pill");
      if (!btn) return;
      filterTabs.querySelectorAll(".dango-format-tab, .tab-pill").forEach(t => t.classList.remove("active"));
      btn.classList.add("active");

      const filter = (btn.dataset.filter || "all").toLowerCase();
      filterLibraryCards(filter);
    });
  }

  // Transparent / Scrolled Header listener
  const dashHeader = document.getElementById("dashHeader");
  if (dashHeader) {
    const handleHeaderScroll = () => {
      if (window.scrollY > 20) {
        dashHeader.classList.add("scrolled");
      } else {
        dashHeader.classList.remove("scrolled");
      }
    };
    window.addEventListener("scroll", handleHeaderScroll, { passive: true });
    handleHeaderScroll();
  }

  // Ctrl + K quick search focus
  const dangoSearchInput = document.getElementById("dangoSearchInput");
  const headerSearchInput = document.getElementById("headerSearchInput");
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      const targetInput = (headerSearchInput && window.innerWidth > 900) ? headerSearchInput : dangoSearchInput;
      if (targetInput) {
        e.preventDefault();
        targetInput.focus();
        targetInput.select();
      }
    }
  });

  // ===========================================================================
  // Dango-Style Cinematic Billboard Live Switcher & Controls
  // ===========================================================================
  const topFavoritesScript = document.getElementById("topFavoritesData");
  const heroBillboard = document.getElementById("heroBillboard");
  const billboardBackdrop = document.getElementById("billboardBackdrop");
  const billboardPosterImg = document.getElementById("billboardPosterImg");
  const billboardPosterLink = document.getElementById("billboardPosterLink");
  const dangoHeroDetails = document.getElementById("dangoHeroDetails");
  const dangoPosterTag = document.getElementById("dangoPosterTag");
  const dangoPosterNum = document.getElementById("dangoPosterNum");
  const billboardTitleLink = document.getElementById("billboardTitleLink");
  const dangoMetaType = document.getElementById("dangoMetaType");
  const dangoMetaStatus = document.getElementById("dangoMetaStatus");
  const dangoMetaEpisodes = document.getElementById("dangoMetaEpisodes");
  const dangoGenresText = document.getElementById("dangoGenresText");
  const dangoRateVal = document.getElementById("dangoRateVal");
  const billboardSynopsis = document.getElementById("billboardSynopsis");
  const billboardDetailsBtn = document.getElementById("billboardDetailsBtn");

  const dangoCurrentNum = document.getElementById("dangoCurrentNum");
  const dangoTotalNum = document.getElementById("dangoTotalNum");
  const progressSegs = document.querySelectorAll(".dango-progress-seg");
  const dangoDropdownWrap = document.getElementById("dangoDropdownWrap");
  const dangoDropdownBtn = document.getElementById("dangoDropdownBtn");
  const dangoDropdownItems = document.querySelectorAll(".dango-dropdown-item");
  const dangoPlayPauseBtn = document.getElementById("dangoPlayPauseBtn");
  const dangoPrevBtn = document.getElementById("dangoPrevBtn");
  const dangoNextBtn = document.getElementById("dangoNextBtn");

  let topFavorites = [];
  if (topFavoritesScript) {
    try {
      topFavorites = JSON.parse(topFavoritesScript.textContent || "[]");
    } catch (err) {
      console.error("Error parsing top favorites data:", err);
    }
  }

  let activeFavIndex = 0;
  let isAutoplayRunning = true;
  let autoplayTimer = null;
  const ROTATE_INTERVAL = 7000;

  function switchDangoFavorite(index, manual = false) {
    if (!topFavorites || topFavorites.length === 0) return;
    if (index < 0) index = topFavorites.length - 1;
    if (index >= topFavorites.length) index = 0;
    activeFavIndex = index;

    const fav = topFavorites[index];
    if (!fav) return;

    // 1. Update Counter (01 / 06)
    if (dangoCurrentNum) {
      dangoCurrentNum.textContent = String(index + 1).padStart(2, "0");
    }

    // 2. Update Progress Segments
    progressSegs.forEach((seg, idx) => {
      seg.classList.toggle("active", idx === index);
    });

    // 3. Update Dropdown Active Items
    dangoDropdownItems.forEach((item, idx) => {
      item.classList.toggle("active", idx === index);
    });

    // 4. Trigger Slide Animations (Instead of Fade Out)
    if (billboardPosterLink) {
      billboardPosterLink.classList.remove("anim-slide");
      void billboardPosterLink.offsetWidth;
      billboardPosterLink.classList.add("anim-slide");
    }
    if (dangoHeroDetails) {
      dangoHeroDetails.classList.remove("anim-slide");
      void dangoHeroDetails.offsetWidth;
      dangoHeroDetails.classList.add("anim-slide");
    }

    // 5. Update Backdrop Image
    if (billboardBackdrop) {
      if (fav.image) {
        billboardBackdrop.style.opacity = "0.2";
        setTimeout(() => {
          billboardBackdrop.style.backgroundImage = `url("${fav.image}")`;
          billboardBackdrop.classList.remove("default");
          billboardBackdrop.style.opacity = "0.55";
        }, 120);
      } else {
        billboardBackdrop.classList.add("default");
      }
    }

    // 6. Update Poster & Tag (Slides into view with 3D perspective)
    if (billboardPosterImg && fav.image) {
      billboardPosterImg.src = fav.image;
      billboardPosterImg.alt = fav.title;
    }
    if (billboardPosterLink) {
      billboardPosterLink.href = fav.detail_url;
    }
    if (dangoPosterTag) {
      dangoPosterTag.textContent = fav.type_upper || (fav.type || "ANIME").toUpperCase();
    }
    if (dangoPosterNum) {
      dangoPosterNum.textContent = String(index + 1).padStart(2, "0");
    }

    // 7. Update Title & Links
    if (billboardTitleLink) {
      billboardTitleLink.textContent = fav.title;
      billboardTitleLink.href = fav.detail_url;
    }

    // 7. Meta Line 1: TYPE • STATUS • REWATCHES
    if (dangoMetaType) {
      dangoMetaType.textContent = fav.type_upper || (fav.type || "ANIME").toUpperCase();
    }
    if (dangoMetaStatus) {
      dangoMetaStatus.textContent = fav.status_upper || (fav.status || "COMPLETED").toUpperCase();
    }
    if (dangoMetaEpisodes) {
      if (fav.rewatches > 0) {
        dangoMetaEpisodes.textContent = `${fav.rewatches} REWATCH${fav.rewatches > 1 ? "ES" : ""}`;
      } else {
        dangoMetaEpisodes.textContent = fav.rewatches_str || "COMPLETED";
      }
    }

    // 8. Meta Line 2: Genres & Purple Rating
    if (dangoGenresText) {
      dangoGenresText.textContent = (fav.genres || "Action / Adventure") + " /";
    }
    if (dangoRateVal) {
      dangoRateVal.textContent = fav.rate ? Number(fav.rate).toFixed(1) : "5.0";
    }

    // 9. Synopsis
    if (billboardSynopsis) {
      const words = (fav.description || "").trim().split(/\s+/);
      billboardSynopsis.textContent = words.length > 36
        ? words.slice(0, 36).join(" ") + "…"
        : (fav.description || "Top rated title from your personal vault.");
    }

    // 10. Secondary Details Button Link
    if (billboardDetailsBtn && fav.detail_url) {
      billboardDetailsBtn.href = fav.detail_url;
    }
  }

  if (topFavorites.length > 0) {
    // Progress Segments Click
    progressSegs.forEach((seg) => {
      seg.addEventListener("click", () => {
        const idx = parseInt(seg.dataset.index, 10);
        if (!isNaN(idx)) {
          switchDangoFavorite(idx, true);
          resetAutoplay();
        }
      });
    });

    // Dropdown Menu Toggle & Selection
    if (dangoDropdownBtn && dangoDropdownWrap) {
      dangoDropdownBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        dangoDropdownWrap.classList.toggle("open");
        dangoDropdownBtn.setAttribute("aria-expanded", dangoDropdownWrap.classList.contains("open") ? "true" : "false");
      });

      document.addEventListener("click", (e) => {
        if (!dangoDropdownWrap.contains(e.target)) {
          dangoDropdownWrap.classList.remove("open");
          dangoDropdownBtn.setAttribute("aria-expanded", "false");
        }
      });
    }

    dangoDropdownItems.forEach((item) => {
      item.addEventListener("click", () => {
        const idx = parseInt(item.dataset.index, 10);
        if (!isNaN(idx)) {
          switchDangoFavorite(idx, true);
          if (dangoDropdownWrap) dangoDropdownWrap.classList.remove("open");
          resetAutoplay();
        }
      });
    });

    // Prev / Next Controls
    if (dangoPrevBtn) {
      dangoPrevBtn.addEventListener("click", () => {
        switchDangoFavorite((activeFavIndex - 1 + topFavorites.length) % topFavorites.length, true);
        resetAutoplay();
      });
    }

    if (dangoNextBtn) {
      dangoNextBtn.addEventListener("click", () => {
        switchDangoFavorite((activeFavIndex + 1) % topFavorites.length, true);
        resetAutoplay();
      });
    }

    // Play / Pause Toggle
    if (dangoPlayPauseBtn) {
      dangoPlayPauseBtn.addEventListener("click", () => {
        if (isAutoplayRunning) {
          pauseAutoplay();
          isAutoplayRunning = false;
          dangoPlayPauseBtn.textContent = "▶";
          dangoPlayPauseBtn.title = "Resume Autoplay";
        } else {
          isAutoplayRunning = true;
          dangoPlayPauseBtn.textContent = "❚❚";
          dangoPlayPauseBtn.title = "Pause Autoplay";
          startAutoplay();
        }
      });
    }

    // Autoplay implementation
    function startAutoplay() {
      if (!isAutoplayRunning) return;
      if (autoplayTimer) clearInterval(autoplayTimer);
      autoplayTimer = setInterval(() => {
        switchDangoFavorite((activeFavIndex + 1) % topFavorites.length);
      }, ROTATE_INTERVAL);
    }

    function pauseAutoplay() {
      if (autoplayTimer) {
        clearInterval(autoplayTimer);
        autoplayTimer = null;
      }
    }

    function resetAutoplay() {
      if (isAutoplayRunning) {
        pauseAutoplay();
        startAutoplay();
      }
    }

    if (heroBillboard) {
      heroBillboard.addEventListener("mouseenter", pauseAutoplay);
      heroBillboard.addEventListener("mouseleave", () => {
        if (isAutoplayRunning) startAutoplay();
      });
    }

    startAutoplay();
  }
});
