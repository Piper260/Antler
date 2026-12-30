/**
 * The same picture across sites: whether a search result is already in a
 * dataset under another post's name (an X or Bluesky copy of a picture saved
 * from e621, say), and whether the result is the larger copy.
 *
 * Every image in the dataset folder gets a fingerprint (imageMatch.dhash),
 * kept in picture-match.json by path, size and change time, so only new or
 * changed files are read again. Each result's thumbnail is fingerprinted the
 * same way and compared with all of them. A tiny version of both
 * (imageMatch.look) then decides whether they are one picture; the closest
 * file gives the result its status (imageMatch.classify):
 *
 *   have     the same picture, and this copy is no larger than the file
 *   bigger   the same picture, and this copy has more pixels
 *   ask      probably the same and larger, but it needs a look
 *   variant  answered as an edited version of the file
 *
 * Answers to "ask" are kept per result and file.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const sharp = require('sharp');
const match = require('./imageMatch');
const { siteOf, postOf } = require('./postIds');

const STILL = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff']);
const CONCURRENCY = 6;
const MAX_REMOTE = 20000; // remembered thumbnail fingerprints
const SAVE_DELAY = 2000;
const LOOK_LENGTH = 1024; // of imageMatch.look; anything else is from an older version
const REPOST = 0.9995; // at least this alike: one picture posted twice on a site

const STATUS = { same: 'have', upgrade: 'bigger', ask: 'ask', variant: 'variant' };

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

class PictureMatch {
  /**
   * @param {object} options
   * @param {string} [options.storePath]   where fingerprints and answers are kept
   * @param {Function} [options.fingerprintUrl]  for tests
   * @param {Function} [options.imageSize]       for tests
   */
  constructor({ storePath = null, fingerprintUrl = match.pictureUrl, imageSize = match.imageSize } = {}) {
    this.storePath = storePath;
    this.fingerprintUrl = fingerprintUrl;
    this.imageSize = imageSize;
    this.store = { files: {}, remote: {}, decisions: {} };
    this.saveTimer = null;
    try {
      if (storePath && fs.existsSync(storePath)) {
        const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        this.store = { files: saved.files || {}, remote: saved.remote || {}, decisions: saved.decisions || {} };
      }
    } catch (error) {
      console.warn('⚠️ Could not read picture fingerprints:', error.message);
    }
  }

  save() {
    if (!this.storePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const remote = Object.keys(this.store.remote);
      for (const key of remote.slice(0, Math.max(0, remote.length - MAX_REMOTE))) delete this.store.remote[key];
      fsp.writeFile(this.storePath, JSON.stringify(this.store)).catch(error => console.warn('⚠️ Could not save picture fingerprints:', error.message));
    }, SAVE_DELAY);
  }

  /** { hash, width, height, fileSize, format } of a file on disk, read once per version. */
  async fingerprintFile(filePath) {
    const stat = await fsp.stat(filePath);
    const known = this.store.files[filePath];
    if (known && known.size === stat.size && known.mtime === stat.mtimeMs && known.look?.length === LOOK_LENGTH) return known;
    const [hash, look, meta] = await Promise.all([match.dhash(filePath), match.look(filePath), sharp(filePath, { failOn: 'none' }).metadata()]);
    const entry = { size: stat.size, mtime: stat.mtimeMs, hash, look, width: meta.width || 0, height: meta.height || 0, format: meta.format || '' };
    this.store.files[filePath] = entry;
    this.save();
    return entry;
  }

  /** Fingerprints of the given files; files that can't be read are left out. */
  async fingerprintFiles(files, onProgress) {
    let done = 0;
    const entries = await mapLimit(files, CONCURRENCY, async (file) => {
      try {
        return { file, ...(await this.fingerprintFile(file)) };
      } catch (error) {
        console.warn(`⚠️ Could not fingerprint ${file}:`, error.message);
        return null;
      } finally {
        done++;
        onProgress?.(done, files.length);
      }
    });
    return entries.filter(Boolean);
  }

  /** A result's thumbnail as { hash, look, shape }, remembered by URL (thumbnails don't change). */
  async fingerprintPost(post) {
    const url = post.preview;
    if (!url) return null;
    if (this.store.remote[url]?.look?.length === LOOK_LENGTH) return this.store.remote[url];
    const print = await this.fingerprintUrl(url);
    this.store.remote[url] = print;
    this.save();
    return print;
  }

  decisionsFor() {
    return Object.values(this.store.decisions);
  }

  recordDecision(postId, file, answer, distance) {
    const key = `${postId}|${file}`;
    if (answer === 'clear') delete this.store.decisions[key];
    else this.store.decisions[key] = { answer, distance: Number(distance) || 0, at: Date.now() };
    this.save();
  }

  /**
   * Compares results with the files of a dataset.
   * @param posts  [{ id, preview, original, width, height, fileType, fileSize }]
   * @param files  absolute paths of the dataset's images
   * @param root   the dataset folder, to give file names relative to it
   * @returns [{ postId, status, distance, file, local, remote }] for matches only
   */
  async matchPosts(posts, files, root, { onProgress } = {}) {
    const locals = await this.fingerprintFiles(files, (done, total) => onProgress?.({ stage: 'files', done, total }));
    if (!locals.length) return [];
    const stills = posts.filter(post => STILL.has(String(post.fileType || '').toLowerCase()) && post.preview);
    for (const local of locals) local.seen = match.readLook(local.look);
    let done = 0;

    const results = await mapLimit(stills, CONCURRENCY, async (post) => {
      try {
        const print = await this.fingerprintPost(post);
        if (!print) return null;
        const seen = match.readLook(print.look);
        const site = siteOf(post.id);
        let best = null;
        for (const local of locals) {
          const rel = path.relative(root, local.file);
          // A file named after this very post is the post itself; one from
          // the same post is another of its images.
          const base = path.basename(local.file, path.extname(local.file));
          if (base === String(post.id)) return null;
          if (postOf(base) === postOf(post.id)) continue;
          if (this.store.decisions[`${post.id}|${rel}`]?.answer === 'different') continue;
          const { alike, verdict } = match.compareLooks(seen, local.seen);
          // Two posts on one site are two pictures (e621), or the same one
          // posted again only when they are identical.
          if (site && siteOf(base) === site && (site === 'e621' || alike < REPOST)) continue;
          const rank = alike + (verdict === 'same' ? 1 : 0);
          if (verdict && (!best || rank > best.rank)) best = { local, rel, alike, verdict, rank, distance: match.hamming(print.hash, local.hash) };
        }
        if (!best) return null;

        let remote = { width: post.width || 0, height: post.height || 0, fileSize: post.fileSize || 0 };
        if (!remote.width && post.original) {
          try {
            remote = { ...remote, ...(await this.imageSize(post.original)) };
          } catch (_) { /* size unknown: treated as not larger */ }
        }
        const local = { width: best.local.width, height: best.local.height, fileSize: best.local.size, format: best.local.format };
        const answer = this.store.decisions[`${post.id}|${best.rel}`]?.answer || null;
        // Sure pairs count as no bits apart; the rest are for the user to settle.
        const distance = best.verdict === 'same' ? 0 : match.LOOSE;
        const status = STATUS[match.classify({ distance, original: local, candidate: remote, answer }, 0)];
        if (!status) return null;
        return { postId: post.id, status, distance: best.distance, alike: Math.round(best.alike * 100), answer, file: best.rel, path: best.local.file, local, remote };
      } catch (error) {
        console.warn(`⚠️ Could not compare post ${post.id}:`, error.message);
        return null;
      } finally {
        done++;
        onProgress?.({ stage: 'posts', done, total: stills.length });
      }
    });
    return results.filter(Boolean);
  }
}

module.exports = PictureMatch;
