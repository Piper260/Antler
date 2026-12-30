/**
 * Moving one dataset folder's files into another: work saved under an
 * artist's handle into the dataset named after the artist.
 *
 * planMerge reads both folders and says what would happen; runMerge does it.
 * Nothing is deleted or overwritten:
 *
 *   move    the picture isn't in the target: it moves there with its caption
 *           and any other file of the same name
 *   same    the target has the picture, as large: this copy and its caption
 *           go to bak/<source folder>/ in the target
 *   larger  the target has a smaller copy: this one takes its name and place,
 *           the smaller one goes to bak/, and the target's caption stays
 *
 * Pictures are compared like search results are (pictureMatch.js). A pair
 * that is only close counts as two pictures. When a move fails, those already
 * made are undone.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const match = require('./imageMatch');
const { IMAGE_EXTENSIONS, MEDIA_EXTENSIONS } = require('../utils/pathGuard');

const RETRIES = 5;
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const postOf = (stem) => String(stem).replace(/_\d+$/, '');
const pixels = (image) => (image?.width || 0) * (image?.height || 0);

function problem(message) {
  const error = new Error(message);
  error.userMessage = message;
  return error;
}

/** Every file under `root`: [{ path, rel, dir, stem, ext, size, mtime, inBak }]. */
async function listFiles(root) {
  const files = [];
  const walk = async (dir) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const stat = await fsp.stat(full);
        const rel = path.relative(root, full);
        const ext = path.extname(entry.name);
        files.push({
          path: full, rel, dir: path.dirname(rel) === '.' ? '' : path.dirname(rel), stem: path.basename(entry.name, ext), ext: ext.toLowerCase(),
          size: stat.size, mtime: stat.mtimeMs, inBak: rel.split(path.sep).slice(0, -1).some(part => part.toLowerCase() === 'bak')
        });
      }
    }
  };
  try {
    await walk(root);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return files;
}

/**
 * @param {string} source  the folder to empty
 * @param {string} target  the folder to fill; may not exist yet
 * @param {object} matcher PictureMatch: fingerprintFiles, decisionsFor, store.decisions
 * @returns {Promise<{source, target, steps: [{from, to, size, mtime}], files: number,
 *   moved: number, same: [{file, other}], larger: [{file, other}], renamed: number}>}
 */
