
const navItems = document.querySelectorAll(".settings-nav-item");
const sections = document.querySelectorAll(".settings-section");

function showSection(name) {
  navItems.forEach((item) => item.classList.toggle("active", item.dataset.section === name));
  sections.forEach((section) => section.classList.toggle("active", section.dataset.section === name));
}

navItems.forEach((item) => {
  item.addEventListener("click", () => {
    showSection(item.dataset.section);
    history.replaceState(null, "", `#${item.dataset.section}`);
  });
});

const initialSection = window.location.hash.replace("#", "");
if (initialSection && Array.from(navItems).some((item) => item.dataset.section === initialSection)) {
  showSection(initialSection);
}

const avatarButtons = document.querySelectorAll(".avatar-option-btn");
const selectedAvatarInput = document.getElementById("selectedAvatarInput");
const avatarPreview = document.getElementById("avatarPreview");

if (avatarButtons.length && selectedAvatarInput) {
  avatarButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const av = btn.dataset.avatar;
      avatarButtons.forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      if (selectedAvatarInput.value !== av) {
        selectedAvatarInput.value = av;
        markDirty();
      }
      if (avatarPreview) {
        const img = btn.querySelector("img");
        if (img) {
          avatarPreview.src = img.src;
        }
      }
    });
  });
}

const bioField = document.getElementById("prof-bio");
const bioCount = document.getElementById("bioCount");
const BIO_LIMIT = 200;

if (bioField && bioCount) {
  function updateBioCount() {
    const len = Math.min(bioField.value.length, BIO_LIMIT);
    bioCount.textContent = `${len} / ${BIO_LIMIT}`;
  }
  updateBioCount();
  bioField.addEventListener("input", updateBioCount);
}

const settingsForm = document.getElementById("settingsForm");
const saveBar = document.getElementById("saveBar");
const discardBtn = document.getElementById("discardChanges");
let dirty = false;

function markDirty() {
  if (dirty || !saveBar) return;
  dirty = true;
  saveBar.classList.add("visible");
}

function clearDirty() {
  dirty = false;
  if (saveBar) {
    saveBar.classList.remove("visible");
  }
}

const initialAvatarValue = selectedAvatarInput ? selectedAvatarInput.value : "";
const initialAvatarSrc = avatarPreview ? avatarPreview.src : "";

if (settingsForm) {
  settingsForm.addEventListener("input", (e) => {
    if (e.target && e.target.closest && (e.target.closest("#secretModePanel") || e.target.id === "prefDefaultListView")) return;
    markDirty();
  });
  settingsForm.addEventListener("change", (e) => {
    if (e.target && e.target.closest && (e.target.closest("#secretModePanel") || e.target.id === "prefDefaultListView")) return;
    markDirty();
  });
}

if (discardBtn && settingsForm) {
  discardBtn.addEventListener("click", () => {
    settingsForm.reset();
    if (selectedAvatarInput) {
      selectedAvatarInput.value = initialAvatarValue;
    }
    if (avatarPreview && initialAvatarSrc) {
      avatarPreview.src = initialAvatarSrc;
    }
    avatarButtons.forEach((b) => {
      b.classList.toggle("selected", b.dataset.avatar === initialAvatarValue);
    });
    if (bioField && bioCount) {
      const len = Math.min(bioField.value.length, BIO_LIMIT);
      bioCount.textContent = `${len} / ${BIO_LIMIT}`;
    }
    clearDirty();
  });
}

window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

if (settingsForm) {
  settingsForm.addEventListener("submit", () => {
    dirty = false;
    const saveChangesBtn = document.getElementById("saveChanges");
    if (saveChangesBtn) {
      saveChangesBtn.disabled = true;
      saveChangesBtn.textContent = "Saving…";
    }
  });
}

