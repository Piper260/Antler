/**
 * e621 tag categories by tag name.
 *
 * Posts in e621's new format (see e621Format.js) list their tags without
 * categories, so each tag's category has to come from somewhere else:
 *
 *  1. e621's tag export (tags.csv.gz, every tag, about 35 MB), downloaded in
 *     the background the first time many tags are unknown, and again once it
 *     is a month old. Kept as one sorted text file, searched in place.
 *  2. tags.json, 100 names a request, for tags the export doesn't have (made
 *     since it was fetched, or all of them until the export has arrived).
 *     Answers are remembered: a month for a tag e621 knows, a day for one it
 *     doesn't, so a tag that is created or renamed later is picked up.
 *
 * A tag nobody can place counts as general (0).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { Readable } = require('stream');

const EXPORT_URL = 'https://static1.e621.net/data/db_export/tags.csv.gz';
const INDEX_FILE = 'e621-tag-export.txt';
const LOOKUP_FILE = 'e621-tag-categories.json';
const DAY = 24 * 60 * 60 * 1000;
const EXPORT_MAX_AGE = 30 * DAY;
const KNOWN_MAX_AGE = 30 * DAY;
const UNKNOWN_MAX_AGE = DAY;
const MAX_LOOKUPS = 200000;
// Fetch the export once this many tags of one response are unknown.
const EXPORT_AFTER_UNKNOWN = 100;

/** The fields of one CSV line (quoted fields, "" for a quote). */
function parseCsvLine(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { fields.push(field); field = ''; }
    else field += ch;
  }
  fields.push(field);
  return fields;
}

/**
 * The export as searchable text: "name\tcategory" lines sorted by name.
 * @param {AsyncIterable<string>} lines - the CSV's lines, header first
 */
async function buildIndex(lines) {
  const entries = [];
  let columns = null;
  for await (const line of lines) {
    if (!line) continue;
    const fields = parseCsvLine(line);
    if (!columns) {
      columns = { name: fields.indexOf('name'), category: fields.indexOf('category'), count: fields.indexOf('post_count') };
      if (columns.name < 0 || columns.category < 0) throw new Error('Unexpected tag export columns');
      continue;
    }
    const name = fields[columns.name];
    // Tags on no post can't turn up in a search.
    if (!name || name.includes('\t') || (columns.count >= 0 && !(Number(fields[columns.count]) > 0))) continue;
    entries.push(`${name}\t${Number(fields[columns.category]) || 0}`);
  }
  // A tab sorts before any character of a name, so this is name order.
  entries.sort();
  return entries.join('\n');
}

/** A tag's category in index text, or undefined. */
function findInIndex(index, name) {
  let low = 0;
  let high = index.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const start = index.lastIndexOf('\n', middle - 1) + 1;
    let end = index.indexOf('\n', start);
    if (end < 0) end = index.length;
    const tab = index.indexOf('\t', start);
    const found = index.slice(start, tab);
    if (found === name) return Number(index.slice(tab + 1, end));
    if (found < name) low = end + 1;
    else high = start;
  }
  return undefined;
}

class E621TagCategories {
  /**
   * @param {object} options
   * @param {string} options.dir - where the export and remembered lookups are kept
   * @param {(names: string[]) => Promise<object[]>} options.lookup - tags.json for up to 100 names
   * @param {() => Promise<AsyncIterable<string>>} [options.exportLines] - the export's CSV lines
   * @param {() => number} [options.now]
   */
  constructor({ dir, lookup, exportLines, now = Date.now, userAgent = 'Antler' }) {
    this.dir = dir;
    this.lookup = lookup;
    this.now = now;
    this.userAgent = userAgent;
    this.exportLines = exportLines || (() => this.downloadExport());
    this.index = null; // the export's text, once loaded
    this.indexTime = 0;
    this.lookups = null; // name -> [category, when, known]
    this.exporting = null;
    this.exportFailedAt = 0;
  }

