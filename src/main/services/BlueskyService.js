/**
 * Bluesky search for Artist/Character Search, through Bluesky's public API
 * (https://docs.bsky.app). No account is needed.
 *
 *  - Artist: the account's posts with pictures or video
 *    (app.bsky.feed.getAuthorFeed, filter posts_with_media), newest first.
 *    With words to refine by, a search limited to that author instead.
 *  - Character: a text search of all posts (app.bsky.feed.searchPosts).
 *    Without an account Bluesky answers only its first page (100 posts; the
 *    next is refused), and it can't ask for posts with pictures, so a text
 *    search is one page of the newest or top posts that have them.
 *
 * An artist can be given as a handle, a bsky.app link, a DID, or a plain
 * name: the e621 artist of that name is looked up, and the Bluesky account
 * their e621 page links to is used (and remembered, see ArtistDirectory.js).
 *
 * Bluesky pages by cursor, not page number, so the cursor that starts each
 * page is kept per search. Files are the originals from the artist's own
 * server (see blueskyFormat.js), which is found once per account.
 */
const { userAgent } = require('../utils/userAgent');
const { withRetries } = require('../utils/retry');
const format = require('./blueskyFormat');
const ArtistDirectory = require('./ArtistDirectory');

// Reads are cached and served from public.api; searchPosts isn't served
// there without an account, but is on api.bsky.app.
const APPVIEW = 'https://public.api.bsky.app/xrpc';
const SEARCH = 'https://api.bsky.app/xrpc';
const PLC = 'https://plc.directory';
// Bluesky allows 3000 requests per 5 minutes; stay well under it.
const REQUEST_GAP = 150;
const PAGE_SIZE = 100;
const MAX_SEARCHES = 50;
const RATING_FILTER = { s: 'Unknown', safe: 'Unknown', q: 'Questionable', questionable: 'Questionable', e: 'Explicit', explicit: 'Explicit' };

const artistKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, '_');

function failure(message, type, status) {
  const error = new Error(message);
  error.userMessage = message;
  error.type = type;
  if (status) error.status = status;
  return error;
}

class BlueskyService {
  /**
   * @param {object} options
   * @param {object} [options.directory]  ArtistDirectory: whose account is whose
   * @param {Function} [options.fetch]    for tests
   */
  constructor({ directory = new ArtistDirectory(), fetch: fetchImpl = globalThis.fetch } = {}) {
    this.directory = directory;
    this.fetch = fetchImpl;
    this.lastRequest = 0;
    this.pds = new Map(); // did -> server
    this.searches = new Map(); // search key -> { cursors: [], account }
  }

  // ---- requests ----