const deleteModal = document.getElementById("deleteModal");
const openDeleteModalBtn = document.getElementById("openDeleteModal");
const cancelDeleteBtn = document.getElementById("cancelDelete");
const confirmDeleteBtn = document.getElementById("confirmDelete");
const deleteConfirmInput = document.getElementById("deleteConfirmInput");
const deletePasswordInput = document.getElementById("deletePasswordInput");
const deleteAccountForm = document.getElementById("deleteAccountForm");

if (deleteAccountForm) {
  deleteAccountForm.addEventListener("submit", () => {
    if (confirmDeleteBtn) {
      confirmDeleteBtn.disabled = true;
      confirmDeleteBtn.textContent = "Deleting…";
    }
  });
}

const deactivateModal = document.getElementById("deactivateModal");
const deactivateBtn = document.getElementById("deactivateBtn");
const cancelDeactivateBtn = document.getElementById("cancelDeactivate");
const confirmDeactivateBtn = document.getElementById("confirmDeactivate");
const deactivatePasswordInput = document.getElementById("deactivatePasswordInput");
const deactivateAccountForm = document.getElementById("deactivateAccountForm");

if (deactivateAccountForm) {
  deactivateAccountForm.addEventListener("submit", () => {
    if (confirmDeactivateBtn) {
      confirmDeactivateBtn.disabled = true;
      confirmDeactivateBtn.textContent = "Deactivating…";
    }
  });
}

function openDeactivateModal() {
  if (!deactivateModal) return;
  deactivateModal.classList.add("open");
  if (deactivatePasswordInput) {
    deactivatePasswordInput.value = "";
    setTimeout(() => deactivatePasswordInput.focus(), 60);
  }
  if (confirmDeactivateBtn) confirmDeactivateBtn.disabled = true;
}

function closeDeactivateModal() {
  if (deactivateModal) deactivateModal.classList.remove("open");
}

if (deactivateBtn) deactivateBtn.addEventListener("click", openDeactivateModal);
if (cancelDeactivateBtn) cancelDeactivateBtn.addEventListener("click", closeDeactivateModal);
if (deactivateModal) {
  deactivateModal.addEventListener("click", (e) => {
    if (e.target === deactivateModal) closeDeactivateModal();
  });
}
if (deactivatePasswordInput && confirmDeactivateBtn) {
  deactivatePasswordInput.addEventListener("input", () => {
    confirmDeactivateBtn.disabled = !deactivatePasswordInput.value.trim();
  });
}

function syncDeleteButtonState() {
  if (!confirmDeleteBtn) return;
  const typedOk = deleteConfirmInput && deleteConfirmInput.value.trim() === "DELETE";
  const pwOk = !deletePasswordInput || Boolean(deletePasswordInput.value.trim());
  confirmDeleteBtn.disabled = !(typedOk && pwOk);
}

function openModal() {
  if (!deleteModal || !deleteConfirmInput || !confirmDeleteBtn) return;
  deleteModal.classList.add("open");
  deleteConfirmInput.value = "";
  if (deletePasswordInput) deletePasswordInput.value = "";
  confirmDeleteBtn.disabled = true;
  setTimeout(() => (deletePasswordInput || deleteConfirmInput).focus(), 60);
}

function closeModal() {
  if (!deleteModal) return;
  deleteModal.classList.remove("open");
}

if (openDeleteModalBtn) openDeleteModalBtn.addEventListener("click", openModal);
if (cancelDeleteBtn) cancelDeleteBtn.addEventListener("click", closeModal);

if (deleteModal) {
  deleteModal.addEventListener("click", (e) => {
    if (e.target === deleteModal) closeModal();
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (deleteModal && deleteModal.classList.contains("open")) closeModal();
    if (deactivateModal && deactivateModal.classList.contains("open")) closeDeactivateModal();
  }
});

if (deleteConfirmInput) deleteConfirmInput.addEventListener("input", syncDeleteButtonState);
if (deletePasswordInput) deletePasswordInput.addEventListener("input", syncDeleteButtonState);

