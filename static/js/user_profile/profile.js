(function () {
  // Visibility filter pills on owner's Profile -> Collections
  const filterRow = document.getElementById('profileFolderVisFilters');
  const foldersGrid = document.getElementById('profileFoldersGrid');
  const emptyFilterMsg = document.getElementById('profileFoldersEmptyFilter');

  if (filterRow && foldersGrid) {
    const pills = Array.from(filterRow.querySelectorAll('.prof-vis-tab, .profile-vis-pill'));
    const cards = Array.from(foldersGrid.querySelectorAll('.prof-folder-card, .folder-card'));
    pills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const targetVis = pill.dataset.vis || 'all';
        pills.forEach((p) => p.classList.toggle('active', p === pill));
        let shown = 0;
        cards.forEach((card) => {
          const vis = (card.dataset.visibility || 'private').toLowerCase();
          const visible = targetVis === 'all' || vis === targetVis;
          card.style.display = visible ? '' : 'none';
          if (visible) shown += 1;
        });
        if (emptyFilterMsg) {
          emptyFilterMsg.style.display = shown === 0 ? 'block' : 'none';
        }
      });
    });
  }

  // Share Profile QR Modal
  const openBtn = document.getElementById('openShareQrBtn');
  const backdrop = document.getElementById('shareQrModalBackdrop');
  if (!openBtn || !backdrop) return;

  const closeBtn = document.getElementById('closeShareQrBtn');
  const copyBtn = document.getElementById('copyShareUrlBtn');
  const urlInput = document.getElementById('shareProfileUrlInput');
  const publicToggle = document.getElementById('publicProfileToggle');
  const shareStatusText = document.getElementById('shareProfileStatusText');
  const shareEndpoint = backdrop.dataset.shareEndpoint;

  function getCsrf() {
    const parts = (document.cookie || '').split(';').map((c) => c.trim());
    for (const part of parts) {
      if (part.startsWith('csrftoken=')) {
        return decodeURIComponent(part.slice(10));
      }
    }
    return '';
  }

  function closeModal() {
    backdrop.hidden = true;
    document.body.classList.remove('modal-open');
  }

  openBtn.addEventListener('click', () => {
    backdrop.hidden = false;
    document.body.classList.add('modal-open');
  });

  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !backdrop.hidden) closeModal();
  });

  if (copyBtn && urlInput) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(urlInput.value);
        copyBtn.textContent = 'Copied!';
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
          window.ReNoteUX.showToast({ message: 'Profile link copied!' });
        }
        setTimeout(() => {
          copyBtn.textContent = 'Copy Link';
        }, 1500);
      } catch (_err) {
        urlInput.select();
      }
    });
  }

  if (publicToggle && shareEndpoint) {
    publicToggle.addEventListener('change', async () => {
      const prevChecked = !publicToggle.checked;
      publicToggle.disabled = true;
      try {
        const res = await fetch(shareEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrf(),
          },
          body: JSON.stringify({ is_public: publicToggle.checked }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          if (shareStatusText) {
            shareStatusText.textContent = data.is_public
              ? 'Public profile enabled — anyone with the QR or link can view your public folders.'
              : 'Public profile disabled — only you can preview this page.';
          }
          if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
            window.ReNoteUX.showToast({
              key: 'profile-visibility',
              message: data.is_public ? 'Public profile enabled' : 'Public profile set to private',
            });
          }
        } else {
          publicToggle.checked = prevChecked;
          if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
            window.ReNoteUX.showToast({
              key: 'profile-visibility',
              type: 'error',
              message: data.error || 'Could not update profile visibility.',
            });
          }
        }
      } catch (_err) {
        publicToggle.checked = prevChecked;
        if (window.ReNoteUX && typeof window.ReNoteUX.showToast === 'function') {
          window.ReNoteUX.showToast({
            key: 'profile-visibility',
            type: 'error',
            message: 'Network error updating profile visibility.',
          });
        }
      } finally {
        publicToggle.disabled = false;
      }
    });
  }
})();
