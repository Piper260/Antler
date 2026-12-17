/**
 * Bluesky posts (app.bsky.feed.defs#postView) as posts in
 * E621Service.formatPostData's shape, like InkbunnyService and xTimeline.
 * No network and no Electron here, so it can be tested on its own.
 *
 * Each picture or video of a post is its own post: bs<post key>, or
 * bs<post key>_<n> when the post has more than one.
 *
 * Files: the picture Bluesky's own site shows (cdn.bsky.app feed_fullsize)
 * is a recompressed copy. The original, as the artist uploaded it, is a blob
 * on the artist's own server (PDS), read with com.atproto.sync.getBlob; so
 * `pds` is needed to give the original, and the CDN copy is used without it.
 */
const toTag = (text) => String(text).trim().toLowerCase().replace(/\s+/g, '_');

// Labels that rate a post, from the author (self-labels) or Bluesky's
// moderation. A post with none isn't known to be safe: it is 'Unknown'.
const RATING_OF_LABEL = { porn: 'Explicit', sexual: 'Questionable', nudity: 'Questionable', 'sexual-figurative': 'Questionable' };
const RATING_ORDER = ['Unknown', 'Questionable', 'Explicit'];
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

const postKey = (uri) => String(uri || '').split('/').pop();
const postLink = (handle, uri) => `https://bsky.app/profile/${handle}/post/${postKey(uri)}`;

/** The blob's address on the author's server. */
const blobUrl = (pds, did, cid) => `${String(pds).replace(/\/+$/, '')}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`;

/** The rating its labels give a post. Negated labels (neg) take one back. */
function ratingOf(labels = []) {
  const active = new Set();
  for (const label of labels) {
    if (label.neg) active.delete(label.val);
    else active.add(label.val);
  }
  let rating = 'Unknown';
  for (const val of active) {
    const found = RATING_OF_LABEL[val];
    if (found && RATING_ORDER.indexOf(found) > RATING_ORDER.indexOf(rating)) rating = found;
  }
  return rating;
}

/** Hashtags of a post: rich-text #tag facets and the record's own tags. */
function hashtagsOf(record = {}) {
  const fromFacets = (record.facets || []).flatMap(facet => (facet.features || []))
    .filter(feature => feature.$type === 'app.bsky.richtext.facet#tag' && feature.tag)
    .map(feature => feature.tag);
  return [...new Set([...fromFacets, ...(record.tags || [])].map(toTag).filter(Boolean))];
}

/**
 * The pictures and video of a post, each with what the view shows (thumb,
 * fullsize) and what the record holds (the blob's cid and type). A quote
 * post's own media count; the quoted post's don't.
 */
function mediaOf(view) {
  const shown = view.embed?.$type === 'app.bsky.embed.recordWithMedia#view' ? view.embed.media : view.embed;
  const stored = view.record?.embed?.$type === 'app.bsky.embed.recordWithMedia' ? view.record.embed.media : view.record?.embed;
  if (!shown) return [];
  if (shown.$type === 'app.bsky.embed.images#view') {
    return (shown.images || []).map((image, i) => {
      const blob = stored?.images?.[i]?.image;
      return {
        kind: 'image',
        cid: blob?.ref?.$link || blob?.cid || null,
        mimeType: blob?.mimeType || 'image/jpeg',
        size: blob?.size || 0,
        thumb: image.thumb,
        fullsize: image.fullsize,
        width: image.aspectRatio?.width || 0,
        height: image.aspectRatio?.height || 0,
        alt: image.alt || ''
      };
    });
  }
  if (shown.$type === 'app.bsky.embed.video#view') {
    const blob = stored?.video;
    return [{
      kind: 'video',
      cid: blob?.ref?.$link || shown.cid || null,
      mimeType: blob?.mimeType || 'video/mp4',
      size: blob?.size || 0,
      thumb: shown.thumbnail || null,
      fullsize: shown.thumbnail || null,
      width: shown.aspectRatio?.width || 0,
      height: shown.aspectRatio?.height || 0,
      alt: shown.alt || ''
    }];
  }
  return [];
}

/**
 * One post view as posts, one per picture or video. `pds` is the author's
 * server, for the original files; without it pictures come from the CDN
 * (recompressed) and videos can't be downloaded.
 */
