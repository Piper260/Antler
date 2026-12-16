// src/main/mcp/files.js - which files an AI client can reach: the dataset
// libraries, and any folder added to the list in Settings > AI access.
// Links are followed first, so a shortcut inside a dataset can't lead out.
const fs = require('fs');
const path = require('path');
const { IMAGE_EXTENSIONS, requireLocalPath } = require('../utils/pathGuard');
const { listDatasets } = require('../utils/datasetLibraries');
const { listDataset } = require('../services/datasetHealth');

const samePath = (a, b) => path.relative(a, b) === '';
const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

/** Where a path really is, for one that may not exist yet. */
function realPath(target) {
  let existing = target;
  const missing = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(existing), ...missing);
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) return target;
      missing.unshift(path.basename(existing));
      existing = parent;
    }
  }
}

class Files {
  constructor(settingsService) {
    this.settings = settingsService;
  }

  libraries() {
    return this.settings.getLibraries();
  }

  /** Every folder a client may use. */
  roots() {
    const extra = this.settings.getSetting('mcp.folders');
    return [...this.libraries().libraries.map(lib => lib.path), ...(Array.isArray(extra) ? extra : [])];
  }

  /** `target` as an absolute path inside one of the allowed folders; throws otherwise. */
  path(target, label = 'path') {
    const resolved = requireLocalPath(target, label);
    const real = realPath(resolved);
    if (!this.roots().some(root => isInside(resolved, path.resolve(root)) && isInside(real, realPath(path.resolve(root))))) {
      throw new Error(`${resolved} is outside the folders Antler shares: ${this.roots().join('; ')}. The user can add a folder in Antler under Settings > AI access.`);
    }
    return resolved;
  }

  folder(target) {
    const folder = this.path(target, 'folder');
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`No such folder: ${folder}`);
    return folder;
  }

  file(target, extensions = IMAGE_EXTENSIONS, label = 'image') {
    const file = this.path(target, `${label} path`);
    if (!extensions.has(path.extname(file).toLowerCase())) throw new Error(`Not a ${label} this works on: ${path.basename(file)}. It takes ${[...extensions].join(' ')}`);
    if (!fs.existsSync(file)) throw new Error(`No such file: ${file}`);
    return file;
  }

  datasets() {
    return listDatasets(this.libraries().libraries);
  }

  /** A dataset by its folder path, folder name ("artists_pngx") or plain name ("pngx"). */
  dataset(ref) {
    const all = this.datasets();
    const text = String(ref || '').trim();
    const key = (name) => name.toLowerCase().replace(/[_\s]+/g, ' ');
    let found = path.isAbsolute(text) ? all.filter(d => samePath(d.path, text)) : all.filter(d => key(d.folder) === key(text));
    if (!found.length) found = all.filter(d => key(d.name) === key(text));
    if (found.length > 1) throw new Error(`More than one dataset is called "${text}". Use the full path: ${found.map(d => d.path).join(' or ')}`);
    if (found.length) return found[0];
    const close = all.filter(d => key(d.name).includes(key(text)) || key(text).includes(key(d.name))).slice(0, 5);
    throw new Error(`No dataset "${text}".${close.length ? ` Close: ${close.map(d => d.folder).join(', ')}.` : ''} dataset_list shows them all.`);
  }

  /** A file of a dataset, by full path or by its name inside the dataset. */
  inDataset(dataset, file, extensions, label) {
    const full = this.file(path.isAbsolute(file) ? file : path.join(dataset.path, file), extensions, label);
    if (!isInside(full, dataset.path)) throw new Error(`${file} is not in ${dataset.folder}`);
    return full;
  }

  /** The images a tool was asked to work on: named ones, or a whole dataset with `all`. */
  async images({ dataset: ref, images, all }, extensions = IMAGE_EXTENSIONS) {
    const dataset = ref ? this.dataset(ref) : null;
    if (images?.length) return images.map(image => (dataset ? this.inDataset(dataset, image, extensions) : this.file(image, extensions)));
    if (!dataset || !all) throw new Error('Say which images: a list in "images", or a "dataset" with "all": true');
    const found = (await listDataset(dataset.path)).filter(file => extensions.has(path.extname(file).toLowerCase()));
    if (!found.length) throw new Error(`No images this works on in ${dataset.folder}`);
    return found;
  }
}

/** The caption file that belongs to an image. */
const captionPath = (image) => path.join(path.dirname(image), `${path.parse(image).name}.txt`);

/** The tags in an image's caption file; none when there is no file. */
function readTags(image) {
  try {
    return fs.readFileSync(captionPath(image), 'utf8').split(',').map(tag => tag.trim()).filter(Boolean);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

module.exports = { Files, isInside, realPath, captionPath, readTags };
