// The All sites tab: the artist's work from every site, each picture once,
// with the largest copy to download. Reading and comparing happen in the main
// process (services/AllSites.js); here its pictures become the tab's posts.
//
// A picture on e621 keeps its e621 post, so the caption has the tags, and
// downloads the largest copy. Everything is read at once, so sorting and
// filtering need no new search.
// Mixed into ArtistSearchTool.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dims = (o) => (o?.width && o?.height ? `${o.width}×${o.height}` : 'size unknown');
const bytes = (n) => (!n ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const describe = (copy) => [dims(copy), bytes(copy.fileSize), String(copy.format || '').toUpperCase()].filter(Boolean).join(' · ');
const nameOf = (site) => window.AntlerSites.get(site).name;

// What a site's part of the summary says when it gave no posts to compare.
const SITE_NOTES = {
  'no-account': ['no account', 'No account of theirs is known. Click to give one.'],
  choose: ['which account?', 'Their e621 page lists more than one account. Click to choose.'],
  unread: ['not read yet', 'X is read by scrolling the profile. Click to read it; what it finds is included here afterwards.'],
  error: ['failed', '']
};

export default class ArtistSearchAllSites {
isAllTab() {
  return this.source === 'all';
}

/* ---------- Reading ---------- */

/** Opens the tab: settles which e621 artist this is, then reads every site. */
async openAllTab(session) {
  const { view } = this;
  this.showLoading();
  if (!session.artist) {
    if (session.site) {
      this.showNote(`Once ${session.typed}'s e621 artist is known, their work on every site can be found.`);
      this.showOwnerQuestion();
      return;
    }
    const found = await this.loadOverview(session, session.typed);
    if (view !== this.view) return;
    if (!found || found.unchecked) {
      this.showError(`Could not look ${session.typed} up on e621. Try again in a moment.`);
      return;
    }
    if (!found.onE621 && !found.own) {
      this.showNote(`e621 has no artist called ${session.typed}. Open the tab of a site they are on to find them there.`);
      return;
    }
    await this.setSessionArtist({ artist: found.artist, folder: found.folder });
    if (view !== this.view) return;
  }
  return this.runAllSites(session.artist);
}

/** Reads the sites (or takes what was read for this artist) and shows the pictures. */
async runAllSites(name, keep = null) {
  const { session } = this;
  const known = this.allRun;
  const view = this.newView();
  const tagFilter = this.elements.tag_filter_input?.value?.trim() || '';
  this.freshTab();
  this.tabLoaded = false;
  this.currentArtist = name;
  this.currentTagFilter = tagFilter;
  this.renderFiltersButton();
  this.hideAccountPanel();

  let run = keep && known;
  if (!run) {
    this.showLoading();
    this.updateStatus(`Reading ${name}'s work on every site...`);
    const [result] = await Promise.all([this.gatherSites(session, name), this.refreshAvailableCategories()]);
    if (view !== this.view) return;
    if (!result?.success) {
      if (result?.type !== 'superseded') this.showError(result?.message || 'Could not read the sites');
      return;
    }
    run = result;
  }
  this.tabLoaded = true;
  this.showPictures(run, keep || {});
  this.hideLoading();
  this.updateStatus(`${run.pictures.length.toLocaleString()} pictures by ${name}`);
  this.addToRecentArtists(session.typed);
}

/** One reading per artist at a time; it goes on while another tab is open. */
gatherSites(session, name) {
  if (session.gathering?.name === name) {
    this.showGatherProgress(session.gathering.message);
    return session.gathering.promise;
  }
  const token = `${name}:${Date.now()}`;
  const process = this.app?.startProcess?.({ toolId: this.id, label: `Reading all sites: ${name}`, total: 100 });
  const gathering = { name, message: 'Reading posts' };
  const off = window.electronAPI.allSites.onProgress((p) => {
    if (p.token !== token) return;
    gathering.message = p.message;
    process?.update({ done: p.total ? Math.round(p.done / p.total * 100) : 0, detail: p.message });
    if (session === this.session && this.isAllTab()) this.showGatherProgress(p.message);
  });
  session.gathering = gathering;
  session.allStale = false;
  gathering.promise = window.electronAPI.allSites.gather(name, token).then((result) => {
    if (result?.success) process?.finish({ message: `${result.pictures.length} pictures` });
    else if (result?.type === 'superseded') process?.finish({ message: 'Replaced', warning: true });
    else process?.finish({ message: result?.message || 'Failed', failed: true });
    // Kept until the tab takes it, if another one is open now.
    if (!result?.success || (session === this.session && this.isAllTab())) session.gathering = null;
    return result;
  }).finally(off);
  this.showGatherProgress(gathering.message);
  return gathering.promise;
}

showGatherProgress(message) {
  if (this.elements.loading_text) this.elements.loading_text.textContent = message;
}

/** Reads every site again. */
refreshAllSites() {
  if (!this.currentArtist || !this.session) return;
  this.session.gathering = null;
  this.runAllSites(this.currentArtist);
}

/* ---------- Showing ---------- */

/** Puts a reading on screen, with the filters and sort set. */
showPictures(run, { selected = new Set(), labelFilter = 'all', scrollTop = 0 } = {}) {
  if (this.session?.gathering?.name === this.currentArtist) this.session.gathering = null;
  this.allRun = run;
  const posts = run.pictures.filter(picture => this.passesFilters(picture)).map((picture) => {
    const post = { ...picture };
    if (post.larger) this.applyLarger(post, post.larger);
    return post;
  });
  this.currentPosts = this.sortPictures(this.prepareResults(posts));
  this.totalPostCount = run.pictures.length;
  this.hasMore = false;
  this.labelFilter = labelFilter;
  this.selectedPosts = new Set(this.currentPosts.map(post => post.id).filter(id => selected.has(id)));
  this.renderArtistHeader();
  this.renderTabs();
  this.displayPosts(this.currentPosts);
  this.renderSiteSummary();
  this.updateMoreSection();
  if (scrollTop && this.elements.posts_container) this.elements.posts_container.scrollTop = scrollTop;
}

/** The Filters menu, applied to what was read. Words must all be among the tags or in the text. */
passesFilters(post) {
  const { rating, minScore } = this.searchFilters;
  const meta = post.metadata || {};
  if (rating && String(meta.rating || '').toLowerCase() !== rating) return false;
  if (minScore != null && minScore !== '' && (meta.score || 0) < minScore) return false;
  const words = String(this.currentTagFilter || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!words.length) return true;
  const tags = new Set(Object.values(post.tags || {}).filter(Array.isArray).flat().map(tag => String(tag).toLowerCase().replace(/\s+/g, '_')));
  const text = post.source === 'e621' ? '' : String(meta.description || '').toLowerCase();
  const has = (word) => tags.has(word) || (text && text.includes(word.replace(/_/g, ' ')));
  return words.every(word => (word.startsWith('-') && word.length > 1 ? !has(word.slice(1)) : has(word)));
}

sortPictures(posts) {
  const by = (value) => [...posts].sort((a, b) => value(b) - value(a));
  switch (this.searchFilters.sortBy) {
    case 'id': return by(post => Date.parse(post.metadata?.uploadedAt || '') || 0);
    case 'score': return by(post => post.metadata?.score || 0);
    case 'favcount': return by(post => post.metadata?.favorites || 0);
    case 'random': return posts.map(post => [Math.random(), post]).sort((a, b) => a[0] - b[0]).map(([, post]) => post);
    default: return posts; // ranked for training by prepareResults
  }
}

/** Under the toolbar: what each site gave. A click opens that site's tab. */
renderSiteSummary() {
  const bar = this.elements.all_sites_bar;
  if (!bar) return;
  bar.style.display = this.isAllTab() && this.allRun ? '' : 'none';
  if (!this.allRun) return;
  this.elements.all_sites_text.innerHTML = this.allRun.sites.map(({ site, status, count, complete, account, message }) => {
    const [note, why] = SITE_NOTES[status] || [];
    const text = note || `${count.toLocaleString()}${complete ? '' : '+'}`;
    const title = status === 'ok'
      ? [account, `${count.toLocaleString()} images and videos read`, complete ? '' : 'Older posts were not read.'].filter(Boolean).join('\n')
      : message || why;
    return `<button type="button" class="site-count" data-site="${site}" title="${esc(title)}">${esc(nameOf(site))} <span>${esc(text)}</span></button>`;
  }).join('');
}

/* ---------- The largest copy ---------- */

/** Points a post's download at a larger copy of it, remembering its own. */
applyLarger(post, copy) {
  post.upgrade = { applied: true, site: copy.site, originalUrl: post.fileUrls?.original || null, originalType: post.metadata?.fileType || null };
  post.fileUrls = { ...post.fileUrls, original: copy.url };
  post.metadata = {
    ...post.metadata,
    fileType: copy.format || post.metadata?.fileType,
    dimensions: { width: copy.width, height: copy.height },
    fileSize: copy.fileSize || 0
  };
}

/** A larger copy downloaded in an earlier session: the file on disk has its size. */
checkUpgradeSaved(post) {
  const size = this.savedSizes[post.id];
  if (post.upgrade?.applied && size && size === post.metadata?.fileSize) post.upgrade.saved = true;
}

/** On the card: where the picture is from, and which copies there are. */
addCopiesBadge(card, post) {
  if (!post.copies || card.querySelector('.post-upgrade-badge')) return;
  const others = post.copies.length > 1;
  const [text, status] = post.maybe ? ['Check', 'ask']
    : post.larger ? [`${nameOf(post.larger.site)} ${dims(post.larger)}`, 'upgrade']
    : post.source !== 'e621' ? [[...new Set(post.copies.map(copy => nameOf(copy.site)))].join(', '), 'missing']
    : others ? [`${post.copies.length} copies`, 'same'] : [];
  if (!text) return;
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = `post-upgrade-badge post-copies-badge status-${status}`;
  badge.textContent = text;
  badge.title = [...post.copies.map(copy => `${nameOf(copy.site)}: ${describe(copy)}`), 'Click to see them'].join('\n');
  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (post.maybe) this.compareMaybe(post.id);
    else this.showCopies(post);
  });
  card.appendChild(badge);
}

