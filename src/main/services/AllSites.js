/**
 * An artist's work from every site, each picture once.
 *
 * Reads the artist's posts from e621 and from their account on the other
 * sites (ArtistDirectory knows which), compares the thumbnails
 * (imageMatch.compareLooks), and puts copies of one picture together. The e621 post
 * stands for a picture when there is one, since its tags make the caption;
 * the largest copy is the one to download.
 *
 * X can only be read by scrolling the profile in a window, so what the X tab
 * has already read is used.
 *
 * Answers to "is this the same picture?" are kept in <user data>/all-sites.json
 * by pair of post ids.
 */
const fs = require('fs');
const match = require('./imageMatch');
const { postOf } = require('./postIds');
const { writeFileSafe } = require('../utils/safeWrite');

// Which copy stands for the picture, and wins when sizes are the same.
const ORDER = ['e621', 'pawchive', 'inkbunny', 'bluesky', 'x'];
const PAGES = { pawchive: 40, inkbunny: 20, bluesky: 30 };
const STILL = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp']);
const CONCURRENCY = 12;
const SHAPE_TOLERANCE = 0.05;
const REPOST = 0.9995; // on one site, at least this alike is one picture posted twice
const YIELD_EVERY = 100;

const pairKey = (a, b) => [String(a), String(b)].sort().join('|');
const isRepost = (a, b) => {
  const { alike, verdict } = match.compareLooks(a.look, b.look);
  return verdict === 'same' && alike >= REPOST;
};
const pixels = (size) => (size?.width || 0) * (size?.height || 0);

/** Runs `fn` over `items`, a few at a time; failures become null. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (_) { /* stays null */ }
    }
  }));
  return out;
}

/**
 * Puts copies of one picture together.
 *
 * Site by site, each post goes to the most similar picture so far, closest
 * pairs first, and a picture takes one image per post: alternate versions
 * look as alike as copies do, but an artist posting two together means both.
 *
 * @param items    [{ id, site, look, shape }]; look from imageMatch.readLook,
 *                 null for what can't be compared (videos), kept as it is
 * @param answers  { pairKey: 'same' | 'different' }
 * @returns [{ members: [item], maybe: { item, alike } | null }] - maybe is a
 *          member of another picture this one might be a copy of
 */
async function groupPictures(items, answers = {}) {
  const groups = [];
  let steps = 0;
  const breathe = async () => { if (++steps % YIELD_EVERY === 0) await new Promise(resolve => setImmediate(resolve)); };

  for (const site of ORDER) {
    const mine = items.filter(item => item.site === site);
    const before = groups.length; // pictures from the sites before this one
    const pairs = [];
    const best = new Map(); // item -> its closest picture, sure or not
    for (const item of mine) {
      await breathe();
      if (!item.look) continue;
      for (let g = 0; g < before; g++) {
        let near = null; // the most similar copy
        let answer = null;
        for (const member of groups[g].members) {
          const said = answers[pairKey(item.id, member.id)];
          if (said === 'different') { answer = said; break; }
          if (said === 'same') answer = said;
          const found = match.compareLooks(item.look, member.look);
          const rank = found.alike + (found.verdict === 'same' ? 1 : 0);
          if (!near || rank > near.rank) near = { ...found, rank, member };
        }
        if (answer === 'different' || (answer !== 'same' && !near.verdict)) continue;
        const close = near.member;
        const sameShape = !item.shape || !close.shape || Math.abs(item.shape - close.shape) / Math.max(item.shape, close.shape) <= SHAPE_TOLERANCE;
        const sure = answer === 'same' || (near.verdict === 'same' && sameShape);
        const pair = { item, group: groups[g], close, alike: near.alike, sure, rank: answer === 'same' ? 3 : near.alike + (sure ? 1 : 0) };
        if (pair.sure) pairs.push(pair);
        if (!best.has(item) || best.get(item).rank < pair.rank) best.set(item, pair);
      }
    }

    const placed = new Set();
    const has = (group, item) => group.members.some(member => member.site === site && (site === 'e621' || postOf(member.id) === postOf(item.id)));
    const taken = (group) => group.members.some(member => member.site === site);
    for (const { item, group } of pairs.sort((a, b) => b.rank - a.rank)) {
      if (placed.has(item) || taken(group)) continue;
      group.members.push(item);
      placed.add(item);
    }

    for (const item of mine) {
      await breathe();
      if (placed.has(item)) continue;
      const again = item.look && site !== 'e621' && groups.find(group => !has(group, item)
        && !group.members.some(member => answers[pairKey(item.id, member.id)] === 'different')
        && group.members.some(member => member.site === site && isRepost(item, member)));
      if (again) {
        again.members.push(item);
        continue;
      }
      // A close picture that already has this site's copy: this is another version of it.
      const near = best.get(item);
      const maybe = near && !near.sure && !taken(near.group) ? { item: near.close, alike: near.alike } : null;
      groups.push({ members: [item], maybe });
    }
  }
  return groups;
}

