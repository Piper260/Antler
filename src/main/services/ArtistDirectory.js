/**
 * Which accounts belong to which e621 artist, for every site Artist/Character
 * Search can search. The e621 name is the main one: work from an artist's
 * other accounts goes into the dataset named after it.
 *
 * Kept in artists.json in Antler's data folder:
 *   artists   e621 name -> { accounts: { x, bluesky, inkbunny, pawchive }, folder, own }
 *             accounts: the one searched when that name is searched on the site
 *             folder: the dataset folder picked instead of the name's own
 *             own: not an e621 artist; the name is the user's own
 *             separate: handle folders the user doesn't want merged into it
 *   owners    "<site>:<account>" -> { artist, via }
 *             whose account it is; an artist can own several per site.
 *             via: 'user' (picked) or 'e621' (their e621 page lists it)
 *
 * An account id is a string: an X, Bluesky or Inkbunny handle, or a Bluesky
 * DID. A Pawchive one is a creator, { service, id, name }.
 *
 * The first run takes over the links saved before this file existed
 * (x-links.json, bluesky-links.json, and those in pawchive-upgrades.json),
 * and leaves those files as they were.
 */
const fs = require('fs');
const path = require('path');
const { handlesFromUrls, cleanHandle } = require('./xTimeline');
const { accountsFromUrls, parseActor } = require('./blueskyFormat');

const VERSION = 1;
// How long an answer from e621 that isn't saved ("nobody lists it") holds.
const CACHE_MS = 10 * 60 * 1000;

const artistKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, '_');
/** The dataset folder a name gives; "hale" and "hale." share one (see stringUtils.js). */
const folderKey = (name) => artistKey(name).replace(/_/g, ' ').replace(/[^\w\s-]/g, '').trim();

/** The folder names downloads under an account got before its artist was known. */
const accountFolders = (site, account) => {
  const name = typeof account === 'string' ? account : account?.name || account?.id || account?.publicId;
  return [name, site === 'bluesky' && String(name).replace(/\.bsky\.social$/i, '')].filter(Boolean).map(folderKey).filter(Boolean);
};

function problem(message, type) {
  const error = new Error(message);
  error.userMessage = message;
  error.type = type;
  return error;
}

const activeOf = (item) => (typeof item === 'object' ? item.active !== false : true);
const urlOf = (item) => String((typeof item === 'string' ? item : item?.url) || '');

function matchUrls(urls, pattern, toAccount) {
  return (urls || []).flatMap((item) => {
    const match = urlOf(item).match(pattern);
    const account = match && toAccount(match);
    return account ? [{ ...account, active: activeOf(item) }] : [];
  });
}

/** Pawchive creators as e621 links them: by Patreon name or id, SubscribeStar name or Pixiv id. */
function creatorsFromUrls(urls) {
  return [
    ...matchUrls(urls, /patreon\.com\/(?:user\?(?:.*&)?u=(\d+)|(?:(?:cw?|m)\/)?([\w-]+))/i, m => (m[1] ? { service: 'patreon', id: m[1] } : { service: 'patreon', publicId: m[2] })),
    ...matchUrls(urls, /subscribestar\.(?:adult|com)\/([\w-]+)/i, m => ({ service: 'subscribestar', id: m[1] })),
    ...matchUrls(urls, /pixiv\.net\/(?:[a-z]{2}\/)?(?:users\/|member\.php\?id=|fanbox\/creator\/)(\d+)/i, m => ({ service: 'fanbox', id: m[1] }))
  ];
}

const lower = (value) => String(value || '').toLowerCase();
const isCreator = (listed, creator) => listed.service === creator.service && (
  listed.id ? lower(listed.id) === lower(creator.id) : Boolean(creator.publicId) && lower(listed.publicId) === lower(creator.publicId));

/**
 * Per site: `ids` lists an account's keys, `listed` finds the accounts among
 * a page's links, `is` compares one of those with an account, `clean` reads
 * one as typed or pasted (null when it can't be one), and `patterns` are the
 * e621 link searches that would find it.
 */
