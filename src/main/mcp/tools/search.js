// Finding posts on the art sites and downloading them into datasets.
const path = require('path');
const { str, int, bool, list, oneOf, object } = require('../schema');
const { compactPost, fullPost, trainingTags, datasetName } = require('../posts');

const SITES = require('../../../renderer/js/utils/sites').ids;
const TYPES = ['artist', 'character'];
const isE621 = (site) => site === 'e621' || site === 'e926';
const channelFor = (site, action) => `${isE621(site) ? 'e621' : site}:${action}`;
const e621Tag = (name) => name.trim().toLowerCase().replace(/\s+/g, '_');
const MAX_LISTED = 200;

/** Posts as short lines, marked with what the dataset already has. */
async function listPosts(context, entries, { name, type } = {}) {
  const have = new Set();
  const folder = datasetName(name);
  if (folder && entries.length) {
    const postIds = entries.map(({ post }) => ({ id: post.id, ext: post.metadata?.fileType || 'jpg' }));
    const result = await context.call('utils:check-posts-exist', { postIds, folderName: folder, downloadType: type }).catch(() => null);
    for (const id of result?.existingIds || []) have.add(String(id));
  }
  return entries.map(entry => ({ ...compactPost(entry), downloaded: have.has(String(entry.post.id)) || undefined }));
}

/** One page of a site's artist or character search, kept in the cache. */
async function searchPage(context, { site, by, name, options }) {
  // X answers bit by bit; what comes later is sent along and gathers in the cache.
  const gathered = { key: null, ids: [], progress: null };
  const gather = (post) => {
    context.posts.add(post, 'x');
    if (!gathered.ids.includes(post.id)) gathered.ids.push(post.id);
  };
  const onSend = (channel, { posts = [], ...progress }) => {
    if (channel !== 'x:index-progress') return;
    posts.forEach(gather);
    gathered.progress = progress;
  };
  const query = isE621(site) ? e621Tag(name) : name.trim();
  const result = await context.run(channelFor(site, `search-by-${by}`), [query, { ...options, ...(isE621(site) ? { site } : {}) }], { onSend });
  const entries = (result.posts || []).map(post => context.posts.add(post, site));
  if (site === 'x' && result.key) {
    result.posts.forEach(gather);
    gathered.key = result.key;
    gathered.progress = gathered.progress || result.progress;
    context.posts.x = gathered;
  }
  return { result, entries };
}

/** A cached post, or an e621 one fetched by its id. */
async function findPost(context, id) {
  const known = context.posts.get(id);
  if (known) return known;
  if (!/^\d+$/.test(id)) throw new Error(`Post ${id} is not known yet. Search for it first; posts are forgotten when Antler closes.`);
  const { post } = await context.call('e621:fetch-post', Number(id));
  return context.posts.add(post, 'e621');
}

/** Saves a post the way the app does: the file, and a caption of its tags. */
async function downloadPost(context, { post, upgrade }, { folder, type, category, tagsOnly }) {
  const place = { artistName: folder, downloadType: type, subFolder: category };
  if (!tagsOnly) {
    const url = upgrade?.url || post.fileUrls?.original || post.fileUrls?.sample;
    if (!url) throw new Error('The site gives no file for this post (often: hidden without an account)');
    const original = post.metadata?.fileType || 'jpg';
    // A larger copy in another format moves the one on disk to bak/.
    await context.call('utils:download-image', { ...place, url, fileName: `${post.id}.${upgrade?.format || original}`, replaces: upgrade ? [original] : [] });
  }
  const { filePath } = await context.call('utils:save-to-downloads', { ...place, fileName: `${post.id}.txt`, content: trainingTags(post).join(', ') });
  return path.dirname(filePath);
}

/** Remembers the larger Pawchive copy of a post, for its next download. */
function keepUpgrade(context, { postId, candidate: { url, format, width, height, postUrl } }) {
  const entry = context.posts.get(postId);
  if (entry) entry.upgrade = { url, format, width, height, from: postUrl };
}

