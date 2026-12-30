/**
 * The sites Artist/Character Search can search, and what each can do.
 *
 * One list for the window (window.AntlerSites) and the main process
 * (require), so a new site is added here and in its own service, and the
 * rest follows: the site menu, suggestions, totals, image headers. The
 * window's Content-Security-Policy (index.html) can't be built from it, so
 * a test checks that every image host here is allowed there.
 *
 * Fields:
 *   api            the window.electronAPI namespace that searches it
 *   site           passed as options.site (e621 and e926 share one service)
 *   suggests       which search modes have name suggestions
 *   tagTotals      the total comes from e621's tag counts, not the search
 *   ownTotals      the search reports its own total (pagination.totalCount)
 *   streams        results keep arriving after the first answer (X)
 *   refine         placeholder and tooltip of the "Refine by tags" box
 *   imageHosts     where its pictures come from, and the Referer they want
 *   note           one line for the site menu's tooltip
 */
(function (root) {
  const SITES = [
    {
      id: 'e621',
      name: 'e621',
      label: 'e621',
      api: 'e621',
      site: 'e621',
      suggests: { artist: true, character: true },
      tagTotals: true,
      imageHosts: [{ host: /(^|\.)e621\.net$/, csp: 'https://static1.e621.net', referer: 'https://e621.net/' }],
      note: ''
    },
    {
      id: 'e926',
      name: 'e926',
      label: 'e926 (safe)',
      api: 'e621',
      site: 'e926',
      suggests: { artist: true, character: true },
      tagTotals: true,
      imageHosts: [{ host: /(^|\.)e926\.net$/, csp: 'https://static1.e926.net', referer: 'https://e621.net/' }],
      note: 'e926 is e621\'s safe-only mirror.'
    },
    {
      id: 'inkbunny',
      name: 'Inkbunny',
      label: 'Inkbunny',
      api: 'inkbunny',
      suggests: { artist: true, character: false },
      ownTotals: true,
      imageHosts: [{ host: /\.ib\.metapix\.net$/, csp: 'https://*.ib.metapix.net', referer: 'https://inkbunny.net/' }],
      note: 'Inkbunny without a login in Settings only shows General-rated work.'
    },
    {
      id: 'pawchive',
      name: 'Pawchive',
      label: 'Pawchive',
      api: 'pawchive',
      suggests: { artist: true, character: false },
      refine: { placeholder: 'Refine by tags or title', title: 'Words to look for in post titles and text (Pawchive posts are rarely tagged)' },
      imageHosts: [{ host: /(^|\.)pawchive\.pw$/, csp: 'https://*.pawchive.pw', referer: 'https://pawchive.pw/' }],
      note: 'Pawchive has no scores or ratings, and character search there is a text search.'
    },
    {
      id: 'bluesky',
      name: 'Bluesky',
      label: 'Bluesky',
      api: 'bluesky',
      suggests: { artist: true, character: false },
      ownTotals: true,
      refine: { placeholder: 'Refine by hashtags or words', title: 'Bluesky posts have hashtags at most; words are looked for in the post text' },
      imageHosts: [{ host: /(^|\.)cdn\.bsky\.app$/, csp: 'https://cdn.bsky.app', referer: null }],
      note: 'Bluesky needs no account: give the artist\'s handle (name.bsky.social), or an e621 artist whose page links to Bluesky. Character search looks through post text.'
    },
    {
      id: 'x',
      name: 'X',
      label: 'X (Twitter)',
      api: 'x',
      suggests: { artist: false, character: false },
      ownTotals: true,
      streams: true,
      imageHosts: [{ host: /(^|\.)pbs\.twimg\.com$/, csp: 'https://pbs.twimg.com', referer: null }],
      note: 'X needs you signed in (Settings) and loads posts by scrolling the artist\'s profile, so it is slower.'
    }
  ];

  // The window's tab with every site's work, each picture once. Not a site to
  // search, so not in SITES.
  const ALL = {
    id: 'all',
    name: 'All sites',
    label: 'All sites',
    api: 'allSites',
    suggests: { artist: true, character: false },
    refine: { placeholder: 'Refine by tags or words', title: 'Tags on e621, tags and words in the text elsewhere' },
    imageHosts: [],
    note: 'Their work on every site, each picture once, with the largest copy to download'
  };

  const BY_ID = new Map([...SITES, ALL].map(site => [site.id, site]));

  /** A site by id; unknown ids get e621. */
  const get = (id) => BY_ID.get(id) || BY_ID.get('e621');
  const has = (id) => BY_ID.has(id);

  /** The site an image URL comes from, with the Referer it wants. */
  function imageHostOf(url) {
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return null;
    }
    for (const site of SITES) {
      const found = site.imageHosts.find(h => h.host.test(host));
      if (found) return { site: site.id, referer: found.referer };
    }
    return null;
  }

  const api = { SITES, get, has, imageHostOf, ids: SITES.map(site => site.id) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AntlerSites = api;
})(typeof window !== 'undefined' ? window : globalThis);