const SITES = {
  x: {
    ids: handle => [lower(handle)],
    listed: urls => handlesFromUrls(urls).map(a => ({ id: a.handle, active: a.active })),
    is: (listed, handle) => lower(listed.id) === lower(handle),
    clean: text => cleanHandle(text) || null,
    patterns: handle => [`*twitter.com/${handle}*`, `*/x.com/${handle}*`]
  },
  bluesky: {
    ids: handle => [lower(handle)],
    listed: urls => accountsFromUrls(urls).map(a => ({ id: a.handle, active: a.active })),
    is: (listed, handle) => lower(listed.id) === lower(handle),
    clean: (text) => {
      const { did, handle } = parseActor(text);
      return did || handle || null;
    },
    patterns: handle => [`*bsky.app/profile/${handle}*`]
  },
  inkbunny: {
    ids: handle => [lower(handle)],
    // "/s/123" and "/submissionview.php" are pages, not people.
    listed: urls => matchUrls(urls, /inkbunny\.net\/(?!s\/|p\/)([\w-]+)\/?(?:[?#].*)?$/i, m => ({ id: m[1] })),
    is: (listed, handle) => lower(listed.id) === lower(handle),
    clean: text => String(text || '').trim().replace(/^.*inkbunny\.net\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').replace(/[^\w-]/g, '') || null,
    patterns: handle => [`*inkbunny.net/${handle}*`]
  },
  pawchive: {
    ids: creator => [`${creator.service}/${creator.id}`],
    listed: creatorsFromUrls,
    is: isCreator,
    clean: creator => (creator?.service && creator.id ? { service: String(creator.service), id: String(creator.id), name: String(creator.name || '') } : null),
    patterns: ({ service, id, publicId }) => ({
      patreon: [publicId && `*patreon.com/*${publicId}*`, `*patreon.com/user*u=${id}*`].filter(Boolean),
      subscribestar: [`*subscribestar*/${id}*`],
      fanbox: [`*pixiv.net/*${id}*`]
    }[service] || [])
  }
};

class ArtistDirectory {
  /**
   * @param {object} options
   * @param {string} [options.dataDir]  where artists.json is kept; without it nothing is saved
   * @param {object} [options.e621]     E621Service, to look artists up
   */
  constructor({ dataDir = null, e621 = null } = {}) {
    this.e621 = e621;
    this.dataDir = dataDir;
    this.path = dataDir ? path.join(dataDir, 'artists.json') : null;
    this.artists = {};
    this.owners = {};
    this.cache = new Map();
    this.load();
  }

  // ---- the file ----

  load() {
    if (!this.path) return;
    let text = null;
    try {
      text = fs.readFileSync(this.path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        // Unreadable for now: keep what is there, save nothing over it.
        console.warn('⚠️ Could not read artists.json:', error.message);
        this.path = null;
        return;
      }
    }
    if (text !== null) {
      try {
        const saved = JSON.parse(text);
        this.artists = saved.artists || {};
        this.owners = saved.owners || {};
        return;
      } catch (error) {
        console.warn('⚠️ artists.json is damaged; it was kept as artists.damaged.json:', error.message);
        try {
          fs.renameSync(this.path, path.join(this.dataDir, 'artists.damaged.json'));
        } catch {
          this.path = null;
          return;
        }
      }
    }
    this.takeOverLinks();
  }

  takeOverLinks() {
    for (const [site, file] of [['x', 'x-links.json'], ['bluesky', 'bluesky-links.json'], ['pawchive', 'pawchive-upgrades.json']]) {
      try {
        const { links } = JSON.parse(fs.readFileSync(path.join(this.dataDir, file), 'utf8'));
        for (const [artist, account] of Object.entries(links || {})) if (account) this.link(site, artist, account, 'user');
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`⚠️ Could not read ${file}:`, error.message);
      }
    }
    if (Object.keys(this.artists).length) this.save();
  }

  save() {
    if (!this.path) return;
    try {
      // Written beside it first, so a crash mid-write keeps the old file.
      fs.writeFileSync(`${this.path}.tmp`, JSON.stringify({ version: VERSION, artists: this.artists, owners: this.owners }, null, 2));
      fs.renameSync(`${this.path}.tmp`, this.path);
    } catch (error) {
      console.warn('⚠️ Could not save artists.json:', error.message);
    }
  }

  // ---- saved links ----

  /** The saved artist a name means: that very name, else the one sharing its folder. */
  keyFor(name) {
    const key = artistKey(name);
    if (Object.hasOwn(this.artists, key)) return key;
    const folder = folderKey(name);
    const same = folder ? Object.keys(this.artists).filter(other => folderKey(other) === folder) : [];
    return same.length === 1 ? same[0] : key;
  }

  /** The account saved for an artist on a site, or null. */
  getLink(site, artist) {
    const key = this.keyFor(artist);
    return (Object.hasOwn(this.artists, key) && this.artists[key].accounts?.[site]) || null;
  }

  /** An artist's saved choices: { artist, folder, own }. */
  describe(name) {
    const artist = this.keyFor(name);
    const entry = Object.hasOwn(this.artists, artist) ? this.artists[artist] : {};
    return { artist, folder: entry.folder || null, own: Boolean(entry.own) };
  }

  /** Saves the account an artist uses on a site, as typed or pasted. */
  setAccount(site, artist, account) {
    const clean = SITES[site].clean(account);
    if (!clean) throw problem('That is not an account name', 'invalid-input');
    return this.setLink(site, artist, clean);
  }

  /** Saves the dataset folder an artist's work goes to; null for the name's own. */
  setFolder(artist, folder) {
    const key = this.keyFor(artist);
    if (!key) throw problem('Choose the artist first', 'invalid-input');
    const entry = Object.hasOwn(this.artists, key) ? this.artists[key] : { accounts: {} };
    if (folder && !folderKey(folder)) throw problem('The folder needs a name with letters or numbers', 'invalid-input');
    if (folder && folderKey(folder) !== folderKey(key)) entry.folder = folder.trim();
    else delete entry.folder;
    this.artists[key] = entry;
    this.save();
    return this.describe(key);
  }

  /**
   * The user's answer to whose account this is: an e621 artist, or with
   * `own` a name of their own for someone e621 doesn't have.
   */
  async setOwner(site, accounts, name, { own = false } = {}) {
    let key = this.keyFor(name);
    if (!folderKey(name)) throw problem(own ? 'The folder needs a name with letters or numbers' : 'Type the artist\'s e621 name', 'invalid-input');
    if (!own) {
      const artist = await this.lookUp(name);
      if (!artist) throw problem(`e621 has no artist called "${name}"`, 'not-found');
      key = artist.name;
    }
    const entry = Object.hasOwn(this.artists, key) ? this.artists[key] : { accounts: {} };
    if (own) entry.own = true;
    else delete entry.own;
    this.artists[key] = entry;
    const ids = accounts.map(account => SITES[site].clean(account)).filter(Boolean);
    // Their account on this site, or one more when they already have one saved.
    if (ids.length && !entry.accounts[site]) this.link(site, key, ids[0], 'user');
    for (const id of ids.flatMap(account => SITES[site].ids(account))) {
      const owner = `${site}:${id}`;
      const before = this.artists[this.owners[owner]?.artist];
      if (before && before !== entry && before.accounts[site] && SITES[site].ids(before.accounts[site]).includes(id)) delete before.accounts[site];
      this.owners[owner] = { artist: key, via: 'user' };
    }
    this.cache.clear();
    this.save();
    return this.describe(key);
  }

  /** Saves which account an artist uses on a site; null removes it. */
  setLink(site, artist, account, via = 'user') {
    this.link(site, this.keyFor(artist), account, via);
    this.cache.clear();
    this.save();
    return this.getLink(site, artist);
  }

  link(site, artist, account, via) {
    const key = artistKey(artist);
    if (!key) return;
    const entry = Object.hasOwn(this.artists, key) ? this.artists[key] : { accounts: {} };
    const old = entry.accounts[site];
    if (old) for (const id of SITES[site].ids(old)) delete this.owners[`${site}:${id}`];
    if (!account) {
      delete entry.accounts[site];
      return;
    }
    // An account is one artist's: the one it was saved for before lets go of it.
    for (const id of SITES[site].ids(account)) {
      const before = this.artists[this.owners[`${site}:${id}`]?.artist];
      if (before && before !== entry && before.accounts[site] && SITES[site].ids(before.accounts[site]).includes(id)) delete before.accounts[site];
      this.owners[`${site}:${id}`] = { artist: key, via };
    }
    entry.accounts[site] = site === 'pawchive' ? { service: account.service, id: account.id, name: account.name } : account;
    this.artists[key] = entry;
  }

  /** The artist an account is known to belong to, or null. Several ids of one account may be given. */
  ownerOf(site, ...accounts) {
    for (const account of accounts.filter(Boolean)) {
      for (const id of SITES[site].ids(account)) {
        const key = `${site}:${id}`;
        if (Object.hasOwn(this.owners, key)) return this.owners[key].artist;
      }
    }
    return null;
  }

  // ---- asking e621 ----

  async cached(key, read) {
    const known = this.cache.get(key);
    if (known && Date.now() - known.at < CACHE_MS) return known.value;
    const value = await read();
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** The e621 artist of a name: { name, urls }, or null. Throws when e621 can't be asked. */
  lookUp(name) {
    if (!this.e621 || !artistKey(name)) return Promise.resolve(null);
    return this.cached(`artist:${artistKey(name)}`, () => this.e621.findArtist(name));
  }

  /**
   * An artist for the search page: { artist, folder, own, onE621, accounts },
   * with the names of their accounts on each site, the saved one or all their
   * e621 page lists. When e621 can't be asked, `unchecked` is true.
   */
  async overview(name) {
    const saved = this.describe(name);
    let found = null;
    let unchecked = false;
    if (!saved.own) {
      try {
        found = await this.lookUp(name);
      } catch (error) {
        console.warn('⚠️ e621 artist lookup failed:', error.message);
        unchecked = true;
      }
    }
    const label = account => (typeof account === 'string' ? account : account.name || account.id || account.publicId);
    const accounts = {};
    for (const site of Object.keys(SITES)) {
      const link = this.getLink(site, found?.name || name);
      const names = link ? [label(link)] : SITES[site].listed(found?.urls).filter(a => a.active).map(a => a.id || a.publicId);
      if (names.length) accounts[site] = [...new Set(names)];
    }
    return { ...(found ? this.describe(found.name) : saved), ...(found ? { artist: found.name } : {}), onE621: Boolean(found), unchecked, accounts };
  }

  /**
   * Which of `folders` (dataset names) are named after one of an artist's
   * accounts: work saved before the account was known to be theirs. Not the
   * folder their work goes to, ones kept separate, or one that is another
   * e621 artist's name.
   */
  async handleFolders(name, target, folders) {
    const key = this.keyFor(name);
    const saved = Object.hasOwn(this.artists, key) ? this.artists[key] : { accounts: {} };
    let urls = [];
    try {
      if (!saved.own) urls = (await this.lookUp(key))?.urls || [];
    } catch (error) {
      console.warn('⚠️ e621 artist lookup failed:', error.message);
    }
    const names = new Set();
    for (const site of Object.keys(SITES)) {
      const accounts = [saved.accounts[site], ...SITES[site].listed(urls).filter(a => a.active).map(a => (site === 'pawchive' ? a : a.id))].filter(Boolean);
      if (site !== 'pawchive') {
        for (const [owner, { artist }] of Object.entries(this.owners)) if (artist === key && owner.startsWith(`${site}:`)) accounts.push(owner.slice(site.length + 1));
      }
      for (const account of accounts) for (const folder of accountFolders(site, account)) names.add(folder);
    }
    const skip = new Set([target, key, ...(saved.separate || [])].map(folderKey));
    const out = [];
    for (const folder of folders) {
      const folderName = folderKey(folder);
      if (!names.has(folderName) || skip.has(folderName) || await this.isOtherArtist(folder, key)) continue;
      out.push(folder);
    }
    return out;
  }

  /** Whether a folder name is an artist of its own; when e621 can't say, it may be. */
  async isOtherArtist(folder, key) {
    const saved = this.keyFor(folder);
    if (saved !== key && Object.hasOwn(this.artists, saved)) return true;
    if (!this.e621) return false;
    try {
      const other = await this.lookUp(folder);
      if (!other || other.name === key) return false;
      // An entry without posts is a spare one of somebody's.
      return (await this.cached(`posts:${other.name}`, () => this.e621.postCounts([other.name]))).get(other.name) > 0;
    } catch {
      return true;
    }
  }

  /** Remembers that a handle folder is to stay as it is. */
  keepSeparate(name, folder) {
    const key = this.keyFor(name);
    const entry = Object.hasOwn(this.artists, key) ? this.artists[key] : { accounts: {} };
    entry.separate = [...new Set([...(entry.separate || []), folderKey(folder)])];
    this.artists[key] = entry;
    this.save();
  }

  /** The accounts on a site that an artist's e621 page lists: [{ id, active }]. */
  async accountsOf(site, name) {
    const artist = await this.lookUp(name);
    return artist ? SITES[site].listed(artist.urls) : [];
  }

  /**
   * The account a plain name means on a site.
   *   saved, e621   { account, artist }; e621: found on their page, and saved now
   *   several       their page lists more than one ({ artist, accounts })
   *   no-account    e621 has the artist, but no account on this site ({ artist })
   *   no-artist     e621 has no artist by that name
   * Throws when e621 can't be asked.
   */
  async accountFor(site, name) {
    const saved = this.getLink(site, name);
    if (saved) return { status: 'saved', account: saved, artist: this.keyFor(name) };
    const { artist: key, own } = this.describe(name);
    if (own) return { status: 'no-account', artist: key };
    const artist = await this.lookUp(name);
    if (!artist) return { status: 'no-artist' };
    const active = SITES[site].listed(artist.urls).filter(a => a.active);
    // Of several, only one typed exactly is certain; the rest is the user's choice.
    const accounts = active.length > 1 ? active.filter(a => lower(a.id || a.publicId) === lower(name).trim()).slice(0, 1) : active;
    if (accounts.length === 1) {
      const account = site === 'pawchive' ? accounts[0] : accounts[0].id;
      // A Pawchive creator is saved once Pawchive says which one it is.
      if (site === 'pawchive') return { status: 'e621', account, artist: artist.name };
      return { status: 'e621', account, artist: await this.saveFound(site, artist.name, account) };
    }
    if (active.length) return { status: 'several', artist: artist.name, accounts: active.map(a => a.id || a.publicId) };
    return { status: 'no-account', artist: artist.name };
  }

  /**
   * Saves an account found on an artist's e621 page, and returns the artist it
   * was saved for: not always the one asked for, whose entry may be an unused
   * second one of the same person ("x6udpngx" for "pngx").
   */
  async saveFound(site, artist, account) {
    const owner = (await this.findOwner(site, account)).artist || artist;
    this.setLink(site, owner, account, 'e621');
    return owner;
  }

  /**
   * Whose account this is: { status, artist, candidates }. `accounts` are the
   * ids of one account (a Bluesky handle and DID).
   *   known    saved, or listed on one e621 artist's page (then saved)
   *   several  listed by more than one artist who has posts
   *   none     no e621 artist lists it
   *   error    e621 could not be asked
   * With the artist's folder and own (describe), and the accounts asked for.
   */
  async findOwner(site, ...accounts) {
    const found = await this.ownerFrom(site, accounts);
    return { ...(found.artist ? this.describe(found.artist) : {}), ...found, accounts: accounts.filter(Boolean) };
  }

  async ownerFrom(site, accounts) {
    const known = this.ownerOf(site, ...accounts);
    if (known) return { status: 'known', artist: known };
    if (!this.e621) return { status: 'none', artist: null };
    const ids = accounts.filter(Boolean);
    try {
      const found = await this.cached(`owner:${site}:${JSON.stringify(ids)}`, () => this.searchOwner(site, ids));
      // The user may have linked it while e621 was being asked.
      const since = this.ownerOf(site, ...ids);
      if (since) return { status: 'known', artist: since };
      if (found.artist) {
        for (const account of ids) for (const id of SITES[site].ids(account)) this.owners[`${site}:${id}`] = { artist: found.artist, via: 'e621' };
        this.save();
      }
      return found;
    } catch (error) {
      console.warn(`⚠️ Could not ask e621 whose ${site} account this is:`, error.message);
      return { status: 'error', artist: null };
    }
  }

  async searchOwner(site, accounts) {
    const names = new Set();
    for (const account of accounts) {
      for (const pattern of SITES[site].patterns(account)) {
        for (const link of await this.e621.findArtistLinks(pattern)) {
          // The search is loose ("art" finds "artist"); only this very account
          // counts, and not one the artist has left, which others can take over.
          if (link.active && SITES[site].listed([link]).some(listed => SITES[site].is(listed, account))) names.add(link.artist);
        }
      }
    }
    if (!names.size) return { status: 'none', artist: null };
    let candidates = [...names];
    if (candidates.length > 1) {
      // e621 often has a second, unused entry for the same person.
      const counts = await this.e621.postCounts(candidates);
      const used = candidates.filter(name => counts.get(name) > 0);
      if (used.length) candidates = used;
    }
    return candidates.length === 1 ? { status: 'known', artist: candidates[0] } : { status: 'several', artist: null, candidates };
  }
}

module.exports = ArtistDirectory;
module.exports.artistKey = artistKey;
module.exports.folderKey = folderKey;
module.exports.creatorsFromUrls = creatorsFromUrls;
