const fs = require('fs');
const path = require('path');
const ArtistDirectory = require('../src/main/services/ArtistDirectory');
const BlueskyService = require('../src/main/services/BlueskyService');
const format = require('../src/main/services/blueskyFormat');
const sites = require('../src/renderer/js/utils/sites');

const DID = 'did:plc:artist0000000000000000000';
const PDS = 'https://puffball.example.host';

// Shaped like app.bsky.feed.defs#postView, as getAuthorFeed and searchPosts give it.
function view({ key = '3abc', images = 1, labels = [], text = 'New piece! #FurryArt #fox', video = false, author = { did: DID, handle: 'artist.bsky.social' } } = {}) {
  const cids = Array.from({ length: images }, (_, i) => `bafkcid${key}${i}`);
  const embed = video
    ? { $type: 'app.bsky.embed.video#view', cid: `bafkvid${key}`, thumbnail: 'https://video.example/thumb.jpg', aspectRatio: { width: 1080, height: 1920 } }
    : { $type: 'app.bsky.embed.images#view', images: cids.map(cid => ({ thumb: `https://cdn.bsky.app/img/feed_thumbnail/plain/${DID}/${cid}`, fullsize: `https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/${cid}`, alt: '', aspectRatio: { width: 2000, height: 2857 } })) };
  const recordEmbed = video
    ? { $type: 'app.bsky.embed.video', video: { $type: 'blob', ref: { $link: `bafkvid${key}` }, mimeType: 'video/mp4', size: 5000 } }
    : { $type: 'app.bsky.embed.images', images: cids.map(cid => ({ image: { $type: 'blob', ref: { $link: cid }, mimeType: 'image/png', size: 1867764 } })) };
  return {
    uri: `at://${author.did}/app.bsky.feed.post/${key}`,
    author,
    record: {
      text,
      createdAt: '2026-12-15T17:01:04.314Z',
      embed: recordEmbed,
      facets: [
        { features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'FurryArt' }] },
        { features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'fox' }] },
        { features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com' }] }
      ]
    },
    embed,
    likeCount: 2160,
    replyCount: 15,
    labels
  };
}

describe('postsFromView', () => {
  test('gives one post per picture, with the original from the artist\'s server', () => {
    const posts = format.postsFromView(view({ images: 2 }), PDS);
    expect(posts.map(p => p.id)).toEqual(['bs3abc_1', 'bs3abc_2']);
    const [post] = posts;
    expect(post.source).toBe('bluesky');
    expect(post.tags.general).toEqual(['furryart', 'fox']);
    expect(post.tags.artist).toEqual(['artist.bsky.social']);
    expect(post.fileUrls.original).toBe(`${PDS}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(DID)}&cid=bafkcid3abc0`);
    expect(post.metadata).toMatchObject({ fileType: 'png', fileSize: 1867764, dimensions: { width: 2000, height: 2857 }, score: 2160, favorites: 2160, pageCount: 2, rating: 'Unknown' });
    expect(post.metadata.sources).toEqual(['https://bsky.app/profile/artist.bsky.social/post/3abc']);
    expect(post.downloadInfo).toMatchObject({ isDownloadable: true, filename: 'bs3abc_1.png', bestUrl: { type: 'original' } });
  });

  test('without the server, falls back to the CDN copy as JPEG', () => {
    const [post] = format.postsFromView(view(), null);
    expect(post.id).toBe('bs3abc');
    expect(post.fileUrls.original).toBe(`https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/bafkcid3abc0@jpeg`);
    expect(post.metadata.fileType).toBe('jpg');
    expect(post.downloadInfo.bestUrl.type).toBe('sample');
  });

  test('videos come as mp4 from the server, and not at all without it', () => {
    const [video] = format.postsFromView(view({ video: true }), PDS);
    expect(video.metadata.fileType).toBe('mp4');
    expect(video.fileUrls.original).toContain('cid=bafkvid3abc');
    expect(format.postsFromView(view({ video: true }), null)[0].downloadInfo.isDownloadable).toBe(false);
  });

  test('posts without pictures give nothing', () => {
    expect(format.postsFromView({ ...view(), embed: undefined }, PDS)).toEqual([]);
  });

  test('a quote post with pictures keeps its own pictures', () => {
    const plain = view();
    const quote = {
      ...plain,
      embed: { $type: 'app.bsky.embed.recordWithMedia#view', media: plain.embed, record: {} },
      record: { ...plain.record, embed: { $type: 'app.bsky.embed.recordWithMedia', media: plain.record.embed, record: {} } }
    };
    expect(format.postsFromView(quote, PDS)[0].fileUrls.original).toContain('cid=bafkcid3abc0');
  });
});

describe('ratingOf', () => {
  test('the strongest label wins, and negated labels are taken back', () => {
    expect(format.ratingOf([])).toBe('Unknown');
    expect(format.ratingOf([{ val: 'nudity' }])).toBe('Questionable');
    expect(format.ratingOf([{ val: 'nudity' }, { val: 'porn' }])).toBe('Explicit');
    expect(format.ratingOf([{ val: 'porn' }, { val: 'porn', neg: true }])).toBe('Unknown');
    expect(format.ratingOf([{ val: '!no-unauthenticated' }])).toBe('Unknown');
  });
});

