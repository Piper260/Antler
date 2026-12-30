// Work saved under one of the artist's handles, before their accounts were
// known to be one artist: offers to move it into their dataset, shows what
// would go where, and moves it only when told to. The comparing and moving
// is in the main process (services/datasetMerge.js).
// Mixed into ArtistSearchTool.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const count = (n, one, many = `${one}s`) => `${Number(n).toLocaleString()} ${n === 1 ? one : many}`;

export default class ArtistSearchFolderMerge {
hideFolderOffer() {
  const box = this.elements.folder_offer;
  if (!box) return;
  box.style.display = 'none';
  box.innerHTML = '';
}

/** Looks for folders named after the artist's handles, and offers the first. */
async offerFolderMerge() {
  const { session } = this;
  this.hideFolderOffer();
  if (!session?.artist || this.searchMode !== 'artist') return;
  const { artist } = session;
  const target = this.getDownloadFolderName();
  const found = await window.electronAPI.artists.handleFolders(artist, target);
  if (session !== this.session || target !== this.getDownloadFolderName() || !found?.folders?.length) return;

  const [folder] = found.folders;
  const box = this.elements.folder_offer;
  box.innerHTML = `
    <span>${count(folder.images, 'image')} of theirs ${folder.images === 1 ? 'is' : 'are'} in another folder, <strong>${esc(folder.name)}</strong>.</span>
    <button type="button" class="btn btn-sm btn-secondary" data-do="look">Look at merging</button>
    <button type="button" class="btn btn-sm btn-ghost" data-do="apart">Keep separate</button>`;
  box.style.display = '';
  box.querySelector('[data-do="look"]').onclick = () => this.previewFolderMerge(artist, folder, target);
  box.querySelector('[data-do="apart"]').onclick = async () => {
    const saved = await window.electronAPI.artists.keepSeparate(artist, folder.name);
    if (!saved?.success) this.showToast(saved?.message || 'Could not save that', 'error');
    else if (session === this.session) this.offerFolderMerge();
  };
}

async previewFolderMerge(artist, folder, target) {
  const { session } = this;
  const title = `Merge ${folder.name} into ${target}?`;
  this.showUpgradeModal({ title, body: '<p class="upgrade-muted">Comparing the pictures in both folders. Nothing is moved yet.</p>' });
  const opened = Symbol('merge');
  this.openedMerge = opened;
  const plan = await window.electronAPI.artists.planMerge(artist, folder.name, target);
  const modal = this.upgradeModal();
  if (this.openedMerge !== opened || modal.style.display === 'none' || modal.querySelector('.upgrade-modal-title').textContent !== title) return;
  if (!plan?.success) {
    modal.querySelector('.upgrade-modal-body').innerHTML = `<p>${esc(plan?.message || 'Could not compare the folders')}</p>`;
    return;
  }

  const pairs = (list, heading, note) => (list.length ? `
    <h4>${heading}</h4>
    <p class="upgrade-muted">${note}</p>
    <div class="merge-pairs">${list.map(pair => `
      <div class="merge-pair">
        ${[[pair.thumb, pair.file, pair.size], [pair.otherThumb, pair.other, pair.otherSize]].map(([thumb, file, size]) => `
        <figure>${thumb ? `<img src="${esc(thumb)}" alt="">` : '<div class="merge-no-thumb"></div>'}<figcaption title="${esc(file)}">${esc(file)}<br>${esc(size || '')}</figcaption></figure>`).join('')}
      </div>`).join('')}
    </div>` : '');
  this.showUpgradeModal({
    title,
    body: `
      <p>${plan.moved ? `${count(plan.moved, 'picture')} will move into <strong>${esc(plan.targetName)}</strong>, with their captions.` : `Everything in this folder is already in <strong>${esc(plan.targetName)}</strong>.`}${plan.isNew ? ' That folder doesn\'t exist yet and will be made.' : ''}${plan.renamed ? ` ${count(plan.renamed, 'file name')} already in use there will get a number.` : ''}</p>
      ${pairs(plan.larger, `${count(plan.larger.length, 'larger copy', 'larger copies')}`, `Each takes the place of the smaller one, which goes to the bak folder. The caption in ${esc(plan.targetName)} stays.`)}
      ${pairs(plan.same, `${count(plan.same.length, 'picture')} already there`, 'These copies and their captions go to the bak folder. Left: this folder\'s. Right: the one that stays.')}`,
    footer: `
      <span class="upgrade-muted">Nothing is deleted. The emptied folder ${esc(folder.name)} is removed.</span>
      <button type="button" class="btn btn-primary" data-do="merge">Merge folders</button>`
  });
  const button = modal.querySelector('[data-do="merge"]');
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = 'Moving files';
    const done = await window.electronAPI.artists.runMerge(plan.planId);
    this.closeUpgradeModal();
    if (!done?.success) {
      this.showToast(done?.message || 'Could not merge the folders', 'error');
      return;
    }
    this.showToast(`Merged ${folder.name} into ${plan.targetName}${done.removed ? '' : `. ${folder.name} still has something in it, so it was left`}`, 'success');
    if (session !== this.session) return;
    this.resetDownloadStatus();
    this.redrawStatus();
    await this.refreshAvailableCategories();
    this.offerFolderMerge();
  };
}
}
