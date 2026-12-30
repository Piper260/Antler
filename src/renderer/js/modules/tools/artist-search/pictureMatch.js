// The same picture from another site. After the post-id check
// (checkDownloadStatus) marks the posts already on disk, the rest are
// compared by picture with the files in the download folder (main:
// services/pictureMatch.js):
//
//   have     green border, as if downloaded: the folder has this picture,
//            as large or larger
//   bigger   badge with this copy's size: the folder has a smaller copy;
//            downloading replaces it (the old file goes to bak/, the caption
//            stays)
//   ask      "Check": probably a larger copy, needs a look
//   variant  "Variant": answered as an edited version of the file
//
// Clicking a badge compares the two. On the All sites tab it takes the place
// of the one naming the copies (allSites.js).
// Mixed into ArtistSearchTool.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dims = (o) => (o?.width && o?.height ? `${o.width}×${o.height}` : 'size unknown');
const bytes = (n) => (!n ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const pixels = (o) => (o?.width && o?.height ? o.width * o.height : 0);
const BADGE_TEXT = { ask: 'Check', variant: 'Variant' };

export default class ArtistSearchPictureMatch {
/** Compares the posts not already found by id with the download folder's files. */
async matchPictures(posts) {
  if (!posts?.length || !this.currentArtist) return;
  const folderName = this.getDownloadFolderName();
  const downloadType = this.getDownloadType();
  const folderKey = `${downloadType}:${folderName}`;
  if (this.matchFolderKey !== folderKey) {
    this.matchFolderKey = folderKey;
    this.matchResults = new Map();
    this.matchPending = new Set(); // being compared now, maybe for another tab
  }
  const todo = posts.filter(p => !this.downloadedPosts.has(p.id) && !this.matchResults.has(p.id) && !this.matchPending.has(p.id));
  if (!todo.length) return;
  const pending = this.matchPending;
  for (const p of todo) pending.add(p.id);
  this.labelsChanged();

  const token = (this.matchToken || 0) + 1;
  this.matchToken = token;
  const process = this.app?.startProcess?.({ toolId: this.id, label: `Comparing pictures with ${folderName}`, total: todo.length }) || null;
  const offProgress = window.electronAPI.utils.onMatchProgress?.((p) => {
    if (p.token !== token) return;
    process?.update({ done: p.done, total: p.total, detail: p.stage === 'files' ? `Reading the folder's images: ${p.done} of ${p.total}` : `Comparing results: ${p.done} of ${p.total}` });
  });

  try {
    const result = await window.electronAPI.utils.matchPosts({
      token,
      folderName,
      downloadType,
      posts: todo.map(p => ({
        id: p.id,
        preview: p.fileUrls?.preview || p.fileUrls?.sample || null,
        original: p.fileUrls?.original || null,
        width: p.metadata?.dimensions?.width || 0,
        height: p.metadata?.dimensions?.height || 0,
        fileSize: p.metadata?.fileSize || 0,
        fileType: p.metadata?.fileType || ''
      }))
    });
    if (this.matchFolderKey !== folderKey) { // another folder since
      process?.finish({ message: 'Search changed; results dropped', warning: true });
      return;
    }
    if (!result?.success) {
      process?.finish({ message: 'Comparing failed', failed: true });
      console.warn('⚠️ Picture match failed:', result?.message);
      return;
    }
    const counts = { have: 0, bigger: 0, ask: 0, variant: 0 };
    for (const r of result.results) {
      this.matchResults.set(r.postId, r);
      counts[r.status]++;
      this.applyMatch(r.postId);
    }
    const found = Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k === 'have' ? 'already there' : k === 'bigger' ? 'larger here' : k === 'ask' ? 'to check' : 'variants'}`);
    process?.finish({ message: found.length ? found.join(', ') : 'No other copies found' });
    this.labelsChanged();
  } catch (error) {
    process?.finish({ message: 'Comparing failed', failed: true });
    console.warn('⚠️ Picture match failed:', error);
  } finally {
    offProgress?.();
    for (const p of todo) pending.delete(p.id);
    this.labelsChanged();
  }
}

/** Shows a post's match on its card, if the card is on screen. */
applyMatch(postId) {
  const r = this.matchResults?.get(postId);
  if (r?.status === 'have') this.downloadedPosts.add(postId);
  const card = document.querySelector(`[data-post-id="${CSS.escape(String(postId))}"]`);
  if (!card) return;
  if (r?.status === 'have') card.classList.add('downloaded');
  card.querySelector('.post-match-badge')?.remove();
  this.addMatchBadge(card, this.currentPosts.find(p => p.id === postId) || { id: postId });
  const post = this.currentPosts.find(p => p.id === postId);
  if (post) this.addCopiesBadge(card, post);
}

/** Called from createPostElement, so re-rendered cards keep their badge. */
addMatchBadge(postDiv, post) {
  const r = this.matchResults?.get(post.id);
  if (!r || r.status === 'have' || post.maybe || postDiv.querySelector('.post-match-badge')) return;
  postDiv.querySelector('.post-copies-badge')?.remove();
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = `post-upgrade-badge post-match-badge status-${r.status === 'bigger' ? 'upgrade' : r.status}`;
  badge.textContent = BADGE_TEXT[r.status] || dims(r.remote);
  const ratio = pixels(r.local) ? pixels(r.remote) / pixels(r.local) : 0;
  badge.title = [
    r.status === 'bigger' ? 'A larger copy of a picture already in the folder' : r.status === 'ask' ? 'Maybe a larger copy of a picture in the folder' : 'An edited version of a picture in the folder',
    `Here: ${dims(r.remote)}${r.remote.fileSize ? `, ${bytes(r.remote.fileSize)}` : ''}`,
    `In the folder: ${r.file}, ${dims(r.local)}${r.local.fileSize ? `, ${bytes(r.local.fileSize)}` : ''}`,
    ratio ? `${ratio.toFixed(1)}× the pixels` : '',
    `${r.alike}% alike`,
    'Click to compare'
  ].filter(Boolean).join('\n');
  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    this.compareMatch(post.id);
  });
  postDiv.appendChild(badge);
}

/** Compares pairs one after another; `count` says where in the whole review each is. */
compareMatches(postIds, count = () => '') {
  const next = (index) => {
    if (index >= postIds.length) {
      this.closeUpgradeModal();
      return;
    }
    this.compareMatch(postIds[index], { count: count(index), onDone: () => next(index + 1) });
  };
  next(0);
}

/** Side by side: the file in the folder and this post. */
async compareMatch(postId, { count = '', onDone = () => this.closeUpgradeModal() } = {}) {
  const r = this.matchResults?.get(postId);
  const post = this.currentPosts.find(p => p.id === postId);
  if (!r || !post) return onDone();
  const fmt = (o) => [dims(o), bytes(o.fileSize), String(o.format || '').toUpperCase()].filter(Boolean).join(' · ');
  const ratio = pixels(r.local) ? pixels(r.remote) / pixels(r.local) : 0;
  const site = window.AntlerSites?.get(post.source || this.source)?.name || this.source;

  const answered = (answer) => this.answerMatch(postId, answer, onDone);
  const modal = this.showUpgradeModal({
    title: 'Is this the same picture?',
    count,
    body: `
      <div class="upgrade-compare">
        <figure>
          <img class="match-img-local" alt="${esc(r.file)}">
          <figcaption><strong>In the folder</strong> ${esc(r.file)}<br>${esc(fmt(r.local))}</figcaption>
        </figure>
        <figure>
          <img class="match-img-remote" src="${esc(post.fileUrls?.sample || post.fileUrls?.preview || '')}" alt="Post ${esc(post.id)}">
          <figcaption><strong>${esc(site)}</strong> ${esc(post.id)}<br>${esc(fmt(r.remote))}</figcaption>
        </figure>
      </div>`,
    footer: `
      <div class="post-metadata">
        <span class="meta-item">Alike: <span>${r.alike}%</span></span>
        <span class="meta-item">Pixels: <span>${ratio ? `${ratio.toFixed(1)}×` : 'unknown'}</span></span>
        ${r.answer ? `<span class="meta-item">Your answer: <span>${esc(r.answer)}</span></span>` : ''}
      </div>
      <div class="upgrade-answers">
        <button class="btn btn-primary" data-answer="same" title="Same picture (1)">1 Same</button>
        <button class="btn btn-secondary" data-answer="variant" title="Same picture, edited: text, colours, crop (2)">2 Variant</button>
        <button class="btn btn-secondary" data-answer="different" title="Not the same picture (3)">3 Different</button>
        <button class="btn btn-secondary" data-answer="skip" title="Decide later (S)">Skip</button>
      </div>`,
    onKey: (e) => {
      const answer = { 1: 'same', 2: 'variant', 3: 'different', s: 'skip', S: 'skip', ArrowRight: 'skip' }[e.key];
      if (!answer) return false;
      answered(answer);
      return true;
    }
  });
  modal.querySelectorAll('[data-answer]').forEach(btn => { btn.onclick = () => answered(btn.dataset.answer); });

  const img = modal.querySelector('.match-img-local');
  const local = await window.electronAPI.utils.readImageFile(r.path);
  if (local?.success && img.isConnected) img.src = URL.createObjectURL(new Blob([local.data], { type: local.mime }));
}

async answerMatch(postId, answer, onDone) {
  if (answer === 'skip') return onDone();
  const r = this.matchResults?.get(postId);
  if (!r) return;
  const res = await window.electronAPI.utils.matchDecision(postId, r.file, answer, r.distance);
  if (!res?.success) {
    this.showToast(res?.message || 'Could not save the answer', 'error');
    return;
  }
  if (answer === 'different') {
    this.matchResults.delete(postId);
  } else {
    r.answer = answer;
    r.status = answer === 'variant' ? 'variant' : pixels(r.remote) >= pixels(r.local) * 1.05 ? 'bigger' : 'have';
  }
  this.applyMatch(postId);
  this.labelsChanged();
  onDone();
}

/**
 * Where a post replacing a smaller copy goes: that file's name and folder,
 * with this post's file type. Null when the post isn't a larger copy.
 */
matchReplacement(post) {
  const r = this.matchResults?.get(post.id);
  if (r?.status !== 'bigger') return null;
  const parts = r.file.split(/[\\/]/);
  const name = parts.pop();
  const dot = name.lastIndexOf('.');
  return {
    base: dot > 0 ? name.slice(0, dot) : name,
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    subFolder: parts.join('/')
  };
}

/** After a larger copy replaced the file: it is now the one in the folder. */
matchReplaced(post) {
  const r = this.matchResults?.get(post.id);
  if (!r) return;
  r.status = 'have';
  r.local = { ...r.remote };
  this.applyMatch(post.id);
  this.labelsChanged();
}
}