describe('names and links', () => {
  test('parseActor tells handles, DIDs, links and plain names apart', () => {
    expect(format.parseActor('@Artist.bsky.social')).toEqual({ handle: 'artist.bsky.social' });
    expect(format.parseActor('https://bsky.app/profile/artist.com/post/3abc')).toEqual({ handle: 'artist.com' });
    expect(format.parseActor(DID)).toEqual({ did: DID });
    expect(format.parseActor('dark natasha')).toEqual({ name: 'dark natasha' });
  });

  test('accountsFromUrls finds Bluesky profiles among an artist\'s links', () => {
    expect(format.accountsFromUrls([
      { url: 'https://x.com/artist', active: true },
      { url: 'https://bsky.app/profile/artist.bsky.social', active: false },
      'https://bsky.app/profile/Artist.bsky.social/',
      'https://bsky.app/profile/did:plc:abc'
    ])).toEqual([{ handle: 'artist.bsky.social', active: true }, { handle: 'did:plc:abc', active: true }]);
  });

  test('pdsFromDidDocument reads the server from a DID document', () => {
    expect(format.pdsFromDidDocument({ id: DID, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }] })).toBe(PDS);
    expect(format.pdsFromDidDocument({ id: DID, service: [{ id: '#atproto_pds', serviceEndpoint: 'http://insecure' }] })).toBeNull();
  });
});

// A fake fetch answering Bluesky's methods from a table.
function fakeFetch(routes) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const route = Object.keys(routes).find(key => url.includes(key));
    const answer = route ? routes[route](new URL(url).searchParams, url) : { status: 404, body: { error: 'NotFound', message: 'Not found' } };
    const { status = 200, body } = answer.body ? answer : { body: answer };
    return { ok: status === 200, status, json: async () => body };
  };
  fetch.calls = calls;
  return fetch;
}

const service = (routes, extra = {}) => {
  const fetch = fakeFetch(routes);
  const bluesky = new BlueskyService({ fetch, ...extra });
  bluesky.lastRequest = -Infinity;
  bluesky.request = ((request) => function (url) { this.lastRequest = 0; return request.call(this, url); })(bluesky.request);
  return { bluesky, fetch };
};

const PROFILE = { 'app.bsky.actor.getProfile': () => ({ did: DID, handle: 'artist.bsky.social', displayName: 'Artist', postsCount: 300 }) };
const PLC = { 'plc.directory': () => ({ id: DID, service: [{ id: '#atproto_pds', serviceEndpoint: PDS }] }) };