  async request(url) {
    const wait = this.lastRequest + REQUEST_GAP - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    this.lastRequest = Date.now();
    let response;
    try {
      response = await this.fetch(url, { headers: { Accept: 'application/json', 'User-Agent': userAgent() }, signal: AbortSignal.timeout(20000) });
    } catch (error) {
      throw failure(error.name === 'TimeoutError' ? 'Bluesky took too long to answer' : 'Network error. Please check your internet connection.', error.name === 'TimeoutError' ? 'timeout' : 'network-error');
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data;
    const message = data?.message || '';
    if (response.status === 429) throw failure('Bluesky is limiting requests. Wait a few minutes and search again', 'rate-limited', 429);
    if (/not found/i.test(message)) throw failure('No Bluesky account by that name', 'not-found', response.status);
    if (/deactivated|suspended|takendown|taken down/i.test(message)) throw failure(`That Bluesky account is not available (${message})`, 'unavailable', response.status);
    if (response.status === 401 || response.status === 403) throw failure('Bluesky refused this without an account', 'needs-sign-in', response.status);
    throw failure(`Bluesky error ${response.status}${message ? `: ${message}` : ''}`, 'api-error', response.status);
  }

  /** An XRPC call, tried again when the failure looks temporary. */
  call(method, params = {}, host = APPVIEW) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      for (const item of [].concat(value)) query.append(key, String(item));
    }
    return withRetries(() => this.request(`${host}/${method}?${query}`), {
      onRetry: (error, n) => console.warn(`⚠️ Bluesky ${method} failed (${error.message}); trying again (${n + 1}/3)`)
    });
  }

  // ---- accounts ----

  getLink(artist) {
    return this.directory.getLink('bluesky', artist);
  }

  setLink(artist, handle) {
    const parsed = format.parseActor(handle);
    return this.directory.setLink('bluesky', artist, parsed.did || parsed.handle || null);
  }

  /**
   * The account a typed name means: { did, handle, displayName, posts, via, owner }.
   * via says how it was found: 'typed', 'saved', 'e621' or 'guessed'; owner is
   * the e621 artist it belongs to (ArtistDirectory.findOwner).
   */
  async resolveAccount(input) {
    const parsed = format.parseActor(input);
    let actor = parsed.did || parsed.handle;
    let via = 'typed';
    if (!actor) {
      const name = parsed.name;
      if (!name) throw failure('Give the artist\'s Bluesky handle, such as name.bsky.social', 'invalid-input');
      let found;
      try {
        found = await this.directory.accountFor('bluesky', name);
      } catch (error) {
        console.warn('⚠️ e621 artist lookup failed:', error.message);
        throw failure(`Could not check ${name} on e621. To search one Bluesky account anyway, give its handle, such as name.bsky.social`, 'e621-error');
      }
      if (found.account) {
        actor = found.account;
        via = found.status;
      } else if (found.status === 'several') {
        throw failure(`${found.artist}'s e621 page links to more than one Bluesky account (${found.accounts.join(', ')}). Search for one of them by handle`, 'ambiguous');
      } else if (found.status === 'no-account') {
        // Guessing here could bring in a stranger with the same name.
        throw failure(`${found.artist}'s e621 page links no Bluesky account. Give the handle, or use Find on Bluesky from their e621 results`, 'not-found');
      } else {
        // Not an e621 artist. Most accounts are name.bsky.social.
        actor = `${name.toLowerCase().replace(/[^a-z0-9-]/g, '')}.bsky.social`;
        via = 'guessed';
      }
    }
    let profile;
    try {
      profile = await this.call('app.bsky.actor.getProfile', { actor });
    } catch (error) {
      if (error.type === 'not-found' && via === 'guessed') {
        throw failure(`No Bluesky account found for ${input}. Give the handle (such as name.bsky.social), or link it to the e621 artist`, 'not-found');
      }
      throw error;
    }
    // The e621 artist this account belongs to: their dataset is the one used.
    const owner = await this.directory.findOwner('bluesky', ...new Set([actor, profile.handle, profile.did]));
    return { did: profile.did, handle: profile.handle, displayName: profile.displayName || '', posts: profile.postsCount || 0, via, owner };
  }

  /** The handles of accounts given by handle or DID, each once; gone ones are left out. */
  async handlesOf(actors) {
    const found = new Map();
    for (const actor of actors) {
      try {
        const profile = await this.call('app.bsky.actor.getProfile', { actor });
        found.set(profile.did, profile.handle);
      } catch (error) {
        if (!['not-found', 'unavailable'].includes(error.type)) found.set(actor, actor);
      }
    }
    return [...found.values()];
  }

  /** The server holding an account's files; null when it can't be found. */
  async pdsOf(did) {
    if (this.pds.has(did)) return this.pds.get(did);
    let server = null;
    try {
      const url = did.startsWith('did:web:')
        ? `https://${decodeURIComponent(did.slice('did:web:'.length)).replace(/:/g, '/')}/.well-known/did.json`
        : `${PLC}/${encodeURIComponent(did)}`;
      server = format.pdsFromDidDocument(await this.request(url));
    } catch (error) {
      console.warn(`⚠️ Could not find the server of ${did}:`, error.message);
    }
    this.pds.set(did, server);
    return server;
  }

  /** Post views as posts, with each author's server looked up for the originals. */
  async toPosts(views) {
    const dids = [...new Set(views.map(view => view.author?.did).filter(Boolean))];
    for (let i = 0; i < dids.length; i += 8) await Promise.all(dids.slice(i, i + 8).map(did => this.pdsOf(did)));
    return views.flatMap(view => format.postsFromView(view, this.pds.get(view.author?.did) || null));
  }

  // ---- search ----

  /**
   * Artist or character search. Returns the shape E621IPC's search handlers
   * give: { posts, pagination: { currentPage, hasMore, totalCount }, account }.
   */
  async search(mode, name, options = {}) {
    const page = Math.max(1, Number(options.page) || 1);
    const words = (options.additionalTags || []).map(String).filter(Boolean);
    const top = ['score', 'favcount', 'training'].includes(options.sortBy);
    const key = JSON.stringify([mode, artistKey(name), words, top]);
    let state = this.searches.get(key);
    if (!state || page === 1) {
      const account = mode === 'artist' ? await this.resolveAccount(name) : null;
      state = { cursors: [undefined], account };
      this.searches.set(key, state);
      if (this.searches.size > MAX_SEARCHES) this.searches.delete(this.searches.keys().next().value);
    }

    // A page not reached yet: read the ones before it first.
    let posts = [];
    let next = null;
    for (let at = Math.min(page, state.cursors.length); at <= page; at++) {
      if (at > 1 && state.cursors[at - 1] === null) break; // nothing more
      ({ posts, next } = await this.readPage(mode, name, words, top, state, state.cursors[at - 1]));
      state.cursors[at] = next;
    }
    if (page > 1 && state.cursors[page - 1] === null) posts = [];

    const rating = RATING_FILTER[String(options.rating || '').toLowerCase()];
    if (rating) posts = posts.filter(post => post.metadata.rating === rating);
    if (options.minScore != null) posts = posts.filter(post => post.metadata.favorites >= options.minScore);
    if (options.sortBy === 'score' || options.sortBy === 'favcount') posts.sort((a, b) => b.metadata.favorites - a.metadata.favorites);
    else if (options.sortBy === 'random') posts.sort(() => Math.random() - 0.5);

    return {
      posts,
      pagination: { currentPage: page, hasMore: Boolean(next), totalCount: 0 },
      linkedArtist: state.account?.owner.artist || null,
      owner: state.account?.owner || null,
      account: state.account ? { handle: state.account.handle, displayName: state.account.displayName, via: state.account.via } : null
    };
  }

  /** One page from `cursor`: { posts, next } where next is null at the end. */
  async readPage(mode, name, words, top, state, cursor) {
    const { account } = state;
    if (mode === 'artist' && !words.length) {
      const data = await this.call('app.bsky.feed.getAuthorFeed', { actor: account.did, filter: 'posts_with_media', limit: PAGE_SIZE, cursor });
      // Reposts and pinned posts by others aren't the artist's work.
      const views = (data.feed || []).filter(item => !item.reason && item.post?.author?.did === account.did).map(item => item.post);
      return { posts: await this.toPosts(views), next: data.cursor && data.feed?.length ? data.cursor : null };
    }

    // A text search: everyone's posts for a character, the artist's with words.
    const q = mode === 'artist' ? words.join(' ') : [String(name).replace(/_/g, ' '), ...words].join(' ');
    const params = { q, limit: PAGE_SIZE, sort: top ? 'top' : 'latest', author: account?.did };
    // Only the first page is open without an account, so there is no next.
    const data = await this.call('app.bsky.feed.searchPosts', params, SEARCH);
    const views = new Map(); // uri -> view: a post can be listed twice
    for (const view of data.posts || []) if (format.mediaOf(view).length) views.set(view.uri, view);
    const posts = (await this.toPosts([...views.values()])).filter(post => !words.length || format.matchesWords(post, words) || mode === 'character');
    return { posts, next: null };
  }

  /** Handles starting with the query. */
  async artistSuggestions(query, limit = 10) {
    if (!query || query.length < 2) return [];
    const data = await this.call('app.bsky.actor.searchActorsTypeahead', { q: query, limit: Math.min(limit, 25) });
    return (data.actors || []).map(actor => actor.handle).filter(handle => handle && handle !== 'handle.invalid');
  }
}

module.exports = BlueskyService;
module.exports.PAGE_SIZE = PAGE_SIZE;