// Live Display Preference (Default Library & Folder View Mode)
const prefDefaultListView = document.getElementById("prefDefaultListView");
if (prefDefaultListView) {
  try {
    const savedMode = localStorage.getItem("renote_list_view_mode") || "grid";
    if (["grid", "list-detailed", "list-compact", "list-text"].includes(savedMode)) {
      prefDefaultListView.value = savedMode;
    }
  } catch (_e) {}
  prefDefaultListView.addEventListener("change", () => {
    try {
      localStorage.setItem("renote_list_view_mode", prefDefaultListView.value);
    } catch (_e) {}
    if (window.ReNoteUX && typeof window.ReNoteUX.showToast === "function") {
      window.ReNoteUX.showToast({ key: "pref-view", message: "Default view style updated." });
    }
  });
}

const btnSyncNow = document.getElementById("btnSyncNow");
const syncResultBox = document.getElementById("syncResultBox");
const btnSyncText = document.getElementById("btnSyncText");

if (btnSyncNow){
  btnSyncNow.addEventListener("click", async () => {
    const syncUrl = btnSyncNow.dataset.url;
    const csrfToken = document.querySelector("[name=csrfmiddlewaretoken]")?.value || "";

    btnSyncNow.disabled = true;
    if (btnSyncText) btnSyncText.textContent = "Syncing..."
    if (syncResultBox) {
      syncResultBox.style.display = "block";
      syncResultBox.style.background = "rgba(168, 86, 247, 0.15)";
      syncResultBox.style.color = "#E9D5FF"
      syncResultBox.textContent = "Connecting to online database and Syncing data..."
    }

    try {
      const response = await fetch(syncUrl, {
        method: "POST",
        headers: {
          "X-CSRFToken": csrfToken,
          "Content-Type": "application/json",
        },
      });
      const data = await response.json();

      if(response.ok && data.success){
        if(syncResultBox){
          syncResultBox.style.background = "rgba(34, 197, 94, 0.15)";
          syncResultBox.style.color = "#86EFAC";
          syncResultBox.textContent = `${data.message || "Sync completed successfully!"}`;
        }
      }else{
        if (syncResultBox) {
          syncResultBox.style.background = "rgba(239, 68, 68, 0.15)";
          syncResultBox.style.color = "#FCA5A5";
          syncResultBox.textContent = `${data.error || "Failed to sync with online database."}`;
        }
      } 
    } catch (err) {
      if (syncResultBox) {
        syncResultBox.style.background = "rgba(239, 68, 68, 0.15)";
        syncResultBox.style.color = "#FCA5A5";
        syncResultBox.textContent = "Network Error: Could not reach the database. Please check your internet connection.";
      }
    } finally {
      btnSyncNow.disabled = false;
      if(btnSyncText) btnSyncText.textContent = "Sync with Cloud";
    }
  });
}

