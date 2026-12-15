document.addEventListener("DOMContentLoaded", () => {
  const pickerModal = document.getElementById("pickerModal");
  const navRandomBtn = document.getElementById("navRandomBtn");
  const closePickerBtn = document.getElementById("closePickerBtn");
  const spinPickBtn = document.getElementById("spinPickBtn");
  const modalPickResult = document.getElementById("modalPickResult");
  const modalFilterType = document.getElementById("modalFilterType");
  const modalFilterStatus = document.getElementById("modalFilterStatus");
  const modalFilterFolder = document.getElementById("modalFilterFolder");
  const pickerPoolMeta = document.getElementById("pickerPoolMeta");
  const mobileDockPickerBtn = document.getElementById("mobileDockPickerBtn");

  const formatChipsContainer = document.getElementById("formatChips");
  if (formatChipsContainer) {
    formatChipsContainer.addEventListener("click", (e) => {
      const chip = e.target.closest(".filter-chip");
      if (!chip) return;
      formatChipsContainer.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      if (modalFilterType) modalFilterType.value = chip.dataset.val || "all";
      updatePickerPoolMeta();
    });
  }

  const statusChipsContainer = document.getElementById("statusChips");
  if (statusChipsContainer) {
    statusChipsContainer.addEventListener("click", (e) => {
      const chip = e.target.closest(".filter-chip");
      if (!chip) return;
      statusChipsContainer.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      if (modalFilterStatus) modalFilterStatus.value = chip.dataset.val || "all";
      updatePickerPoolMeta();
    });
  }

  const folderChipsContainer = document.getElementById("folderChips");
  if (folderChipsContainer) {
    folderChipsContainer.addEventListener("click", (e) => {
      const chip = e.target.closest(".filter-chip");
      if (!chip) return;
      folderChipsContainer.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      if (modalFilterFolder) modalFilterFolder.value = chip.dataset.val || "all";
      updatePickerPoolMeta();
    });
  }

  const pickerCardDeck = document.getElementById("pickerCardDeck");
  const pickerIdleState = document.getElementById("pickerIdleState");

  function getFilteredPickerPool() {
    const allUserItems = getUserLibraryItems();
    const typeFilter = modalFilterType ? modalFilterType.value.toLowerCase() : "all";
    const statusFilter = modalFilterStatus ? modalFilterStatus.value.toLowerCase() : "all";
    const folderFilter = modalFilterFolder ? String(modalFilterFolder.value || "all") : "all";

    return allUserItems.filter((item) => {
      const typeMatch = typeFilter === "all" || (item.typeRaw || "").toLowerCase() === typeFilter;
      const st = (item.status || "").toLowerCase();
      let statusMatch = statusFilter === "all";
      if (!statusMatch) {
        if (statusFilter === "plan to watch") {
          statusMatch = st.startsWith("plan to") || st === "planning" || st === "planned";
        } else if (statusFilter === "watching") {
          statusMatch = st === "watching" || st === "reading" || st === "listening";
        } else {
          statusMatch = st.includes(statusFilter);
        }
      }
      const folderIds = Array.isArray(item.folderIds) ? item.folderIds.map(String) : [];
      const folderMatch = folderFilter === "all" || folderIds.includes(folderFilter);
      return typeMatch && statusMatch && folderMatch;
    });
  }

  function updatePickerPoolMeta() {
    if (!pickerPoolMeta) return;
    const pool = getFilteredPickerPool();
    const activeFolderChip = document.querySelector("#folderChips .filter-chip.active");
    const folderName = activeFolderChip && activeFolderChip.dataset.val !== "all"
      ? (activeFolderChip.querySelector(".folder-chip-name")?.textContent || activeFolderChip.textContent).trim()
      : "your library";
    pickerPoolMeta.textContent = pool.length === 1
      ? `1 matching title in ${folderName}`
      : `${pool.length} matching titles in ${folderName}`;
    pickerPoolMeta.classList.toggle("is-empty", pool.length === 0);
  }

  function openModal() {
    if (pickerModal) {
      pickerModal.classList.add("open");
      document.body.classList.add("modal-open");
      if (pickerIdleState) pickerIdleState.style.display = "flex";
      if (modalPickResult) {
        modalPickResult.classList.remove("active");
        modalPickResult.innerHTML = "";
      }
      if (pickerCardDeck) pickerCardDeck.classList.remove("is-shuffling");
      updatePickerPoolMeta();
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

  function safeUrl(url, allowRelative = false) {
    if (!url || typeof url !== "string") return "";
    const trimmed = url.trim();
    if (!trimmed || /[\s"'<>()`\\]/.test(trimmed)) return "";
    if (allowRelative && /^\/[^/]/.test(trimmed)) {
      return trimmed;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return "";
  }

  function getUserLibraryItems() {
    const pickerDataEl = document.getElementById("pickerLibraryData");
    if (pickerDataEl) {
      try {
        const parsed = JSON.parse(pickerDataEl.textContent || "[]");
        if (Array.isArray(parsed)) return parsed;
      } catch (err) {}
    }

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
      clearTimeout(spinTimer);
      const allUserItems = getUserLibraryItems();

      if (pickerIdleState) pickerIdleState.style.display = "none";
      modalPickResult.classList.add("active");

      if (allUserItems.length === 0) {
        modalPickResult.innerHTML = `
          <div class="pick-empty-notice">
            <p class="pick-empty-text">Your library is currently empty.</p>
            <span class="pick-empty-sub">Add titles from the catalog first to roll a pick!</span>
          </div>
        `;
        return;
      }

      const pool = getFilteredPickerPool();

      if (pool.length === 0) {
        modalPickResult.innerHTML = `
          <div class="pick-empty-notice">
            <p class="pick-empty-text">No matching titles found.</p>
            <span class="pick-empty-sub">Try switching the folder, format, or status chips.</span>
          </div>
        `;
        return;
      }

      if (pickerCardDeck) pickerCardDeck.classList.add("is-shuffling");
      spinPickBtn.classList.add("is-rolling");
      spinPickBtn.disabled = true;

      const chosen = pool[Math.floor(Math.random() * pool.length)];
      let ticks = 0;
      const totalTicks = 16;
      let delay = 50;

      function runShuffleTick() {
        const temp = pool[Math.floor(Math.random() * pool.length)];
        const safeTitle = escapeHtml(temp.title);
        const safeType = escapeHtml(temp.type);
        const safeStatus = escapeHtml(temp.status || "In Library");

        const safeImg = safeUrl(temp.img);
        modalPickResult.innerHTML = `
          <div class="shuffling-card-view">
            ${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="${safeTitle}" class="shuffle-card-cover">` : '<div class="shuffle-card-cover-placeholder">★</div>'}
            <div class="shuffle-card-details">
              <span class="shuffle-card-type">${safeType}</span>
              <h4 class="shuffle-card-title">${safeTitle}</h4>
              <span class="shuffle-card-status">${safeStatus}</span>
            </div>
          </div>
        `;

        ticks++;
        if (ticks >= totalTicks) {
          // Final Winner Reveal
          if (pickerCardDeck) pickerCardDeck.classList.remove("is-shuffling");
          spinPickBtn.classList.remove("is-rolling");
          spinPickBtn.disabled = false;

          const chosenTitle = escapeHtml(chosen.title);
          const chosenType = escapeHtml(chosen.type);
          const chosenStatus = escapeHtml(chosen.status || "In Library");
          const chosenImg = safeUrl(chosen.img);
          const detailUrl = safeUrl(chosen.url, true) || "#";

          modalPickResult.innerHTML = `
            <div class="pick-winner-card">
              ${chosenImg ? `<img src="${escapeHtml(chosenImg)}" alt="${chosenTitle}" class="shuffle-card-cover">` : '<div class="shuffle-card-cover-placeholder">★</div>'}
              <div class="shuffle-card-details">
                <span class="winner-badge-pill">Selected Pick</span>
                <h4 class="shuffle-card-title">${chosenTitle}</h4>
                <span class="shuffle-card-status">${chosenType} • ${chosenStatus}</span>
              </div>
              <a href="${escapeHtml(detailUrl)}" class="btn-open-winner" title="View details for ${chosenTitle}">
                <span>View</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m9 18 6-6-6-6"/></svg>
              </a>
            </div>
          `;
        } else {
          // Decelerate the shuffle as it nears the finish
          if (ticks > 10) delay += 35;
          else if (ticks > 6) delay += 15;
          spinTimer = setTimeout(runShuffleTick, delay);
        }
      }

      runShuffleTick();
    });
  }

  // Filter tabs for library overview on home (Dango Format Strip)
  const filterTabs = document.getElementById("filterTabs");
  const libraryGrid = document.getElementById("libraryGrid");
  const showAllRow = document.getElementById("showAllRow");
  const showAllBtn = document.getElementById("showAllBtn");
  const showAllText = document.getElementById("showAllText");

  const homeCountsEl = document.getElementById("homeCountsData");
  let homeCounts = null;
  if (homeCountsEl) {
    try {
      homeCounts = JSON.parse(homeCountsEl.textContent || "{}");
    } catch (err) {}
  }

  function filterLibraryCards(filter) {
    if (!libraryGrid) return;
    const cards = libraryGrid.querySelectorAll(".media-card");
    const normalizedFilter = (filter || "all").toLowerCase();

    let domMatches = 0;
    let visibleCount = 0;

    cards.forEach((card) => {
      const cardType = (card.dataset.type || "").toLowerCase();
      const matches = normalizedFilter === "all" || cardType === normalizedFilter;

      if (matches) {
        domMatches++;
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

    const totalForFilter = (homeCounts && typeof homeCounts[normalizedFilter] === "number")
      ? homeCounts[normalizedFilter]
      : domMatches;

    if (showAllRow && showAllBtn) {
      if (totalForFilter > 12) {
        showAllRow.style.display = "flex";
        const label = normalizedFilter === "all" ? "All Media" : (normalizedFilter.charAt(0).toUpperCase() + normalizedFilter.slice(1));
        if (showAllText) {
          showAllText.textContent = `Show All ${label} (${totalForFilter})`;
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

  // Header scroll state is handled by dash_header.html's single rAF-gated listener.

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

  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let activeFavIndex = 0;
  let isAutoplayRunning = !prefersReduced;
  let isHeroInView = true;
  let autoplayTimer = null;
  let backdropSwapTimer = null;
  let posterAnim = null;
  let detailsAnim = null;
  const ROTATE_INTERVAL = 3500; // 3.5 seconds per card (3 to 4 seconds)

  function preloadImage(url) {
    if (!url) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  }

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

    // 4. Trigger Compositor Slide Animations via WAAPI (avoids forced offsetWidth reflow)
    if (!prefersReduced) {
      if (posterAnim) {
        posterAnim.cancel();
        posterAnim = null;
      }
      if (detailsAnim) {
        detailsAnim.cancel();
        detailsAnim = null;
      }
      if (billboardPosterLink && typeof billboardPosterLink.animate === "function") {
        posterAnim = billboardPosterLink.animate(
          [
            {
              opacity: 0,
              transform: "perspective(1200px) rotateY(-18deg) rotateX(5deg) rotateZ(-2deg) translateX(-36px) scale(0.96)",
            },
            {
              opacity: 1,
              transform: "perspective(1200px) rotateY(-11deg) rotateX(2.5deg) rotateZ(-1.5deg) translateX(0) scale(1)",
            },
          ],
          { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }
        );
      }
      if (dangoHeroDetails && typeof dangoHeroDetails.animate === "function") {
        detailsAnim = dangoHeroDetails.animate(
          [
            { opacity: 0, transform: "translateY(22px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          { duration: 400, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }
        );
      }
    }

    const safeImg = safeUrl(fav.image);
    const nextFav = topFavorites[(index + 1) % topFavorites.length];
    if (nextFav) preloadImage(safeUrl(nextFav.image));
    const safeDetailUrl = safeUrl(fav.detail_url, true) || "#";

    // 5. Update Backdrop Image (interruptible timer)
    if (billboardBackdrop) {
      clearTimeout(backdropSwapTimer);
      if (safeImg) {
        if (prefersReduced) {
          billboardBackdrop.style.backgroundImage = `url("${safeImg}")`;
          billboardBackdrop.classList.remove("default");
          billboardBackdrop.style.opacity = "0.55";
        } else {
          billboardBackdrop.style.opacity = "0.2";
          backdropSwapTimer = setTimeout(() => {
            billboardBackdrop.style.backgroundImage = `url("${safeImg}")`;
            billboardBackdrop.classList.remove("default");
            billboardBackdrop.style.opacity = "0.55";
          }, 120);
        }
      } else {
        billboardBackdrop.style.backgroundImage = "";
        billboardBackdrop.classList.add("default");
      }
    }

    // 6. Update Poster & Tag (Slides into view with 3D perspective)
    if (billboardPosterImg && safeImg) {
      billboardPosterImg.src = safeImg;
      billboardPosterImg.alt = fav.title;
    }
    if (billboardPosterLink) {
      billboardPosterLink.href = safeDetailUrl;
    }
    if (dangoPosterTag) {
      dangoPosterTag.textContent = fav.type_upper || (fav.type || "MEDIA").toUpperCase();
    }
    if (dangoPosterNum) {
      dangoPosterNum.textContent = String(index + 1).padStart(2, "0");
    }

    // 7. Update Title & Links
    if (billboardTitleLink) {
      billboardTitleLink.textContent = fav.title;
      billboardTitleLink.href = safeDetailUrl;
    }

    // 7. Meta Line 1: TYPE • STATUS • REWATCHES
    if (dangoMetaType) {
      dangoMetaType.textContent = fav.type_upper || (fav.type || "MEDIA").toUpperCase();
    }
    if (dangoMetaStatus) {
      dangoMetaStatus.textContent = fav.status_upper || (fav.status || "COMPLETED").toUpperCase();
    }
    if (dangoMetaEpisodes) {
      dangoMetaEpisodes.textContent = fav.rewatches_str || fav.status_upper || "COMPLETED";
    }

    // 8. Meta Line 2: Genres & Rating
    if (dangoGenresText) {
      dangoGenresText.textContent = fav.genres
        ? fav.genres.replace(/\s*\/\s*/g, "  /  ") + "  /  "
        : "";
    }
    if (dangoRateVal) {
      dangoRateVal.textContent = fav.rate ? Number(fav.rate).toFixed(1) : "—";
    }

    // 9. Synopsis
    if (billboardSynopsis) {
      const words = (fav.description || "").trim().split(/\s+/);
      billboardSynopsis.textContent = words.length > 36
        ? words.slice(0, 36).join(" ") + "…"
        : (fav.description || "Top rated title from your personal library.");
    }

    // 10. Secondary Details Button Link
    if (billboardDetailsBtn && safeDetailUrl) {
      billboardDetailsBtn.href = safeDetailUrl;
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
    const PAUSE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
    const PLAY_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';

    if (dangoPlayPauseBtn) {
      if (!isAutoplayRunning) {
        dangoPlayPauseBtn.innerHTML = PLAY_SVG;
        dangoPlayPauseBtn.title = "Resume Autoplay";
      }
      dangoPlayPauseBtn.addEventListener("click", () => {
        if (isAutoplayRunning) {
          pauseAutoplay();
          isAutoplayRunning = false;
          dangoPlayPauseBtn.innerHTML = PLAY_SVG;
          dangoPlayPauseBtn.title = "Resume Autoplay";
        } else {
          isAutoplayRunning = true;
          dangoPlayPauseBtn.innerHTML = PAUSE_SVG;
          dangoPlayPauseBtn.title = "Pause Autoplay";
          startAutoplay();
        }
      });
    }

    // Autoplay implementation (pauses when offscreen or tab hidden)
    function startAutoplay() {
      if (!isAutoplayRunning || !isHeroInView || document.hidden) return;
      if (autoplayTimer) clearInterval(autoplayTimer);
      autoplayTimer = setInterval(() => {
        if (!isAutoplayRunning || !isHeroInView || document.hidden) return;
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

      if ("IntersectionObserver" in window) {
        const heroObserver = new IntersectionObserver(
          (entries) => {
            const visible = Boolean(entries[0] && entries[0].isIntersecting);
            isHeroInView = visible;
            if (!visible) {
              pauseAutoplay();
            } else if (isAutoplayRunning) {
              startAutoplay();
            }
          },
          { threshold: 0.05 }
        );
        heroObserver.observe(heroBillboard);
      }
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        pauseAutoplay();
      } else if (isAutoplayRunning && isHeroInView) {
        startAutoplay();
      }
    });

    startAutoplay();
  }

  // Quick-add suggested titles on dashboard
  document.querySelectorAll(".js-suggest-add-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = "Adding…";
      try {
        const formData = new FormData();
        formData.append("external_id", btn.dataset.externalId || "");
        formData.append("media_type", btn.dataset.mediaType || "anime");
        formData.append("media_title", btn.dataset.title || "");
        formData.append("media_description", btn.dataset.description || "");
        formData.append("media_image", btn.dataset.image || "");
        formData.append("media_rate", btn.dataset.rate || "");
        formData.append("format", "json");
        const genres = (btn.dataset.genres || "").split(",").map((g) => g.trim()).filter(Boolean);
        genres.forEach((g) => formData.append("genre", g));

        const csrfCookie = (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || "";
        const res = await fetch(btn.dataset.saveUrl || "/library/save/", {
          method: "POST",
          headers: {
            "X-CSRFToken": decodeURIComponent(csrfCookie),
            "X-Requested-With": "XMLHttpRequest",
          },
          body: formData,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          btn.textContent = "Added ✓";
          btn.classList.add("is-added");
        } else {
          btn.disabled = false;
          btn.textContent = origText;
        }
      } catch (_err) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });
  });
});
