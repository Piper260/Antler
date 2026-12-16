// src/main/mcp/posts.js - posts an AI client has seen. Searches answer with a
// short line per post; the whole post stays here, so a download needs only
// its id. Forgotten when Antler closes.
const { NOT_ARTISTS } = require('../services/e621TagCategories');

const MAX_POSTS = 20000;
const DESCRIPTION = 160;

class PostCache {
  constructor() {
    this.posts = new Map();
    // The latest X search: X answers bit by bit, so its posts gather here.
    this.x = { key: null, ids: [], progress: null };
  }

  add(post, site) {
    const id = String(post.id);
    const known = this.posts.get(id);
    // Seen again: keep a larger copy already found for it.
    const entry = { post, site, upgrade: known?.upgrade || null };
    this.posts.delete(id);
    this.posts.set(id, entry);
    if (this.posts.size > MAX_POSTS) this.posts.delete(this.posts.keys().next().value);
    return entry;
  }

  get(id) {
    return this.posts.get(String(id)) || null;
  }
}

/** A post in a few fields. */
function compactPost({ post, site, upgrade }) {
  const { tags = {}, metadata = {}, fileUrls = {} } = post;
  const { width, height } = metadata.dimensions || {};
  const text = String(metadata.description || '').replace(/\s+/g, ' ').trim();
  const list = (names, most) => (names?.length ? names.slice(0, most) : undefined);
  return {
    id: String(post.id),
    site,
    rating: metadata.rating,
    score: metadata.score || 0,
    favorites: metadata.favorites || 0,
    type: metadata.fileType,
    size: width && height ? `${width}x${height}` : undefined,
    bytes: metadata.fileSize || undefined,
    posted: String(metadata.uploadedAt || '').slice(0, 10) || undefined,
    artists: list((tags.artist || []).filter(artist => !NOT_ARTISTS.has(artist)), 4),
    characters: list(tags.character, 6),
    species: list(tags.species, 4),
    tag_count: tags.totals?.total,
    text: text ? text.slice(0, DESCRIPTION) : undefined,
    downloadable: fileUrls.original ? undefined : false,
    only_on_pawchive: post.onlyOnPawchive || undefined,
    larger_copy: upgrade ? `${upgrade.width}x${upgrade.height}` : undefined
  };
}

/** A post with everything known about it. */
function fullPost(entry) {
  const { post } = entry;
  return {
    ...compactPost(entry),
    text: String(post.metadata?.description || '').slice(0, 2000) || undefined,
    tags: Object.fromEntries(Object.entries(post.tags || {}).filter(([key, value]) => key !== 'totals' && value?.length)),
    sources: post.metadata?.sources,
    file: post.fileUrls?.original,
    preview: post.fileUrls?.sample || post.fileUrls?.preview
  };
}

/** The tags the app writes to a caption file for a post (artist-search/downloads.js). */
function trainingTags(post) {
  const { character = [], copyright = [], species = [], general = [] } = post.tags || {};
  return [...new Set([...character, ...copyright, ...species, ...general])].sort().map(tag => tag.replace(/_/g, ' '));
}

/** The dataset name the app gives a search name (renderer utils/stringUtils.js). */
const datasetName = (name) => String(name || '').replace(/_/g, ' ').replace(/[^\w\s-]/g, '').toLowerCase().trim();

module.exports = { PostCache, compactPost, fullPost, trainingTags, datasetName };
