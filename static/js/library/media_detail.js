document.addEventListener("DOMContentLoaded", () => {
  const mediaDetailShell = document.getElementById("mediaDetailShell");
  if (!mediaDetailShell) return;

  const updateUrl = mediaDetailShell.dataset.updateUrl;
  const csrfToken = mediaDetailShell.dataset.csrf;

  const syncIndicator = document.getElementById("syncIndicator");
  let syncTimer = null;

  function showSyncFeedback(msg = "Saved!") {
    if (!syncIndicator) return;
    syncIndicator.textContent = `✓ ${msg}`;
    syncIndicator.classList.add("visible");
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncIndicator.classList.remove("visible");
    }, 2200);
  }

  function showToast(options) {
    if (window.ReNoteUX && typeof window.ReNoteUX.showToast === "function") {
      window.ReNoteUX.showToast(options);
    }
  }

  async function postLogUpdate(payload) {
    try {
      const resp = await fetch(updateUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": csrfToken,
        },
        body: JSON.stringify(payload),
      });

      if (!resp.ok) {
        throw new Error(`Server returned ${resp.status}`);
      }

      const result = await resp.json();
      showSyncFeedback();
      return result;
    } catch (err) {
      console.error("Failed to update log:", err);
      showSyncFeedback("Update failed");
      return null;
    }
  }

  // Favorite toggle with rollback + undo on removal
  const favoriteBtn = document.getElementById("favoriteToggleBtn");
  function setFavoriteUi(active) {
    if (!favoriteBtn) return;
    favoriteBtn.classList.toggle("active", active);
    const favLabel = favoriteBtn.querySelector(".fav-label");
    if (favLabel) {
      favLabel.textContent = active ? "Favorited" : "Favorite";
    }
  }

  if (favoriteBtn) {
    favoriteBtn.addEventListener("click", async () => {
      const wasActive = favoriteBtn.classList.contains("active");
      const willBeActive = !wasActive;
      setFavoriteUi(willBeActive);

      const res = await postLogUpdate({ action: "toggle_favorite" });
      if (!res || res.is_favorite === undefined) {
        setFavoriteUi(wasActive);
        showToast({ message: "Could not update favorite status — reverted.", type: "error" });
        return;
      }

      setFavoriteUi(Boolean(res.is_favorite));
      if (wasActive && !res.is_favorite) {
        showToast({
          key: "favorite-toggle",
          message: "Removed from Favorites",
          onUndo: async () => {
            const undoRes = await postLogUpdate({ action: "toggle_favorite" });
            if (undoRes && undoRes.is_favorite !== undefined) {
              setFavoriteUi(Boolean(undoRes.is_favorite));
            }
          },
        });
      }
    });
  }

  // Rewatch counter with rollback on failure
  const rewatchValEl = document.getElementById("rewatchVal");
  const btnIncRewatch = document.getElementById("btnIncRewatch");
  const btnDecRewatch = document.getElementById("btnDecRewatch");

  if (btnIncRewatch && rewatchValEl) {
    btnIncRewatch.addEventListener("click", async () => {
      const prev = parseInt(rewatchValEl.textContent, 10) || 0;
      rewatchValEl.textContent = Math.min(10000, prev + 1);
      rewatchValEl.style.transform = "scale(1.2)";
      setTimeout(() => (rewatchValEl.style.transform = "scale(1)"), 180);

      const res = await postLogUpdate({ action: "increment_rewatch" });
      if (!res || res.rewatch_count === undefined) {
        rewatchValEl.textContent = prev;
        showToast({ message: "Could not update rewatch count — reverted.", type: "error" });
        return;
      }
      rewatchValEl.textContent = res.rewatch_count;
    });
  }

  if (btnDecRewatch && rewatchValEl) {
    btnDecRewatch.addEventListener("click", async () => {
      const prev = parseInt(rewatchValEl.textContent, 10) || 0;
      if (prev <= 0) return;
      rewatchValEl.textContent = Math.max(0, prev - 1);
      rewatchValEl.style.transform = "scale(0.85)";
      setTimeout(() => (rewatchValEl.style.transform = "scale(1)"), 180);

      const res = await postLogUpdate({ action: "decrement_rewatch" });
      if (!res || res.rewatch_count === undefined) {
        rewatchValEl.textContent = prev;
        showToast({ message: "Could not update rewatch count — reverted.", type: "error" });
        return;
      }
      rewatchValEl.textContent = res.rewatch_count;
    });
  }

  // Status buttons with rollback + undo toast
  const statusBtns = document.querySelectorAll(".btn-status-toggle");
  function applyStatusUi(statusSlug) {
    let matchedText = statusSlug;
    statusBtns.forEach((b) => {
      const isMatch = b.dataset.status === statusSlug;
      b.classList.toggle("active", isMatch);
      if (isMatch) matchedText = b.textContent.trim();
    });
    const metaStatusPill = document.getElementById("metaStatusPill");
    if (metaStatusPill && statusSlug) {
      metaStatusPill.textContent = matchedText;
      metaStatusPill.className = `meta-chip status-chip status-${statusSlug.replace(/\s+/g, "-")}`;
    }
  }

  let statusSeq = 0;

  statusBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const prevBtn = Array.from(statusBtns).find((b) => b.classList.contains("active"));
      const prevStatus = prevBtn ? prevBtn.dataset.status : null;
      const newStatus = btn.dataset.status;
      if (prevStatus === newStatus) return;

      const seq = ++statusSeq;
      applyStatusUi(newStatus);
      const res = await postLogUpdate({ action: "set_status", status: newStatus });
      if (seq !== statusSeq) return; // superseded by a newer status click
      if (!res || !res.success) {
        if (prevStatus) applyStatusUi(prevStatus);
        showToast({ key: "status-change", message: "Could not update status — reverted.", type: "error" });
        return;
      }

      if (prevStatus) {
        showToast({
          key: "status-change",
          message: `Status changed to ${btn.textContent.trim()}`,
          onUndo: async () => {
            const undoSeq = ++statusSeq;
            applyStatusUi(prevStatus);
            const undoRes = await postLogUpdate({ action: "set_status", status: prevStatus });
            if (undoSeq === statusSeq && (!undoRes || !undoRes.success)) {
              applyStatusUi(newStatus);
            }
          },
        });
      }
    });
  });

  // Star rating with rollback + undo on clear
  const starBtns = document.querySelectorAll(".star-btn");
  const ratingBadge = document.getElementById("ratingScoreBadge");
  const clearRateBtn = document.getElementById("clearRateBtn");
  let currentRating = parseInt(mediaDetailShell.dataset.currentRating, 10) || 0;

  function renderStars(score) {
    starBtns.forEach((btn) => {
      const val = parseInt(btn.dataset.value, 10);
      btn.classList.toggle("active", val <= score);
      btn.classList.remove("hover-active");
    });

    if (ratingBadge) {
      ratingBadge.textContent = score > 0 ? `★ ${score} / 5` : "Unrated";
    }
    mediaDetailShell.dataset.currentRating = score;
  }

  async function updateRatingWithRollback(nextRating, triggerUndoToast) {
    const prevRating = currentRating;
    currentRating = nextRating;
    renderStars(nextRating);

    const res = await postLogUpdate({
      action: "set_rate",
      personal_rate: nextRating > 0 ? nextRating : null,
    });
    if (!res || !res.success) {
      currentRating = prevRating;
      renderStars(prevRating);
      showToast({ message: "Could not update rating — reverted.", type: "error" });
      return;
    }

    if (triggerUndoToast && prevRating > 0 && nextRating === 0) {
      showToast({
        key: "rating-change",
        message: "Rating cleared",
        onUndo: async () => {
          currentRating = prevRating;
          renderStars(prevRating);
          const undoRes = await postLogUpdate({ action: "set_rate", personal_rate: prevRating });
          if (!undoRes || !undoRes.success) {
            currentRating = 0;
            renderStars(0);
          }
        },
      });
    }
  }

  starBtns.forEach((btn) => {
    btn.addEventListener("mouseenter", () => {
      const hoverVal = parseInt(btn.dataset.value, 10);
      starBtns.forEach((b) => {
        const val = parseInt(b.dataset.value, 10);
        b.classList.toggle("hover-active", val <= hoverVal);
      });
    });

    btn.addEventListener("mouseleave", () => {
      starBtns.forEach((b) => b.classList.remove("hover-active"));
    });

    btn.addEventListener("click", () => {
      const clickedVal = parseInt(btn.dataset.value, 10);
      const nextVal = currentRating === clickedVal ? 0 : clickedVal;
      updateRatingWithRollback(nextVal, nextVal === 0);
    });
  });

  if (clearRateBtn) {
    clearRateBtn.addEventListener("click", () => {
      if (currentRating === 0) return;
      updateRatingWithRollback(0, true);
    });
  }

  // Personal note save with accurate failure feedback
  const noteTextarea = document.getElementById("journalNoteText");
  const saveNoteBtn = document.getElementById("saveNoteBtn");

  if (saveNoteBtn && noteTextarea) {
    saveNoteBtn.addEventListener("click", async () => {
      const noteContent = noteTextarea.value.trim();
      saveNoteBtn.disabled = true;
      saveNoteBtn.textContent = "Saving...";

      const res = await postLogUpdate({
        action: "save_note",
        media_note: noteContent,
      });

      saveNoteBtn.disabled = false;
      saveNoteBtn.innerHTML = `<span>Save Note</span>`;
      if (res && res.success) {
        showSyncFeedback("Note saved!");
      } else {
        showSyncFeedback("Note save failed");
        showToast({ message: "Couldn't save your note. Please try again.", type: "error" });
      }
    });
  }

  renderStars(currentRating);
});