/** Every copy of a picture, largest first; one put here by mistake can be taken out. */
showCopies(post) {
  const [first] = post.copies;
  // Told apart from the e621 post when there is one, since the caption is its.
  const main = post.copies.find(copy => copy.id === post.id) || first;
  const modal = this.showUpgradeModal({
    title: post.copies.length > 1 ? 'Copies of this picture' : `Only on ${nameOf(first.site)}`,
    count: '',
    body: `<div class="copies-list">${post.copies.map((copy, i) => `
      <figure>
        <img src="${esc(copy.preview)}" alt="${esc(copy.id)}" loading="lazy">
        <figcaption>
          <strong>${esc(nameOf(copy.site))}</strong><br>${esc(describe(copy))}${copy.url === post.fileUrls?.original ? '<br>The copy to download' : ''}
          <div class="copies-actions">
            ${copy.link || copy.site === 'e621' ? `<button type="button" class="btn btn-sm btn-secondary" data-open="${i}">Open post</button>` : ''}
            ${copy !== main ? `<button type="button" class="btn btn-sm btn-secondary" data-split="${i}" title="Show it as a picture of its own">Not the same</button>` : ''}
          </div>
        </figcaption>
      </figure>`).join('')}</div>`
  });
  const link = (copy) => (copy.site === 'e621' ? `https://e621.net/posts/${copy.id}` : copy.link);
  modal.querySelectorAll('[data-open]').forEach(btn => { btn.onclick = () => window.open(link(post.copies[Number(btn.dataset.open)]), '_blank'); });
  modal.querySelectorAll('[data-split]').forEach(btn => {
    btn.onclick = async () => {
      if (await this.answerSame(main.id, post.copies[Number(btn.dataset.split)].id, 'different')) this.closeUpgradeModal();
    };
  });
}

