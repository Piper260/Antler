// One artist, with a tab for each site.
//
// A search starts a session: the artist typed, and once known the e621 artist
// it is, whose dataset folder every tab uses. Each tab keeps its own results,
// selection and filters while another is open, and is searched the first time
// it is opened.
//
// Two questions can come up, and both answers are saved (main:
// services/ArtistDirectory.js):
//   which e621 artist is this account?  asked above the results; browsing
//                                       goes on, downloading waits for it
//   which account is this artist's?     asked in place of the results
//
// Mixed into ArtistSearchTool.
import { sanitizeForFilesystem } from '../../../utils/stringUtils.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TAB_ORDER = ['all', 'e621', 'x', 'bluesky', 'pawchive', 'inkbunny', 'e926'];

// What belongs to a tab rather than the artist, and how it starts out.
const TAB_FIELDS = {
  currentArtist: () => null, // the name the site was searched for
  currentPosts: () => [],
  selectedPosts: () => new Set(),
  postCategories: () => new Map(),
  currentPage: () => 1,
  currentPagination: () => null,
  hasMore: () => false,
  totalPostCount: () => 0,
  lastSelectedId: () => null,
  labelFilter: () => 'all',
  currentTagFilter: () => '',
  allRun: () => null, // what the All sites tab read (allSites.js)
  lastOwner: () => null // whose account the search was, as main found it
};

const ACCOUNT_HINTS = {
  x: '@handle or x.com link',
  bluesky: 'name.bsky.social or bsky.app link',
  inkbunny: 'Inkbunny username',
  pawchive: 'Search Pawchive creators'
};