module.exports = [
  {
    name: 'find_names',
    title: 'Look up a name or tag',
    description: 'Suggests the exact names a site uses, from the start of one. Sites need exact names, so use this before a search whenever you are unsure of the spelling. Characters and tags exist on e621 only.',
    effect: 'read',
    input: object({
      query: str('At least 2 letters'),
      site: oneOf(['e621', 'inkbunny', 'pawchive', 'bluesky'], 'Where to look. On Bluesky it completes handles', { default: 'e621' }),
      kind: oneOf(['artist', 'character', 'tag'], 'What kind of name', { default: 'artist' }),
      limit: int('Most to return', { minimum: 1, maximum: 50, default: 10 })
    }, ['query']),
    async run({ query, site, kind, limit }, { call }) {
      if (site !== 'e621' && kind !== 'artist') throw new Error(`${site} only has artist names`);
      if (kind === 'tag') return { suggestions: (await call('e621:search-tags', e621Tag(query), limit)).tags };
      if (kind === 'character') return { suggestions: (await call('e621:tag-suggestions', e621Tag(query), { limit, category: 'character' })).suggestions };
      const found = await call(`${site}:artist-suggestions`, site === 'e621' ? e621Tag(query) : query, limit);
      return { suggestions: Array.isArray(found) ? found : found.suggestions };
    }
  },
  {
    name: 'search_posts',
    title: 'Search by artist or character',
    description: 'Posts by an artist or of a character on e621, e926, Inkbunny, Pawchive, Bluesky or X, one short entry each. Posts already in that artist\'s or character\'s dataset are marked "downloaded". Give the ids to posts_download to save them; when the answer has "dataset", this artist\'s work goes there, so use it as the name. Ask for the next page while has_more is true. X answers bit by bit: read the rest with x_results.',
    effect: 'read',
    input: object({
      name: str('The artist or character. On X and Bluesky: a handle, a profile link, or an artist linked with x_accounts or bluesky_accounts'),
      site: oneOf(SITES, 'Where to search. e926 is e621\'s safe-only side', { default: 'e621' }),
      by: oneOf(TYPES, 'What the name is', { default: 'artist' }),
      page: int('Page, from 1 (X has only one)', { minimum: 1, default: 1 }),
      limit: int('Posts a page, on e621 and e926 only (others have a fixed size)', { minimum: 1, maximum: 320, default: 50 }),
      rating: oneOf(['s', 'q', 'e'], 'Only this rating: safe, questionable or explicit. Leave out for all'),
      min_score: int('Least score. Inkbunny uses favourites; X and Bluesky use likes'),
      sort: oneOf(['id', 'score', 'favcount', 'random'], 'Newest first, best score, most favourites, or random', { default: 'id' }),
      tags: list(str('Tag'), 'Extra tags to require. e621 also takes its own syntax: -tag, score:>100, date:>2025-01-01')
    }, ['name']),
    async run({ name, site, by, page, limit, rating = null, min_score: minScore = null, sort, tags = [] }, context) {
      const { result, entries } = await searchPage(context, { site, by, name, options: { page, limit, rating, minScore, sortBy: sort, additionalTags: tags } });
      const { pagination = {} } = result;
      // Where this artist's work goes: another name's dataset, or a folder the user picked.
      const artist = by === 'artist' ? await context.call('artists:describe', result.linkedArtist || name) : null;
      const dataset = artist?.folder || result.linkedArtist || undefined;
      return {
        site,
        page: pagination.currentPage || page,
        has_more: Boolean(pagination.hasMore),
        total: pagination.totalCount > entries.length ? pagination.totalCount : undefined, // else only this page's count
        creator: result.creator || undefined,
        account: result.account || undefined,
        dataset,
        still_reading: result.indexing || undefined,
        progress: result.progress || undefined,
        posts: await listPosts(context, entries, { name: dataset || name, type: by })
      };
    }
  },
  {
    name: 'e621_search',
    title: 'Search e621 by tags',
    description: 'A free e621 tag search in e621\'s own syntax, such as "pngx solo rating:s score:>50 order:score". Not tied to one artist. For the next page add "id:<N" with the lowest id you were given (not together with order:score).',
    effect: 'read',
    input: object({
      tags: str('The search, as typed on e621'),
      limit: int('Most posts to return', { minimum: 1, maximum: 320, default: 50 })
    }, ['tags']),
    async run({ tags, limit }, context) {
      const { posts } = await context.call('e621:search-posts', tags, limit);
      return { posts: posts.map(post => compactPost(context.posts.add(post, 'e621'))) };
    }
  },
  {
    name: 'e621_popular',
    title: 'Popular on e621',
    description: 'The most popular e621 posts of the day, week or month, or well-known artists.',
    effect: 'read',
    input: object({
      what: oneOf(['posts', 'artists'], 'What to list', { default: 'posts' }),
      period: oneOf(['day', 'week', 'month'], 'For posts: over how long', { default: 'day' }),
      limit: int('Most to return', { minimum: 1, maximum: 100, default: 20 })
    }),
    async run({ what, period, limit }, context) {
      if (what === 'artists') return { artists: (await context.call('e621:popular-artists', limit)).artists };
      const { posts } = await context.call('e621:popular-posts', period, limit);
      return { posts: posts.map(post => compactPost(context.posts.add(post, 'e621'))) };
    }
  },
  {
    name: 'post_details',
    title: 'Everything about a post',
    description: 'All tags, sources, the description and file links of posts. Any e621 post by its number; posts of other sites once a search has returned them.',
    effect: 'read',
    input: object({ ids: list(str('Post id, as a search gave it'), 'Posts to read', { minItems: 1, maxItems: 25 }) }, ['ids']),
    async run({ ids }, context) {
      const posts = [];
      for (const id of ids) {
        try {
          posts.push(fullPost(await findPost(context, id)));
        } catch (error) {
          posts.push({ id, error: error.message });
        }
      }
      return { posts };
    }
  },
  {
    name: 'posts_download',
    title: 'Download posts into a dataset',
    description: 'Saves posts, each with a caption file of its tags, into the dataset of an artist or character (made if it is new). Posts already there are skipped unless you ask otherwise. A larger copy found by pawchive_find_larger is used when there is one. Runs as a job.',
    effect: 'write',
    input: object({
      ids: list(str('Post id, as a search gave it, in quotes'), 'Posts to save', { minItems: 1, maxItems: 2000 }),
      name: str('The artist or character the dataset is for, such as "pngx"'),
      type: oneOf(TYPES, 'What the name is', { default: 'artist' }),
      category: str('Optional subfolder inside the dataset, such as "sketch"', { default: '' }),
      tags_only: bool('Write only the caption files, not the images. Replaces captions that exist; the old one is kept in bak/', { default: false }),
      skip_existing: bool('Leave posts alone that the dataset already has', { default: true }),
      use_larger_copy: bool('Take the larger Pawchive copy where one is known', { default: true })
    }, ['ids', 'name']),
    async run({ ids, name, type, category, tags_only: tagsOnly, skip_existing: skipExisting, use_larger_copy: useLarger }, context, { tool }) {
      const folder = datasetName(name);
      if (!folder) throw new Error('The dataset needs a name with letters or numbers');
      const wanted = [...new Set(ids)];
      const job = context.jobs.start({ tool, title: `${tagsOnly ? 'Updating tags' : 'Downloading'}: ${name}`, lock: 'download' }, async ({ signal, progress }) => {
        const failed = [];
        let saved = 0;
        let there = 0;
        let place;
        for (let i = 0; i < wanted.length && !signal.aborted; i++) {
          const id = wanted[i];
          progress({ done: i, total: wanted.length, detail: `Post ${id}` });
          try {
            const { post, upgrade } = await findPost(context, id);
            const larger = useLarger ? upgrade : null;
            if (skipExisting && !tagsOnly && !larger) {
              const postIds = [{ id: post.id, ext: post.metadata?.fileType || 'jpg' }];
              const { existingIds } = await context.call('utils:check-posts-exist', { postIds, folderName: folder, downloadType: type });
              if (existingIds.length) {
                there++;
                continue;
              }
            }
            place = await downloadPost(context, { post, upgrade: larger }, { folder, type, category, tagsOnly });
            saved++;
          } catch (error) {
            failed.push({ id, reason: error.message });
          }
        }
        return { saved, already_there: there, failed, folder: place };
      });
      return { job_id: job.id, posts: wanted.length };
    }
  },
  {
    name: 'pawchive_creator',
    title: 'Link an artist to a Pawchive creator',
    description: 'Which Pawchive creator an e621 artist is. Without creator_id it shows the saved link and creators with matching names; with service and creator_id it saves the link. Names alone can mislead, so confirm an uncertain match with the user. Needed before pawchive_find_larger.',
    effect: 'write',
    input: object({
      artist: str('The e621 artist name'),
      search: str('Another name to look under, when the artist goes by a different one there'),
      service: str('The creator\'s service, such as patreon, as listed'),
      creator_id: str('The creator\'s id, as listed'),
      unlink: bool('Remove the saved link', { default: false })
    }, ['artist']),
    async run({ artist, search, service, creator_id: id, unlink }, { call }) {
      const name = e621Tag(artist);
      if (unlink) {
        await call('pawchive:set-link', name, null);
        return { link: null };
      }
      const { creators = [] } = await call('pawchive:find-creators', search || artist, 10);
      if (id) {
        if (!service) throw new Error('Give the service as well as creator_id');
        const known = creators.find(c => c.id === id && c.service === service);
        await call('pawchive:set-link', name, { service, id, name: known?.name || search || artist });
      }
      return { link: (await call('pawchive:get-link', name)).link || null, creators: id ? undefined : creators };
    }
  },
  {
    name: 'pawchive_find_larger',
    title: 'Find larger copies on Pawchive',
    description: 'Compares an artist\'s e621 posts with the linked Pawchive creator\'s files, by how the pictures look. Finds larger copies of the same picture ("larger", used by the next posts_download), close pairs it can\'t decide ("unsure", settle them with pawchive_answer) and work that is not on e621 ("only_on_pawchive", downloadable by id). Runs as a job and can take several minutes.',
    effect: 'read',
    input: object({
      artist: str('The e621 artist, linked with pawchive_creator'),
      site: oneOf(['e621', 'e926'], 'Which side of e621 to compare', { default: 'e621' }),
      max_posts: int('Most e621 posts to compare, newest first', { minimum: 1, maximum: 2000, default: 320 }),
      pages: int('Pawchive pages to read, 50 posts each, newest first', { minimum: 1, maximum: 40, default: 10 })
    }, ['artist']),
    async run({ artist, site, max_posts: maxPosts, pages }, context, { tool }) {
      const name = e621Tag(artist);
      if (!(await context.call('pawchive:get-link', name)).link) throw new Error(`${artist} is not linked to a Pawchive creator yet. Do that with pawchive_creator.`);
      const job = context.jobs.start({ tool, title: `Comparing with Pawchive: ${artist}`, lock: 'pawchive' }, async ({ signal, progress }) => {
        const posts = [];
        for (let page = 1; posts.length < maxPosts && !signal.aborted; page++) {
          progress({ detail: `Reading e621 posts (page ${page})` });
          const { result, entries } = await searchPage(context, { site, by: 'artist', name, options: { page, limit: Math.min(320, maxPosts) } });
          posts.push(...entries.map(({ post }) => ({ id: post.id, metadata: post.metadata, fileUrls: { preview: post.fileUrls?.preview, sample: post.fileUrls?.sample } })));
          if (!result.pagination?.hasMore || !entries.length) break;
        }
        if (signal.aborted) return null;
        const found = await context.run('pawchive:find-upgrades', [{ artist: name, posts: posts.slice(0, maxPosts), pages, site }], {
          onSend: (channel, { done, total, message }) => progress({ done, total, detail: message })
        });
        const of = (status) => found.results.filter(r => r.status === status);
        const [larger, unsure] = [of('upgrade'), of('ask')];
        context.unsure = new Map(unsure.map(r => [String(r.postId), r]));
        larger.forEach(r => keepUpgrade(context, r));
        const missing = (found.missing || []).map(post => context.posts.add(post, 'pawchive'));
        const line = (r) => ({
          id: String(r.postId),
          now: `${r.original.width}x${r.original.height} ${r.original.format}`,
          pawchive: `${r.candidate.width}x${r.candidate.height} ${r.candidate.format}`,
          page: r.candidate.postUrl
        });
        return {
          creator: found.creator,
          compared: { e621_posts: found.checkedPosts, pawchive_images: found.scannedImages },
          larger: { count: larger.length, posts: larger.slice(0, MAX_LISTED).map(line) },
          unsure: {
            count: unsure.length,
            posts: unsure.slice(0, MAX_LISTED).map(r => ({ ...line(r), difference: r.distance, e621_preview: r.original.preview, pawchive_preview: r.candidate.thumb }))
          },
          same_size: of('same').length,
          only_on_pawchive: { count: missing.length, posts: await listPosts(context, missing.slice(0, MAX_LISTED), { name: artist, type: 'artist' }) }
        };
      });
      return { job_id: job.id };
    }
  },
  {
    name: 'pawchive_answer',
    title: 'Settle an unsure pair',
    description: 'Answers an "unsure" pair from the latest pawchive_find_larger: the "same" picture (its larger copy is then used), a "variant" (an edit of it), or "different". Remembered for good, and it tunes later matching, so answer only from looking at both pictures or from the user.',
    effect: 'write',
    input: object({ id: str('The e621 post id'), answer: oneOf(['same', 'variant', 'different'], 'What the pair is') }, ['id', 'answer']),
    async run({ id, answer }, context) {
      const pair = context.unsure?.get(id);
      if (!pair) throw new Error(`No unsure pair for post ${id} in the latest comparison`);
      await context.call('pawchive:record-decision', pair.postId, pair.candidate.hash, answer, pair.distance);
      context.unsure.delete(id);
      if (answer === 'same') keepUpgrade(context, pair);
      return { id, answer, will_use_larger_copy: answer === 'same', left: context.unsure.size };
    }
  },
  {
    name: 'x_accounts',
    title: 'An artist\'s X accounts',
    description: 'The X account saved for an e621 artist and the ones their e621 page links to. With handle, saves that account, so search_posts on X finds it by the artist\'s name.',
    effect: 'write',
    input: object({ artist: str('The e621 artist name'), handle: str('X account to save for them') }, ['artist']),
    async run({ artist, handle }, { call }) {
      if (handle) return { saved: (await call('x:set-link', artist, handle)).link };
      const { saved, found } = await call('x:find-accounts', e621Tag(artist));
      return { saved, found };
    }
  },
  {
    name: 'bluesky_accounts',
    title: 'An artist\'s Bluesky accounts',
    description: 'The Bluesky account saved for an e621 artist and the ones their e621 page links to. With handle, saves that account, so search_posts on Bluesky finds it by the artist\'s name. Searching an unsaved name links it by itself when the e621 page links exactly one account.',
    effect: 'write',
    input: object({ artist: str('The e621 artist name'), handle: str('Bluesky account to save for them: name.bsky.social, a bsky.app link or a DID') }, ['artist']),
    async run({ artist, handle }, { call }) {
      if (handle) return { saved: (await call('bluesky:set-link', e621Tag(artist), handle)).link };
      const { saved, found } = await call('bluesky:find-accounts', e621Tag(artist));
      return { saved, found };
    }
  },
  {
    name: 'x_results',
    title: 'More posts from the X search',
    description: 'Posts the latest X search has found so far, and how far along it is. Antler scrolls the profile in the background, which can take minutes for a busy account; what it finds is kept for next time. Set stop to end it.',
    effect: 'read',
    input: object({
      offset: int('Skip this many', { minimum: 0, default: 0 }),
      limit: int('Most to return', { minimum: 1, maximum: 500, default: 100 }),
      stop: bool('Stop reading the profile', { default: false })
    }),
    async run({ offset, limit, stop }, context) {
      if (stop) await context.call('x:stop-index');
      const { key, ids, progress } = context.posts.x;
      if (!key) throw new Error('No X search yet. Start one with search_posts and site "x".');
      const posts = ids.slice(offset, offset + limit).map(id => context.posts.get(id)).filter(Boolean);
      return { found: ids.length, offset, progress, posts: posts.map(compactPost) };
    }
  }
];