/** A copy as the window shows it. */
function copyOf({ post, site }, size) {
  return {
    id: post.id,
    site,
    url: post.fileUrls?.original || null,
    preview: post.fileUrls?.sample || post.fileUrls?.preview || null,
    link: post.metadata?.sources?.[0] || null,
    width: size?.width || 0,
    height: size?.height || 0,
    fileSize: size?.fileSize || 0,
    format: post.metadata?.fileType || ''
  };
}

/**
 * One picture as a post for the grid: the post that stands for it, with
 * `copies` (every site's, largest first) and `larger` when another copy than
 * its own is the one to download.
 * @param sizeOf  item -> { width, height, fileSize }
 */
function pictureOf({ members, maybe }, sizeOf) {
  // A copy without its original can't be the one to download.
  const area = (item) => (item.post.fileUrls?.original ? pixels(sizeOf(item)) : 0);
  const ranked = members.map((item, i) => ({ item, i })).sort((a, b) => area(b.item) - area(a.item) || a.i - b.i).map(({ item }) => item);
  const base = members.find(item => item.site === 'e621') || ranked[0];
  const clear = ranked[0] !== base && area(ranked[0]) > 0 && area(ranked[0]) >= area(base) * match.BIGGER;
  const size = sizeOf(base);
  return {
    ...base.post,
    metadata: { ...base.post.metadata, ...(size.width ? { dimensions: { width: size.width, height: size.height }, fileSize: size.fileSize || base.post.metadata?.fileSize || 0 } : {}) },
    source: base.site,
    copies: ranked.map(item => copyOf(item, sizeOf(item))),
    larger: clear ? copyOf(ranked[0], sizeOf(ranked[0])) : null,
    maybe: maybe ? { ...copyOf(maybe.item, sizeOf(maybe.item)), alike: Math.round(maybe.alike * 100) } : null
  };
}

class AllSites {
  /**
   * @param {object} options
   * @param {Function} options.accountFor  (site, artist) -> { status, account, artist, accounts }
   * @param {object} options.services      { e621, pawchive, inkbunny, bluesky, x }
   * @param {Function} options.matcher     () -> PictureMatch, which remembers thumbnails
   * @param {string} [options.storePath]
   * @param {Function} [options.imageSize] for tests
   */
  constructor({ accountFor, services, matcher, storePath = null, imageSize = match.imageSize }) {
    this.accountFor = accountFor;
    this.services = services;
    this.matcher = matcher;
    this.storePath = storePath;
    this.imageSize = imageSize;
    this.store = { answers: {}, sizes: {} };
    this.saving = Promise.resolve();
    this.unreadable = new Set(); // files a site has lost, until the next reading
    this.last = null; // { items, sites } of the artist last read
    this.run = null;
    try {
      const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      this.store = { answers: saved.answers || {}, sizes: saved.sizes || {} };
    } catch (_) { /* first run, or unreadable: start empty */ }
  }

  /** One write at a time: two at once can fail on Windows, or leave the older one. */
  save() {
    if (!this.storePath) return this.saving;
    this.saving = this.saving
      .then(() => writeFileSafe(this.storePath, JSON.stringify(this.store)))
      .catch(error => console.warn('⚠️ Could not save all-sites.json:', error.message));
    return this.saving;
  }

  stop() {
    if (this.run) this.run.stopped = true;
  }