  /**
   * Categories for these tag names.
   * @returns {Promise<Map<string, number>>} every name, 0 when nobody knows it
   */
  async categoriesFor(names) {
    this.load();
    const now = this.now();
    const result = new Map();
    const ask = [];
    for (const name of new Set(names)) {
      const exported = this.index ? findInIndex(this.index, name) : undefined;
      if (exported !== undefined) { result.set(name, exported); continue; }
      const entry = this.lookups.get(name);
      if (entry && now - entry[1] < (entry[2] ? KNOWN_MAX_AGE : UNKNOWN_MAX_AGE)) result.set(name, entry[0]);
      else ask.push(name);
    }

    if (ask.length >= EXPORT_AFTER_UNKNOWN || (this.index && now - this.indexTime > EXPORT_MAX_AGE)) this.refreshExport();

    for (let i = 0; i < ask.length; i += 100) {
      const chunk = ask.slice(i, i + 100);
      try {
        const found = await this.lookup(chunk);
        const list = Array.isArray(found) ? found : found?.tags || [];
        for (const tag of list) if (tag?.name != null) this.lookups.set(tag.name, [Number(tag.category) || 0, now, 1]);
        for (const name of chunk) if (this.lookups.get(name)?.[1] !== now) this.lookups.set(name, [0, now, 0]);
      } catch (error) {
        console.warn('⚠️ Could not look tag categories up; those tags count as general for now:', error.message);
        break;
      }
    }
    // What was just learned; an answer that has expired still beats a guess.
    for (const name of ask) result.set(name, this.lookups.get(name)?.[0] ?? 0);
    if (ask.length) this.save();
    return result;
  }

  load() {
    if (this.lookups) return;
    this.lookups = new Map();
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(this.dir, LOOKUP_FILE), 'utf8'));
      for (const [name, value] of Object.entries(saved)) {
        if (Array.isArray(value)) this.lookups.set(name, value);
        // Before 1.12 only the number was kept, and "e621 doesn't know it"
        // was a 0 like any general tag: ask about those again.
        else if (Number(value) > 0) this.lookups.set(name, [Number(value), this.now(), 1]);
      }
    } catch { /* none yet */ }
    try {
      const file = path.join(this.dir, INDEX_FILE);
      this.indexTime = fs.statSync(file).mtimeMs;
      this.index = fs.readFileSync(file, 'utf8');
    } catch { /* not downloaded yet */ }
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        let entries = [...this.lookups.entries()];
        if (entries.length > MAX_LOOKUPS) entries = entries.slice(entries.length - MAX_LOOKUPS);
        fs.writeFileSync(path.join(this.dir, LOOKUP_FILE), JSON.stringify(Object.fromEntries(entries)));
      } catch (error) {
        console.warn('⚠️ Could not save tag categories:', error.message);
      }
    }, 1000);
    this.saveTimer.unref?.();
  }

  /** Fetches the export in the background; searches carry on meanwhile. */
  refreshExport() {
    if (this.exporting || this.now() - this.exportFailedAt < DAY) return this.exporting;
    console.log('📥 Fetching e621\'s tag list, to tell artist, character and species tags apart...');
    this.exporting = (async () => {
      try {
        const index = await buildIndex(await this.exportLines());
        if (!index) throw new Error('The tag export was empty');
        const file = path.join(this.dir, INDEX_FILE);
        fs.writeFileSync(`${file}.tmp`, index);
        fs.renameSync(`${file}.tmp`, file);
        this.index = index;
        this.indexTime = this.now();
        console.log(`✅ e621 tag list saved (${Math.round(index.length / 1024 / 1024)} MB)`);
      } catch (error) {
        this.exportFailedAt = this.now();
        console.warn('⚠️ Could not fetch e621\'s tag list; looking tags up one request at a time instead:', error.message);
      } finally {
        this.exporting = null;
      }
    })();
    return this.exporting;
  }

  async downloadExport() {
    const response = await fetch(EXPORT_URL, {
      headers: { 'User-Agent': this.userAgent, Referer: 'https://e621.net/' },
      signal: AbortSignal.timeout(10 * 60 * 1000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return readline.createInterface({ input: Readable.fromWeb(response.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  }
}

// Tags e621 files under artists that name no artist.
const NOT_ARTISTS = new Set(['unknown_artist', 'anonymous_artist', 'conditional_dnp', 'avoid_posting', 'sound_warning', 'epilepsy_warning']);

module.exports = { E621TagCategories, parseCsvLine, buildIndex, findInIndex, EXPORT_URL, NOT_ARTISTS };