describe('BlueskyService.search', () => {
  beforeEach(() => jest.spyOn(global, 'setTimeout').mockImplementation((fn) => { fn(); return 0; }));
  afterEach(() => jest.restoreAllMocks());

  test('an artist search reads their media posts, leaves out reposts, and pages by cursor', async () => {
    const { bluesky, fetch } = service({
      ...PROFILE,
      ...PLC,
      'app.bsky.feed.getAuthorFeed': (q) => (q.get('cursor') === 'c2'
        ? { feed: [{ post: view({ key: 'k3' }) }] }
        : {
            feed: [
              { post: view({ key: 'k1' }) },
              { post: view({ key: 'k2', images: 2 }) },
              { post: view({ key: 'rp', author: { did: 'did:plc:someone', handle: 'someone.bsky.social' } }), reason: { $type: 'app.bsky.feed.defs#reasonRepost' } }
            ],
            cursor: 'c2'
          })
    });
    const first = await bluesky.search('artist', '@artist.bsky.social', { page: 1 });
    expect(first.posts.map(p => p.id)).toEqual(['bsk1', 'bsk2_1', 'bsk2_2']);
    expect(first.pagination).toEqual({ currentPage: 1, hasMore: true, totalCount: 0 });
    expect(first.account).toEqual({ handle: 'artist.bsky.social', displayName: 'Artist', via: 'typed' });
    expect(fetch.calls.find(u => u.includes('getAuthorFeed'))).toContain('filter=posts_with_media');

    const second = await bluesky.search('artist', '@artist.bsky.social', { page: 2 });
    expect(second.posts.map(p => p.id)).toEqual(['bsk3']);
    expect(second.pagination.hasMore).toBe(false);
    // The server was looked up once for the account.
    expect(fetch.calls.filter(u => u.includes('plc.directory'))).toHaveLength(1);
  });

  test('a plain name uses the one Bluesky account the e621 artist page links, and saves it', async () => {
    const e621 = { findArtist: jest.fn(async () => ({ name: 'some_artist', urls: [{ url: 'https://bsky.app/profile/artist.bsky.social', active: true }] })) };
    const { bluesky, fetch } = service({ ...PROFILE, ...PLC, 'app.bsky.feed.getAuthorFeed': () => ({ feed: [] }) }, { directory: new ArtistDirectory({ e621 }) });
    const result = await bluesky.search('artist', 'Some Artist', {});
    expect(e621.findArtist).toHaveBeenCalledWith('Some Artist');
    expect(result.linkedArtist).toBe('some_artist');
    expect(fetch.calls.find(u => u.includes('getProfile'))).toContain('actor=artist.bsky.social');
    expect(result.account.via).toBe('e621');
    expect(bluesky.getLink('some_artist')).toBe('artist.bsky.social');
  });

  test('an account linked to an e621 artist names that artist, typed or not', async () => {
    const routes = { ...PROFILE, ...PLC, 'app.bsky.feed.getAuthorFeed': () => ({ feed: [] }) };
    const { bluesky } = service(routes);
    expect((await bluesky.search('artist', 'artist.bsky.social', {})).linkedArtist).toBeNull();
    bluesky.setLink('Some Artist', 'artist.bsky.social');
    expect((await bluesky.search('artist', '@artist.bsky.social', { page: 1 })).linkedArtist).toBe('some_artist');
    expect((await bluesky.search('artist', 'some artist', { page: 1 })).linkedArtist).toBe('some_artist');
  });

  test('more than one linked account is a question for the user', async () => {
    const e621 = { findArtist: async () => ({ name: 'someone', urls: ['https://bsky.app/profile/a.bsky.social', 'https://bsky.app/profile/b.bsky.social'] }) };
    const { bluesky } = service({}, { directory: new ArtistDirectory({ e621 }) });
    await expect(bluesky.search('artist', 'someone', {})).rejects.toMatchObject({ type: 'ambiguous' });
  });

  test('an e621 artist without a listed account is not guessed at', async () => {
    const e621 = { findArtist: async () => ({ name: 'hale.', urls: [] }) };
    const { bluesky, fetch } = service(PROFILE, { directory: new ArtistDirectory({ e621 }) });
    await expect(bluesky.search('artist', 'hale', {})).rejects.toMatchObject({ type: 'not-found' });
    expect(fetch.calls).toEqual([]);
  });

  test('an unknown name says so', async () => {
    const { bluesky } = service({ 'app.bsky.actor.getProfile': () => ({ status: 400, body: { error: 'InvalidRequest', message: 'Profile not found' } }) });
    await expect(bluesky.search('artist', 'nobody', {})).rejects.toMatchObject({ type: 'not-found' });
  });

  test('a character search is one page of posts with pictures, filtered by rating', async () => {
    const { bluesky, fetch } = service({
      ...PLC,
      'app.bsky.feed.searchPosts': () => ({
        posts: [{ ...view({ key: 'text' }), embed: undefined }, view({ key: 'pic', labels: [{ val: 'porn' }] }), view({ key: 'safe' }), view({ key: 'pic', labels: [{ val: 'porn' }] })],
        cursor: 'c2'
      })
    });
    const result = await bluesky.search('character', 'red_fox', { rating: 'e', sortBy: 'score' });
    expect(result.posts.map(p => p.id)).toEqual(['bspic']);
    // Bluesky refuses the next page without an account.
    expect(result.pagination.hasMore).toBe(false);
    const searches = fetch.calls.filter(u => u.includes('searchPosts'));
    expect(searches).toHaveLength(1);
    expect(searches[0]).toContain('api.bsky.app/xrpc');
    expect(searches[0]).toContain('q=red+fox');
    expect(searches[0]).toContain('sort=top');
    expect(searches[0]).not.toContain('cursor');
  });

  test('suggestions are handles', async () => {
    const { bluesky } = service({ 'searchActorsTypeahead': () => ({ actors: [{ handle: 'artist.bsky.social' }, { handle: 'handle.invalid' }] }) });
    expect(await bluesky.artistSuggestions('art')).toEqual(['artist.bsky.social']);
  });
});

describe('sites list', () => {
  test('every site has a service namespace in the preload', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../src/preload/preload.js'), 'utf8');
    for (const site of sites.SITES) expect([site.id, preload.includes(`  ${site.api}: {`)]).toEqual([site.id, true]);
  });

  test('every image host is allowed by the window\'s Content-Security-Policy', () => {
    const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
    const imgSrc = html.match(/img-src([^;]*);/)[1].split(/\s+/);
    for (const site of sites.SITES) for (const host of site.imageHosts) expect([site.id, imgSrc.includes(host.csp)]).toEqual([site.id, true]);
  });

  test('image hosts map to their site and Referer', () => {
    expect(sites.imageHostOf('https://static1.e621.net/data/a.png')).toEqual({ site: 'e621', referer: 'https://e621.net/' });
    expect(sites.imageHostOf('https://tx.ib.metapix.net/files/a.png')).toEqual({ site: 'inkbunny', referer: 'https://inkbunny.net/' });
    expect(sites.imageHostOf('https://cdn.bsky.app/img/x')).toEqual({ site: 'bluesky', referer: null });
    expect(sites.imageHostOf('https://evil.com/e621.net')).toBeNull();
    expect(sites.get('nope').id).toBe('e621');
  });
});