  /**
   * Every picture by an artist: { pictures, sites }. `sites` says how each
   * one went: { site, status, count, complete, account, message }, status one
   * of ok, no-account, choose, unread (X), error.
   * @param onProgress ({ done, total, message })
   */
  async gather(artist, onProgress = () => {}) {
    this.stop();
    const run = { stopped: false };
    this.unreadable.clear();
    this.run = run;
    const check = () => {
      if (run.stopped) throw Object.assign(new Error('Replaced by a newer search'), { type: 'superseded' });
    };

    const counts = {};
    const reading = () => onProgress({ done: 0, total: 0, message: `Reading posts: ${Object.entries(counts).map(([site, n]) => `${n} from ${site}`).join(', ') || 'starting'}` });
    reading();
    const sites = await Promise.all(ORDER.map(async (site) => {
      try {
        return await this.readSite(site, artist, (n) => {
          check();
          counts[site] = n;
          reading();
        });
      } catch (error) {
        check();
        console.warn(`⚠️ All sites: ${site} failed:`, error.message);
        return { site, status: 'error', message: error.userMessage || error.message, posts: [] };
      }
    }));
    check();

    const items = sites.flatMap(({ site, posts }) => posts.map(post => ({ id: post.id, site, post, look: null, shape: 0 })));
    const stills = items.filter(({ post }) => STILL.has(String(post.metadata?.fileType || '').toLowerCase()));
    let done = 0;
    let missed = 0;
    await mapLimit(stills, CONCURRENCY, async (item) => {
      check();
      try {
        const print = await this.matcher().fingerprintPost({ preview: item.post.fileUrls?.preview || item.post.fileUrls?.sample });
        item.look = match.readLook(print?.look);
        item.shape = print?.shape || 0;
      } catch (_) {
        missed++; // shown as a picture of its own
      }
      done++;
      if (done % 5 === 0 || done === stills.length) onProgress({ done, total: stills.length, message: `Comparing pictures: ${done} of ${stills.length}` });
    });
    check();
    if (missed) console.warn(`⚠️ All sites: ${missed} thumbnails could not be read`);

    this.last = { items, sites: sites.map(({ posts, ...rest }) => ({ ...rest, count: posts.length })) };
    const result = await this.pictures(onProgress, check);
    console.log(`🖼️ All sites: ${artist}: ${items.length} posts, ${result.pictures.length} pictures`);
    return result;
  }

  /** The pictures of the artist last read, with the answers as they are now. */
  async pictures(onProgress = () => {}, check = () => {}) {
    const { items, sites } = this.last;
    const groups = await groupPictures(items, this.store.answers);
    check();

    // Pawchive doesn't say how large its images are: read it where it matters.
    const known = (item) => pixels(item.post.metadata?.dimensions) > 0 || this.store.sizes[item.post.fileUrls?.original];
    const compared = new Set(groups.flatMap(group => (group.members.length > 1 || group.maybe ? [...group.members, ...(group.maybe ? [group.maybe.item] : [])] : [])));
    const unknown = [...compared].filter(item => item.post.fileUrls?.original && !known(item) && !this.unreadable.has(item.post.fileUrls.original));
    let done = 0;
    await mapLimit(unknown, 6, async (item) => {
      check();
      const url = item.post.fileUrls.original;
      try {
        const { width, height, fileSize } = await this.imageSize(url);
        this.store.sizes[url] = { width, height, fileSize };
      } catch (error) {
        check();
        this.unreadable.add(url);
      } finally {
        onProgress({ done: ++done, total: unknown.length, message: `Checking sizes: ${done} of ${unknown.length}` });
      }
    });
    check();
    if (unknown.length) this.save();

    const sizeOf = ({ post }) => (pixels(post.metadata?.dimensions)
      ? { ...post.metadata.dimensions, fileSize: post.metadata.fileSize || 0 }
      : this.store.sizes[post.fileUrls?.original] || { width: 0, height: 0, fileSize: 0 });
    return { pictures: groups.map(group => pictureOf(group, sizeOf)), sites };
  }

  /** Saves whether two posts are one picture, and gives the pictures again. */
  async answer(a, b, answer) {
    if (!['same', 'different'].includes(answer)) throw new Error(`Unknown answer: ${answer}`);
    if (!this.last) throw new Error('Search the artist again first');
    this.store.answers[pairKey(a, b)] = answer;
    this.save();
    return this.pictures();
  }

  // ---- reading the sites ----

  async readSite(site, artist, onCount) {
    if (site === 'e621') {
      const { posts, complete } = await this.services.e621.allPostsByArtist(artist, { onPage: onCount });
      return { site, status: 'ok', posts, complete };
    }
    const found = await this.accountFor(site, artist);
    if (!found.account) return { site, status: found.status === 'several' ? 'choose' : 'no-account', posts: [] };
    const account = typeof found.account === 'string' ? found.account : found.account.name;

    if (site === 'x') {
      const saved = this.services.x.savedPosts(found.account);
      if (!saved) return { site, status: 'unread', account, posts: [] };
      onCount(saved.posts.length);
      return { site, status: 'ok', account, posts: saved.posts, complete: saved.complete };
    }

    const posts = [];
    const seen = new Set();
    for (let page = 1; page <= PAGES[site]; page++) {
      const options = { page, sortBy: 'id', ...(site === 'pawchive' ? { creator: found.account } : {}) };
      const result = await this.services[site].search('artist', site === 'pawchive' ? artist : found.account, options);
      for (const post of result.posts) {
        if (seen.has(post.id)) continue;
        seen.add(post.id);
        posts.push(post);
      }
      onCount(posts.length);
      if (!result.pagination.hasMore) return { site, status: 'ok', account, posts, complete: true };
    }
    return { site, status: 'ok', account, posts, complete: false };
  }
}

module.exports = AllSites;
Object.assign(module.exports, { groupPictures, pictureOf, pairKey });