(function initSecretModeSettings() {
  const panel = document.getElementById("secretModePanel");
  if (!panel) return;
  const endpoint = panel.dataset.url;
  const csrfToken = document.querySelector("[name=csrfmiddlewaretoken]")?.value || "";
  const currentPinInput = document.getElementById("secretCurrentPinInput");
  const newPinInput = document.getElementById("secretNewPinInput");
  const savePinBtn = document.getElementById("saveSecretPinBtn");
  const lockBtn = document.getElementById("lockSecretModeBtn");
  const unlockBtn = document.getElementById("unlockSecretModeSettingsBtn");
  const disableBtn = document.getElementById("disableSecretModeBtn");
  const feedbackEl = document.getElementById("secretModeFeedback");
  const badgeEl = document.getElementById("secretModeBadge");

  function setFeedback(msg, isError) {
    if (!feedbackEl) return;
    feedbackEl.textContent = msg || "";
    feedbackEl.classList.toggle("is-error", !!isError);
    feedbackEl.classList.toggle("is-success", !isError && !!msg);
  }

  function updateBadge(hasPin, unlocked) {
    if (!badgeEl) return;
    badgeEl.classList.remove("is-unlocked", "is-locked");
    if (unlocked) {
      badgeEl.textContent = "Unlocked";
      badgeEl.classList.add("is-unlocked");
    } else if (hasPin) {
      badgeEl.textContent = "PIN Locked";
      badgeEl.classList.add("is-locked");
    } else {
      badgeEl.textContent = "Not Set";
    }
  }

  // Prevent pressing Enter in PIN fields from submitting the outer settings form
  [currentPinInput, newPinInput].forEach((input) => {
    if (!input) return;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (input === currentPinInput && unlockBtn && !(newPinInput && newPinInput.value.trim())) {
          unlockBtn.click();
        } else if (savePinBtn) {
          savePinBtn.click();
        }
      }
    });
  });

  async function postSecretAction(payload) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrfToken,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Unable to update Incognito Mode.");
    }
    return data;
  }

  if (savePinBtn) {
    savePinBtn.addEventListener("click", async () => {
      const pin = (newPinInput?.value || "").trim();
      const currentPin = (currentPinInput?.value || "").trim();
      if (pin.length < 4 || pin.length > 24) {
        setFeedback("PIN / passcode must be 4 to 24 characters.", true);
        return;
      }
      savePinBtn.disabled = true;
      const origText = savePinBtn.textContent;
      savePinBtn.textContent = "Saving PIN…";
      setFeedback("", false);
      try {
        const data = await postSecretAction({ action: "setup_pin", pin, current_pin: currentPin, unlock_now: "1" });
        updateBadge(Boolean(data.has_pin), Boolean(data.unlocked));
        setFeedback(data.message || "Incognito Mode PIN saved & unlocked!", false);
        clearDirty();
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === "function") {
          window.ReNoteUX.showToast({ message: "Incognito Mode PIN saved & unlocked!" });
        }
        setTimeout(() => window.location.reload(), 550);
      } catch (err) {
        setFeedback(err.message, true);
        savePinBtn.disabled = false;
        savePinBtn.textContent = origText;
      }
    });
  }

  if (unlockBtn) {
    unlockBtn.addEventListener("click", async () => {
      const pin = (currentPinInput?.value || newPinInput?.value || "").trim();
      if (!pin) {
        setFeedback("Enter your current PIN above to unlock Incognito Mode.", true);
        if (currentPinInput) currentPinInput.focus();
        return;
      }
      unlockBtn.disabled = true;
      setFeedback("", false);
      try {
        const data = await postSecretAction({ action: "unlock", pin });
        updateBadge(true, true);
        setFeedback(data.message || "Incognito Mode unlocked.", false);
        clearDirty();
        setTimeout(() => window.location.reload(), 400);
      } catch (err) {
        setFeedback(err.message, true);
        unlockBtn.disabled = false;
      }
    });
  }

  if (lockBtn) {
    lockBtn.addEventListener("click", async () => {
      lockBtn.disabled = true;
      setFeedback("", false);
      try {
        await postSecretAction({ action: "lock" });
        updateBadge(true, false);
        clearDirty();
        window.location.reload();
      } catch (err) {
        setFeedback(err.message, true);
        lockBtn.disabled = false;
      }
    });
  }

  if (disableBtn) {
    disableBtn.addEventListener("click", async () => {
      const currentPin = (currentPinInput?.value || "").trim();
      if (!currentPin) {
        setFeedback("Enter your current PIN above to remove the Incognito Mode lock.", true);
        if (currentPinInput) currentPinInput.focus();
        return;
      }
      disableBtn.disabled = true;
      setFeedback("", false);
      try {
        await postSecretAction({ action: "disable", current_pin: currentPin });
        updateBadge(false, false);
        clearDirty();
        window.location.reload();
      } catch (err) {
        setFeedback(err.message, true);
        disableBtn.disabled = false;
      }
    });
  }
})();