function postsFromView(view, pds = null) {
  const media = mediaOf(view);
  if (!media.length) return [];
  const author = view.author || {};
  const record = view.record || {};
  const key = postKey(view.uri);
  const hashtags = hashtagsOf(record);
  const likes = Number(view.likeCount) || 0;
  const tags = { general: hashtags, species: [], character: [], artist: author.handle ? [author.handle] : [], copyright: [], meta: [], lore: [] };
  tags.totals = { ...Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, v.length])), total: hashtags.length + tags.artist.length };
  const rating = ratingOf(view.labels);
  const link = postLink(author.handle || author.did, view.uri);
  const date = record.createdAt || view.indexedAt || '';

  return media.map((item, index) => {
    const id = media.length > 1 ? `bs${key}_${index + 1}` : `bs${key}`;
    const original = pds && item.cid && author.did ? blobUrl(pds, author.did, item.cid) : null;
    // Without the original: the CDN copy as JPEG for pictures; nothing for videos.
    const fallback = item.kind === 'image' && item.fullsize ? `${item.fullsize}@jpeg` : null;
    const fileType = original ? (EXTENSIONS[item.mimeType] || (item.kind === 'video' ? 'mp4' : 'jpg')) : 'jpg';
    const file = original || fallback;
    return {
      id,
      source: 'bluesky',
      tags,
      metadata: {
        id,
        // Bluesky has no votes; likes stand in for score.
        score: likes,
        upvotes: 0,
        downvotes: 0,
        favorites: likes,
        rating,
        fileType,
        fileSize: original ? item.size : 0,
        dimensions: { width: item.width, height: item.height },
        uploadedAt: date,
        updatedAt: date,
        sources: [link],
        description: String(record.text || '').trim(),
        commentCount: Number(view.replyCount) || 0,
        pageCount: media.length
      },
      fileUrls: { original: file, sample: item.fullsize || item.thumb, preview: item.thumb || item.fullsize, alternatives: {} },
      downloadInfo: {
        isDownloadable: Boolean(file),
        bestUrl: file ? { url: file, type: original ? 'original' : 'sample', size: original ? item.size : 0 } : null,
        filename: `${id}.${fileType}`
      }
    };
  });
}

/** The server holding an account's files, from its DID document. */
function pdsFromDidDocument(doc) {
  const service = (doc?.service || []).find(s => s.id === '#atproto_pds' || s.id === `${doc.id}#atproto_pds`);
  const endpoint = service?.serviceEndpoint;
  return typeof endpoint === 'string' && /^https:\/\//.test(endpoint) ? endpoint : null;
}

/**
 * What a typed name is: a DID, a handle ("name.bsky.social", "@artist.com"),
 * a bsky.app profile link, or a plain name (no dot) to look up.
 * Returns { did } | { handle } | { name }.
 */
function parseActor(input) {
  const text = String(input || '').trim();
  const fromUrl = text.match(/bsky\.app\/profile\/([^/?#\s]+)/i);
  const value = decodeURIComponent(fromUrl ? fromUrl[1] : text).replace(/^@/, '').trim();
  if (/^did:(plc|web):[a-z0-9._:%-]+$/i.test(value)) return { did: value };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value)) return { handle: value.toLowerCase() };
  return { name: value };
}

/**
 * Bluesky accounts from a list of profile links (e.g. an e621 artist's
 * URLs), deduplicated, in the order given. Each item is a url string or
 * { url, active }. Returns [{ handle, active }] where handle may be a DID.
 */
function accountsFromUrls(urls) {
  const found = new Map();
  for (const item of urls || []) {
    const url = typeof item === 'string' ? item : item?.url;
    const match = String(url || '').match(/^https?:\/\/(?:www\.|staging\.)?bsky\.app\/profile\/([^/?#\s]+)/i);
    if (!match) continue;
    const parsed = parseActor(match[1]);
    const handle = parsed.did || parsed.handle;
    if (!handle) continue;
    const active = typeof item === 'object' ? item.active !== false : true;
    const known = found.get(handle.toLowerCase());
    if (!known) found.set(handle.toLowerCase(), { handle, active });
    else if (active) known.active = true;
  }
  return [...found.values()];
}

/** Whether a post mentions every word or hashtag asked for. */
function matchesWords(post, words) {
  const hashtags = new Set(post.tags.general.map(tag => tag.replace(/[_\s]/g, '')));
  const text = post.metadata.description.toLowerCase();
  return words.every((raw) => {
    const word = String(raw).toLowerCase().replace(/^#/, '');
    return hashtags.has(word.replace(/[_\s]/g, '')) || text.includes(word.replace(/_/g, ' '));
  });
}

module.exports = { postsFromView, mediaOf, ratingOf, hashtagsOf, pdsFromDidDocument, parseActor, accountsFromUrls, matchesWords, blobUrl, postKey };