async function planMerge(source, target, matcher) {
  const inside = (a, b) => !path.relative(a, b).startsWith('..') && !path.isAbsolute(path.relative(a, b));
  if (inside(source, target) || inside(target, source)) throw problem('One of these folders is inside the other');
  const [files, there] = await Promise.all([listFiles(source), listFiles(target)]);
  const plan = { source, target, steps: [], files: files.length, moved: 0, same: [], larger: [], renamed: 0 };

  const taken = new Set(there.map(file => file.rel.toLowerCase()));
  const label = path.basename(source);
  const add = (file, rel) => {
    taken.add(rel.toLowerCase());
    plan.steps.push({ from: file.path, to: path.join(target, rel), size: file.size, mtime: file.mtime });
  };
  /** `rel`, or with a number added while something has that name. */
  const free = (rel) => {
    const ext = path.extname(rel);
    let name = rel;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${rel.slice(0, rel.length - ext.length)}-${n}${ext}`;
    return name;
  };
  const setAside = (file) => add(file, free(path.join('bak', label, file.rel)));

  // A picture and the files named after it (.txt, .caption...) go together.
  const isMedia = (file) => !file.inBak && MEDIA_EXTENSIONS.has(file.ext);
  const isStill = (file) => !file.inBak && IMAGE_EXTENSIONS.has(file.ext);
  const groups = new Map();
  for (const file of files.filter(f => !f.inBak)) {
    const key = path.join(file.dir, file.stem).toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }

  const targetStills = there.filter(isStill);
  const prints = new Map();
  if (targetStills.length) {
    const wanted = [...files.filter(isStill), ...targetStills].map(file => file.path);
    for (const print of await matcher.fingerprintFiles(wanted)) prints.set(print.file, print);
  }
  const cutoff = match.sureCutoff(matcher.decisionsFor());

  /** The target's copy of a picture: { file, larger }, or null. */
  const copyOf = (file) => {
    const mine = prints.get(file.path);
    let best = null;
    for (const other of targetStills) {
      const print = prints.get(other.path);
      if (!mine || !print) continue;
      const samePost = other.stem.toLowerCase() === file.stem.toLowerCase();
      // Another image of the same post is never a copy of this one.
      if (!samePost && postOf(other.stem) === postOf(file.stem)) continue;
      const answer = matcher.store?.decisions?.[`${file.stem}|${other.rel}`]?.answer || null;
      const distance = match.hamming(mine.hash, print.hash);
      let status = match.classify({ distance, original: print, candidate: mine, answer }, cutoff);
      if (samePost && distance <= match.LOOSE && answer !== 'different') status = pixels(mine) >= pixels(print) * match.BIGGER ? 'upgrade' : 'same';
      if (status !== 'same' && status !== 'upgrade') continue;
      if (!best || (samePost && !best.samePost) || (samePost === best.samePost && distance < best.distance)) best = { file: other, distance, samePost, larger: status === 'upgrade', print, mine };
    }
    return best;
  };

  // Largest first, so that of two copies the better one replaces the target's.
  const size = (group) => Math.max(0, ...group.map(file => pixels(prints.get(file.path))));
  const replaced = new Set();
  for (const group of [...groups.values()].sort((a, b) => size(b) - size(a))) {
    const images = group.filter(isStill);
    const copies = images.map(copyOf);
    // One picture in two formats goes by its first; one with no copy in the
    // target keeps the whole group.
    const copy = images.length && copies.every(Boolean) ? copies.reduce((a, b) => (pixels(b.mine) > pixels(a.mine) ? b : a)) : null;

    if (copy) {
      const image = images[copies.indexOf(copy)];
      const pair = { file: image.rel, other: copy.file.rel, filePath: image.path, otherPath: copy.file.path, size: `${copy.mine.width}×${copy.mine.height}`, otherSize: `${copy.print.width}×${copy.print.height}` };
      if (copy.larger && !replaced.has(copy.file.rel)) {
        replaced.add(copy.file.rel);
        add(copy.file, free(path.join(copy.file.dir, 'bak', path.basename(copy.file.rel))));
        taken.delete(copy.file.rel.toLowerCase());
        add(image, free(path.join(copy.file.dir, `${copy.file.stem}${image.ext}`)));
        for (const file of group) if (file !== image) setAside(file);
        plan.larger.push(pair);
      } else {
        group.forEach(setAside);
        plan.same.push(pair);
      }
      continue;
    }

    // The very same file under the same name (videos, notes) is a copy too.
    const twins = await Promise.all(group.map(file => sameFile(file, there)));
    if (twins.every(Boolean)) {
      group.forEach(setAside);
      if (group.some(isMedia)) plan.same.push({ file: group.find(isMedia).rel, other: group.find(isMedia).rel });
      continue;
    }
    // One new name for the whole group, so captions stay with their picture.
    const { dir, stem } = group[0];
    let name = stem;
    for (let n = 2; group.some(file => taken.has(path.join(dir, `${name}${path.extname(file.path)}`).toLowerCase())); n++) name = `${stem}-${n}`;
    if (name !== stem) plan.renamed++;
    for (const file of group) add(file, path.join(dir, `${name}${path.extname(file.path)}`));
    if (group.some(isMedia)) plan.moved++;
  }

  // Earlier backups stay backups.
  for (const file of files.filter(f => f.inBak)) {
    if (taken.has(file.rel.toLowerCase())) setAside(file);
    else add(file, file.rel);
  }
  return plan;
}

async function sameFile(file, there) {
  const other = there.find(f => f.rel.toLowerCase() === file.rel.toLowerCase() && f.size === file.size);
  if (!other) return false;
  const [a, b] = await Promise.all([fsp.readFile(file.path), fsp.readFile(other.path)]);
  return a.equals(b);
}

/** Moves one file, to another drive if need be. Never over an existing file. */
async function moveFile(from, to) {
  if (fs.existsSync(to)) throw problem(`${path.basename(to)} is already there`);
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (error) {
      if (error.code === 'EXDEV') break;
      if (!BUSY.has(error.code) || attempt >= RETRIES) throw error;
      await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
  const stat = await fsp.stat(from);
  try {
    await fsp.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    if ((await fsp.stat(to)).size !== stat.size) throw new Error(`${path.basename(from)} was not copied whole`);
    await fsp.utimes(to, stat.atime, stat.mtime);
    await fsp.unlink(from);
  } catch (error) {
    // The original is still there; only the copy goes.
    if (error.code !== 'EEXIST' && fs.existsSync(from)) await fsp.unlink(to).catch(() => {});
    throw error;
  }
}

/** Removes the empty folders under `dir`, and itself; true when it is gone. */
async function removeEmpty(dir) {
  try {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) if (entry.isDirectory()) await removeEmpty(path.join(dir, entry.name));
    await fsp.rmdir(dir);
    return true;
  } catch {
    return false; // something is in it
  }
}

/**
 * Carries out a plan. Refuses when the files changed since it was made.
 * @returns {Promise<{removed: boolean}>} removed: the source folder is gone
 */
async function runMerge(plan, { move = moveFile } = {}) {
  const changed = () => problem('Files in these folders changed in the meantime. Look at the merge again.');
  if ((await listFiles(plan.source)).length !== plan.files) throw changed();
  for (const step of plan.steps) {
    const stat = await fsp.stat(step.from).catch(() => null);
    if (!stat || stat.size !== step.size || stat.mtimeMs !== step.mtime) throw changed();
  }

  const done = [];
  try {
    for (const step of plan.steps) {
      await fsp.mkdir(path.dirname(step.to), { recursive: true });
      await move(step.from, step.to);
      done.push(step);
    }
  } catch (error) {
    let stuck = 0;
    for (const step of done.reverse()) {
      try {
        await fsp.mkdir(path.dirname(step.from), { recursive: true });
        await moveFile(step.to, step.from);
      } catch (undoError) {
        stuck++;
        console.error(`❌ Could not move ${step.to} back:`, undoError.message);
      }
    }
    throw problem(`Could not move the files: ${error.userMessage || error.message}. ${stuck ? `${stuck} files are still in ${plan.target}.` : 'Everything was put back.'}`);
  }
  return { removed: await removeEmpty(plan.source) };
}

module.exports = { planMerge, runMerge, listFiles };
