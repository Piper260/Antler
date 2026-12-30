// The dialog that comparing pictures and merging folders share.
// Mixed into ArtistSearchTool (see utils/mixMethods.js).

export default class ArtistSearchDialog {
upgradeModal() {
  let modal = document.getElementById('upgrade-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'upgrade-modal';
    modal.className = 'image-preview-modal upgrade-modal';
    modal.innerHTML = `
      <div class="modal-backdrop"></div>
      <div class="modal-content">
        <div class="modal-header">
          <h3 class="upgrade-modal-title"></h3>
          <div class="modal-actions">
            <span class="upgrade-modal-count"></span>
            <button class="btn btn-secondary upgrade-modal-close"><i class="fas fa-times"></i> Close</button>
          </div>
        </div>
        <div class="modal-body upgrade-modal-body"></div>
        <div class="modal-footer upgrade-modal-footer"></div>
      </div>`;
    document.body.appendChild(modal);
  }
  return modal;
}

closeUpgradeModal() {
  const modal = document.getElementById('upgrade-modal');
  if (modal) modal.style.display = 'none';
  if (this.upgradeKeyHandler) {
    document.removeEventListener('keydown', this.upgradeKeyHandler, true);
    this.upgradeKeyHandler = null;
  }
  this.upgradeModalResolve?.(null);
  this.upgradeModalResolve = null;
}

/** Shows the modal; Escape and Close call closeUpgradeModal. `onKey` gets other keys. */
showUpgradeModal({ title, count = '', body, footer = '', onKey = null }) {
  const modal = this.upgradeModal();
  modal.querySelector('.upgrade-modal-title').textContent = title;
  modal.querySelector('.upgrade-modal-count').textContent = count;
  modal.querySelector('.upgrade-modal-body').innerHTML = body;
  modal.querySelector('.upgrade-modal-footer').innerHTML = footer;
  modal.querySelector('.upgrade-modal-footer').style.display = footer ? '' : 'none';
  modal.querySelector('.upgrade-modal-close').onclick = () => this.closeUpgradeModal();
  modal.querySelector('.modal-backdrop').onclick = () => this.closeUpgradeModal();
  if (this.upgradeKeyHandler) document.removeEventListener('keydown', this.upgradeKeyHandler, true);
  // Captured so the tool's own shortcuts don't also fire while this is open.
  this.upgradeKeyHandler = (e) => {
    if (e.target.matches?.('input, textarea, select') && e.key !== 'Escape') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeUpgradeModal();
      return;
    }
    if (onKey && onKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  document.addEventListener('keydown', this.upgradeKeyHandler, true);
  modal.style.display = 'flex';
  return modal;
}
}