/* ---------- Is this the same picture? ---------- */

/** Side by side: this picture and the one it may be a copy of. */
compareMaybe(postId, { count = '', onDone = () => this.closeUpgradeModal() } = {}) {
  const post = this.currentPosts.find(p => p.id === postId);
  if (!post?.maybe) return onDone();
  const mine = post.copies[0];
  const other = post.maybe;
  let busy = false; // one answer per pair
  const answered = async (answer) => {
    if (busy) return;
    busy = true;
    if (answer === 'skip' || await this.answerSame(mine.id, other.id, answer)) onDone();
    busy = false;
  };
  const figure = (copy) => `
    <figure>
      <img src="${esc(copy.preview)}" alt="${esc(copy.id)}">
      <figcaption><strong>${esc(nameOf(copy.site))}</strong> ${esc(copy.id)}<br>${esc(describe(copy))}</figcaption>
    </figure>`;
  const modal = this.showUpgradeModal({
    title: 'Is this the same picture?',
    count,
    body: `<div class="upgrade-compare">${figure(other)}${figure(mine)}</div>`,
    footer: `
      <div class="post-metadata"><span class="meta-item">Alike: <span>${other.alike}%</span></span></div>
      <div class="upgrade-answers">
        <button class="btn btn-primary" data-answer="same" title="Show them as one picture (1)">1 Same</button>
        <button class="btn btn-secondary" data-answer="different" title="Keep both, also when one is an edited version (2)">2 Different</button>
        <button class="btn btn-secondary" data-answer="skip" title="Decide later (S)">Skip</button>
      </div>`,
    onKey: (e) => {
      const answer = { 1: 'same', 2: 'different', s: 'skip', S: 'skip', ArrowRight: 'skip' }[e.key];
      if (!answer) return false;
      answered(answer);
      return true;
    }
  });
  modal.querySelectorAll('[data-answer]').forEach(btn => { btn.onclick = () => answered(btn.dataset.answer); });
}

/** Saves an answer and shows the pictures as they are with it. Resolves to whether it was saved. */
async answerSame(a, b, answer) {
  const { view } = this;
  const result = await window.electronAPI.allSites.answer(a, b, answer);
  if (view !== this.view) return false;
  if (!result?.success) {
    this.showToast(result?.message || 'Could not save the answer', 'error');
    return false;
  }
  this.showPictures(result, { selected: this.selectedPosts, labelFilter: this.labelFilter, scrollTop: this.elements.posts_container?.scrollTop || 0 });
  return true;
}

/** Every pair still to check: between sites first, then with the files in the folder. */
reviewAll() {
  const between = this.currentPosts.filter(post => post.maybe && this.labelOf(post) === 'check').map(post => post.id);
  const files = this.currentPosts.filter(post => !post.maybe && this.matchResults?.get(post.id)?.status === 'ask' && !this.downloadedPosts.has(post.id)).map(post => post.id);
  const total = between.length + files.length;
  const next = (index) => {
    if (index >= between.length) return this.compareMatches(files, i => `${between.length + i + 1} of ${total}`);
    return this.compareMaybe(between[index], { count: `${index + 1} of ${total}`, onDone: () => next(index + 1) });
  };
  next(0);
}
}