/** The site a typed account names by itself, or null for a plain name. */
export function siteOfAccount(text) {
  const typed = String(text || '').trim();
  if (/(?:^|[/.@])(?:x|twitter)\.com\//i.test(typed)) return 'x';
  if (/bsky\.app\/profile\//i.test(typed) || /^did:(?:plc|web):/i.test(typed) || /^@?[\w-]+\.bsky\.social$/i.test(typed)) return 'bluesky';
  if (/inkbunny\.net\//i.test(typed)) return 'inkbunny';
  if (/^@[\w-]+(?:\.[\w-]+)+$/.test(typed)) return 'bluesky';
  if (/^@\w+$/.test(typed)) return 'x';
  return null;
}

/** An account as its tab and the questions show it. */
function accountLabel(site, account) {
  const name = typeof account === 'string' ? account : account?.name || account?.id || '';
  if (site === 'x') return `@${name.replace(/^@/, '')}`;
  if (site === 'bluesky') return name.startsWith('did:') ? 'linked' : name.replace(/\.bsky\.social$/, '');
  return /^\d+$/.test(name) ? 'linked' : name; // a bare id says nothing
}

export default class ArtistSearchTabs {
/* ---------- The session ---------- */

/** Anything that changes what is on screen calls this; slower answers to what was there before then drop out. */
newView() {
  this.view = Symbol('view');
  this.isLoadingMore = false;
  this.hideLoadingMore();
  return this.view;
}

/** Search: a new artist, or the same one again on this tab. */
async searchArtist() {
  const typed = this.elements.artist_input?.value?.trim();
  if (!typed) {
    this.showToast(`Please enter ${this.searchMode === 'artist' ? 'an artist' : 'a character'} name`, 'warning');
    return;
  }
  this.hideSuggestions();
  if (this.session?.typed !== typed) {
    this.clearSession();
    const site = this.searchMode === 'artist' ? siteOfAccount(typed) : null;
    if (site && site !== this.source) this.showSource(site);
    this.session = { typed, site, artist: null, accounts: {}, owner: null };
  }
  await this.openTab();
}

/** Forgets the artist and every tab's results. */
clearSession() {
  this.newView();
  if (this.session?.gathering) window.electronAPI.allSites.stop();
  this.session = null;
  this.tabs = new Map();
  this.tabLoaded = false;
  this.datasetArtist = null;
  this.datasetFolder = null;
  this.availableCategories = [];
  this.freshTab();
  this.resetDownloadStatus();
  this.resetXIndex();
  this.updateCategoryToolbarUI();
  this.hideArtistQuestion();
  this.hideFolderOffer();
  this.hideAccountPanel();
  if (this.elements.results_section) this.elements.results_section.style.display = 'none';
  this.renderArtistHeader();
  this.renderTabs();
}

freshTab() {
  for (const [field, start] of Object.entries(TAB_FIELDS)) this[field] = start();
  this.renderSiteSummary();
}

/** Whether downloads know their folder: false until an account's artist is settled. */
folderKnown() {
  return this.searchMode !== 'artist' || this.isE621Tab() || Boolean(this.session?.artist);
}

isE621Tab() {
  return this.site().api === 'e621';
}

/** Settles the session's artist: the folder, the header and the other tabs follow. */
async setSessionArtist({ artist, folder = null }) {
  const { session } = this;
  if (!session) return;
  const before = this.getDownloadFolderName();
  session.artist = artist;
  session.owner = null;
  this.datasetArtist = artist;
  this.datasetFolder = folder;
  this.hideArtistQuestion();
  if (this.getDownloadFolderName() !== before) this.resetDownloadStatus();
  this.renderArtistHeader();
  // The folder offer needs the accounts this finds.
  this.loadOverview(session, artist).then(() => { if (session === this.session) this.offerFolderMerge(); });
  await this.refreshAvailableCategories();
}

/** Reads the artist's accounts for the tabs. Resolves to the overview, or null. */
async loadOverview(session, name) {
  const found = await window.electronAPI.artists.overview(name);
  if (session !== this.session || !found?.success) return null;
  session.accounts = found.accounts;
  this.renderTabs();
  return found;
}

/* ---------- Tabs ---------- */

selectTab(id) {
  if (id === this.source) return;
  if (this.tabLoaded) this.tabs.set(this.source, this.takeTab());
  this.newView();
  this.showSource(id);
  this.hideAccountPanel();
  let saved = this.tabs.get(id);
  // An account was given, or X read, since All sites was.
  if (id === 'all' && this.session?.allStale) saved = null;
  this.tabs.delete(id);
  if (saved) this.restoreTab(saved);
  else {
    this.freshTab();
    this.tabLoaded = false;
    if (this.elements.tag_filter_input) this.setTagFilter('');
    if (this.session) this.openTab();
    else this.renderArtistHeader();
  }
}

takeTab() {
  const tab = { searchFilters: { ...this.searchFilters }, scrollTop: this.elements.posts_container?.scrollTop || 0 };
  for (const field of Object.keys(TAB_FIELDS)) tab[field] = this[field];
  return tab;
}

restoreTab(tab) {
  for (const field of Object.keys(TAB_FIELDS)) this[field] = tab[field];
  this.searchFilters = tab.searchFilters;
  this.tabLoaded = true;
  this.setTagFilter(this.currentTagFilter);
  if (this.elements.rating_filter) this.elements.rating_filter.value = this.searchFilters.rating || '';
  if (this.elements.min_score_filter) this.elements.min_score_filter.value = this.searchFilters.minScore ?? '';
  if (this.elements.sort_filter) this.elements.sort_filter.value = this.searchFilters.sortBy || 'training';

  if (this.currentPosts.length) this.displayPosts(this.currentPosts);
  else if (this.xIndexRunning()) this.showXWaiting();
  else this.showNoPosts();
  this.updateMoreSection();
  if (this.elements.posts_container) this.elements.posts_container.scrollTop = tab.scrollTop;
  this.updateCategoryToolbarUI();
  this.renderFiltersButton();
  this.renderSiteSummary();
  this.renderArtistHeader();
  this.renderTabs();
  this.showOwnerQuestion();
}

setTagFilter(text) {
  if (this.elements.tag_filter_input) this.elements.tag_filter_input.value = text;
  if (this.elements.clear_tag_filter_btn) this.elements.clear_tag_filter_btn.style.display = text ? 'inline-flex' : 'none';
}

/** Makes a site the current one, without searching it. */
showSource(id) {
  this.source = window.AntlerSites.has(id) ? id : 'e621';
  const site = this.site();
  if (this.elements.tag_filter_input) {
    this.elements.tag_filter_input.placeholder = site.refine?.placeholder || 'Refine by tags';
    this.elements.tag_filter_input.title = site.refine?.title || '';
  }
  try { localStorage.setItem('antler-search-source', this.source); } catch (_) { /* not remembered */ }
  this.suggestionCache?.clear();
  this.renderXIndex();
  this.renderTabs();
}

renderTabs() {
  const bar = this.elements.site_tabs;
  if (!bar) return;
  if (!bar.children.length) {
    bar.innerHTML = TAB_ORDER.map((id) => {
      const site = window.AntlerSites.get(id);
      return `<button type="button" class="site-tab" role="tab" data-site="${id}" title="${esc(site.note)}">${esc(id === 'e926' ? site.label : site.name)}<span class="site-tab-detail"></span></button>`;
    }).join('');
    bar.querySelectorAll('.site-tab').forEach(tab => this.on(tab, 'click', () => this.selectTab(tab.dataset.site)));
  }
  for (const tab of bar.children) {
    const id = tab.dataset.site;
    const current = id === this.source;
    tab.hidden = id === 'all' && this.searchMode !== 'artist';
    tab.classList.toggle('active', current);
    tab.setAttribute('aria-selected', String(current));
    tab.querySelector('.site-tab-detail').textContent = this.tabDetail(id);
  }
}

/** Beside a tab's name: the artist's account there, or their post count on e621. */
tabDetail(id) {
  if (!this.session || this.searchMode !== 'artist') return '';
  if (window.AntlerSites.get(id).tagTotals || id === 'all') {
    const total = id === this.source ? this.totalPostCount : this.tabs.get(id)?.totalPostCount;
    return total ? Number(total).toLocaleString() : '';
  }
  const accounts = this.session.accounts[id] || [];
  return accounts.length > 1 ? `${accounts.length} accounts` : accounts.length ? accountLabel(id, accounts[0]) : '';
}

/* ---------- Searching a tab ---------- */

/** Searches the current tab for the session's artist, or asks which account that is. */
async openTab() {
  const { session } = this;
  const view = this.newView();
  this.hideAccountPanel();
  this.renderArtistHeader();
  if (this.searchMode !== 'artist') return this.runSearch(session.typed);
  if (this.isAllTab()) return this.openAllTab(session);
  if (this.isE621Tab()) return this.openE621Tab(session);

  // An account typed for this very site is searched as it is.
  if (session.site === this.source) return this.runSearch(session.typed);
  if (session.site && !session.artist) {
    this.showNote(`Once ${session.typed}'s e621 artist is known, their ${this.site().name} account can be found.`);
    this.showOwnerQuestion();
    return;
  }

  this.showLoading();
  const name = session.artist || session.typed;
  const found = await window.electronAPI.artists.accountFor(this.source, name);
  if (view !== this.view) return;
  if (!found?.success) {
    this.showError(`Could not check e621 for ${name}'s ${this.site().name} account. ${found?.message || ''}`.trim());
    return;
  }
  if (found.status === 'no-artist' && !session.artist) {
    // Not an e621 name: an account on this site, then.
    session.site = this.source;
    return this.runSearch(session.typed);
  }
  if (!session.artist && found.artist) {
    const overview = await this.loadOverview(session, found.artist);
    if (view !== this.view) return;
    await this.setSessionArtist({ artist: found.artist, folder: overview?.folder });
    if (view !== this.view) return;
  }
  if (found.account) {
    if (found.status === 'e621') this.loadOverview(session, found.artist); // saved just now
    return this.runSearch(this.accountQuery(found));
  }
  this.showAccountPanel(found);
}

async openE621Tab(session) {
  if (!session.artist && session.site) {
    this.showNote(`Which e621 artist ${session.typed} is isn't known yet.`);
    this.showOwnerQuestion();
    return;
  }
  const view = this.view;
  const name = session.artist || session.typed;
  // The search runs while the artist's accounts, and exact name, are read.
  if (!session.artist) {
    session.artist = name;
    this.renderArtistHeader();
  }
  const reading = this.loadOverview(session, name);
  const searching = this.runSearch(name);
  const found = await reading;
  if (found?.onE621 && session === this.session) {
    // Results under the inexact name, on a tab left before this was known.
    for (const id of ['e621', 'e926']) if (this.tabs.get(id)?.currentArtist === name && found.artist !== name.toLowerCase().replace(/\s+/g, '_')) this.tabs.delete(id);
  }
  if (found && session === this.session) {
    const exact = found.onE621 && found.artist !== name.toLowerCase().replace(/\s+/g, '_');
    const folder = this.getDownloadFolderName();
    if (exact || found.folder !== this.datasetFolder || !this.datasetArtist) {
      await this.setSessionArtist({ artist: found.onE621 || found.own ? found.artist : name, folder: found.folder });
      if (session === this.session && this.isE621Tab()) {
        // "hale" is another tag than "hale.", the artist.
        if (exact) return this.runSearch(found.artist);
        await searching;
        if (session === this.session && this.currentPosts.length && this.getDownloadFolderName() !== folder) this.redrawStatus();
      }
    }
  }
  return view === this.view ? searching : undefined;
}

/** What to search for once the account is known. */
accountQuery({ account, artist }) {
  if (this.source === 'x') return `@${account}`;
  if (this.source === 'pawchive') return artist;
  return account;
}

/** After a search: whose account it was. */
async settleOwner(owner) {
  const { session } = this;
  if (!owner || this.searchMode !== 'artist' || this.isE621Tab()) return;
  if (owner.artist) {
    if (owner.artist !== session.artist || (owner.folder || null) !== this.datasetFolder) await this.setSessionArtist(owner);
  } else if (!session.artist) {
    session.owner = { ...owner, site: this.source };
  }
}

/* ---------- Header ---------- */

renderArtistHeader() {
  const { artist_header: header, artist_name_display: name, artist_folder_text: folder, change_artist_btn: change } = this.elements;
  if (!header) return;
  header.style.display = this.session ? '' : 'none';
  if (!this.session) return;
  name.textContent = (this.searchMode === 'artist' && this.session.artist) || this.session.typed;
  const known = this.searchMode !== 'artist' || Boolean(this.session.artist);
  folder.textContent = known ? `Saves to ${this.sessionFolderName()}` : 'No dataset yet';
  if (this.elements.open_folder_btn) this.elements.open_folder_btn.disabled = !known;
  change.style.display = this.searchMode === 'artist' ? '' : 'none';
  change.textContent = known ? 'Change' : 'Choose artist';
}

/** The folder, also while a tab without results is open. */
sessionFolderName() {
  return this.getDownloadFolderName(this.session?.artist || this.session?.typed);
}

/** A line in place of results, for a tab that can't be searched yet. */
showNote(text) {
  this.hideResultStates();
  if (this.elements.results_section) this.elements.results_section.style.display = 'flex';
  this.updateStatus('Ready');
  this.elements.account_panel.innerHTML = `<p class="upgrade-muted">${esc(text)}</p>`;
  this.elements.account_panel.style.display = '';
}

hideResultStates() {
  for (const el of [this.elements.loading_state, this.elements.posts_grid, this.elements.error_state]) if (el) el.style.display = 'none';
}

/* ---------- Which e621 artist? ---------- */

/** Asks for the artist when a search left it open. */
showOwnerQuestion() {
  if (this.session?.owner && !this.session.artist) this.askForArtist();
  else this.hideArtistQuestion();
}

hideArtistQuestion() {
  const box = this.elements.artist_question;
  if (box) {
    box.style.display = 'none';
    box.innerHTML = '';
  }
}

/** From the header's button: another folder, or another artist for this account. */
changeArtist() {
  if (this.elements.artist_question?.style.display !== 'none') this.hideArtistQuestion();
  else this.askForArtist({ changing: Boolean(this.session?.artist) });
}

askForArtist({ changing = false } = {}) {
  const box = this.elements.artist_question;
  const { session } = this;
  if (!box || !session) return;
  // The account being asked about: the one just searched, or the tab's.
  const owner = session.owner || (this.isE621Tab() || this.isAllTab() ? null : this.lastOwner);
  const who = owner?.accounts?.length ? accountLabel(owner.site, owner.accounts[0]) : session.typed;
  const several = owner?.status === 'several' ? owner.candidates : [];
  const title = changing ? 'Change where this goes' : `Which e621 artist is ${who}?`;
  const note = changing ? 'Files already downloaded stay where they are.'
    : several.length ? 'More than one e621 artist lists this account.'
    : owner?.status === 'error' ? 'e621 could not be asked. You can try again, or answer here.'
    : 'Their dataset will be used. You can look around first; downloading asks for this.';
  const canAssign = Boolean(owner?.accounts?.length);
  const folder = changing ? this.sessionFolderName() : sanitizeForFilesystem(who.replace(/_/g, ' '));

  box.innerHTML = `
    <div class="artist-question-title">${esc(title)}</div>
    <div class="upgrade-muted">${esc(note)}</div>
    ${several.length ? `<div class="artist-question-row">${several.map(name => `<button type="button" class="btn btn-sm btn-secondary" data-artist="${esc(name)}">${esc(name)}</button>`).join('')}</div>` : ''}
    <div class="artist-question-row">
      ${canAssign ? `
      <label class="artist-question-field"><span>${changing ? `e621 artist of ${esc(who)}` : 'e621 artist'}</span>
        <input type="text" class="posts-filter-control" data-field="artist" list="artist-question-names" autocomplete="off" placeholder="Name on e621"></label>
      <button type="button" class="btn btn-sm btn-primary" data-do="artist">Use artist</button>
      <datalist id="artist-question-names"></datalist>` : ''}
      <label class="artist-question-field"><span>${changing ? 'Dataset folder' : 'Not on e621? Name the folder'}</span>
        <input type="text" class="posts-filter-control" data-field="folder" list="artist-question-folders" autocomplete="off" value="${esc(folder)}"></label>
      <button type="button" class="btn btn-sm btn-secondary" data-do="folder">Use folder</button>
      <datalist id="artist-question-folders"></datalist>
      <span class="artist-question-side">
        ${!changing && owner?.status === 'error' ? '<button type="button" class="btn btn-sm btn-secondary" data-do="retry">Try again</button>' : ''}
        ${changing && !this.isE621Tab() && !this.isAllTab() ? '<button type="button" class="btn btn-sm btn-secondary" data-do="account">Use another account</button>' : ''}
        ${changing ? '<button type="button" class="btn btn-sm btn-secondary" data-do="close">Cancel</button>' : ''}
      </span>
    </div>
    <div class="artist-question-error" role="alert"></div>`;
  box.style.display = '';

  const artistInput = box.querySelector('[data-field="artist"]');
  const folderInput = box.querySelector('[data-field="folder"]');
  const actions = {
    artist: () => this.assignArtist(owner, artistInput.value.trim()),
    folder: () => (changing ? this.assignFolder(folderInput.value.trim()) : this.assignArtist(owner, folderInput.value.trim(), { own: true })),
    retry: () => this.openTab(),
    account: () => { this.hideArtistQuestion(); this.showAccountPanel({ status: 'change', artist: session.artist }); },
    close: () => this.hideArtistQuestion()
  };
  box.querySelectorAll('[data-do]').forEach(btn => { btn.onclick = actions[btn.dataset.do]; });
  box.querySelectorAll('[data-artist]').forEach(btn => { btn.onclick = () => this.assignArtist(owner, btn.dataset.artist); });
  folderInput.onkeydown = (e) => { if (e.key === 'Enter') actions.folder(); };
  if (artistInput) {
    artistInput.onkeydown = (e) => { if (e.key === 'Enter') actions.artist(); };
    artistInput.oninput = () => this.suggestArtists(artistInput, box.querySelector('#artist-question-names'));
  }
  window.electronAPI.utils.artistFolders().then((names) => {
    const list = box.querySelector('#artist-question-folders');
    if (list && Array.isArray(names)) list.innerHTML = names.map(name => `<option value="${esc(name)}"></option>`).join('');
  }).catch(() => { /* no list to pick from */ });
}

/** e621 names for the question's artist field, as it is typed in. */
suggestArtists(input, list) {
  clearTimeout(this.artistNamesTimer);
  const query = input.value.trim();
  if (query.length < 2) return;
  this.artistNamesTimer = setTimeout(async () => {
    const found = await window.electronAPI.e621.getArtistSuggestions(query.toLowerCase(), 8).catch(() => null);
    if (input.value.trim() !== query || !found?.success) return;
    list.innerHTML = (found.suggestions || []).map(name => `<option value="${esc(name)}"></option>`).join('');
  }, 200);
}

questionFailed(message) {
  const line = this.elements.artist_question?.querySelector('.artist-question-error');
  if (line) line.textContent = message;
}

/** Saves whose account it is, then compares the results with that dataset. */
async assignArtist(owner, name, options = {}) {
  const { session } = this;
  if (!name) return this.questionFailed(options.own ? 'Type a folder name' : 'Type the artist\'s e621 name');
  if (!owner?.accounts?.length) return this.questionFailed('Search an account first');
  const saved = await window.electronAPI.artists.setOwner(owner.site, owner.accounts, name, options);
  if (session !== this.session) return;
  if (!saved?.success) return this.questionFailed(saved?.message || 'Could not save that');
  // Tabs found through another artist are that artist's; this account's stays.
  if (session.artist && session.artist !== saved.artist) this.tabs.clear();
  await this.setSessionArtist(saved);
  if (this.tabLoaded) this.redrawStatus();
  else this.openTab();
}

async assignFolder(folder) {
  const { session } = this;
  const saved = await window.electronAPI.artists.setFolder(session.artist, folder);
  if (session !== this.session) return;
  if (!saved?.success) return this.questionFailed(saved?.message || 'Could not save that');
  await this.setSessionArtist({ artist: session.artist, folder: saved.folder });
  this.redrawStatus();
}

/** Marks the results again, now that they are compared with another folder. */
redrawStatus() {
  for (const card of this.elements.posts_grid_content?.children || []) {
    card.classList.remove('downloaded');
    card.querySelector('.post-match-badge')?.remove();
  }
  this.postCategories.clear();
  if (this.currentPosts.length) this.displayPosts(this.currentPosts);
}

/** For downloads: true when the folder is known; else asks for it. */
readyToDownload() {
  if (this.folderKnown()) return true;
  this.askForArtist();
  (this.elements.artist_question.querySelector('[data-field="artist"]') || this.elements.artist_question.querySelector('input'))?.focus();
  this.showToast('Choose the artist first, so the files go to the right dataset', 'warning');
  return false;
}

/* ---------- Which account? ---------- */

hideAccountPanel() {
  const panel = this.elements.account_panel;
  if (panel) {
    panel.style.display = 'none';
    panel.innerHTML = '';
  }
}

/** In place of results: the accounts to choose from, or a field for one. */
async showAccountPanel({ status, artist, accounts = [] }) {
  const panel = this.elements.account_panel;
  const { session, view, source } = this;
  const site = this.site().name;
  this.hideResultStates();
  if (this.elements.results_section) this.elements.results_section.style.display = 'flex';
  const note = {
    several: `Their e621 page lists more than one. Your choice is remembered.`,
    'not-archived': `Pawchive has no creator from the links on their e621 page. If they are there under another name, pick them here.`,
    change: 'Your choice is remembered.'
  }[status] || `Their e621 page lists no ${site} account. Your choice is remembered.`;
  const creators = source === 'pawchive';
  this.updateStatus('Ready');
  panel.innerHTML = `
    <h4>Which ${esc(site)} ${creators ? 'creator' : 'account'} is ${esc(artist)}?</h4>
    <p class="upgrade-muted">${esc(note)}</p>
    <div class="upgrade-creator-list"></div>
    <div class="upgrade-creator-search">
      <input type="text" class="form-input" placeholder="${esc(ACCOUNT_HINTS[source])}" value="${creators ? esc(String(artist).replace(/_/g, ' ')) : ''}">
      <button type="button" class="btn btn-secondary">${creators ? 'Search' : 'Use'}</button>
    </div>
    <div class="artist-question-error" role="alert"></div>`;
  panel.style.display = '';
  const list = panel.querySelector('.upgrade-creator-list');
  const input = panel.querySelector('input');
  const failed = (message) => { panel.querySelector('.artist-question-error').textContent = message; };

  const pick = async (account) => {
    const saved = await window.electronAPI.artists.setAccount(source, artist, account);
    if (session !== this.session || source !== this.source) return;
    if (!saved?.success) return failed(saved?.message || 'Could not save that');
    // From here the account is found by the artist's name.
    if (session.site === source) session.site = null;
    session.allStale = true;
    this.loadOverview(session, artist);
    this.openTab();
  };
  const show = (rows) => {
    list.innerHTML = rows.map((account, i) => `
      <button type="button" class="upgrade-creator" data-index="${i}">
        <span class="upgrade-creator-name">${esc(typeof account === 'string' ? account : account.name)}</span>
        ${account.service ? `<span class="upgrade-muted">${esc(account.service)}, ${Number(account.favorited || 0).toLocaleString()} favourites</span>` : ''}
      </button>`).join('');
    list.querySelectorAll('.upgrade-creator').forEach(btn => { btn.onclick = () => pick(rows[Number(btn.dataset.index)]); });
  };
  const searchCreators = async () => {
    failed('');
    const found = await window.electronAPI.pawchive.findCreators(input.value.trim(), 10);
    if (view !== this.view) return;
    show(found?.creators || []);
    if (!found?.success) failed(found?.message || 'Could not load creators');
    else if (!found.creators.length) failed('No creators with that name. Try another spelling.');
  };
  const go = () => (creators ? searchCreators() : pick(input.value.trim()));
  panel.querySelector('.upgrade-creator-search button').onclick = go;
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };

  let rows = accounts;
  if (status === 'change' && !creators) {
    const found = await window.electronAPI.artists.accountsOf(source, artist);
    if (view !== this.view) return;
    rows = found?.accounts || [];
  }
  if (rows.length) show(rows);
  else if (creators) searchCreators();
  else input.focus();
}
}
