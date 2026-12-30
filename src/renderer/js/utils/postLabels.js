/**
 * The one label a search result gets: how it stands against the dataset
 * folder. The filters above the results count and show posts by it.
 *
 *   check    a possible copy of another picture, waiting for the user's answer
 *   larger   downloading brings a larger copy than the folder's
 *   folder   the folder has this picture, as large or larger
 *   variant  an edited version of a picture in the folder
 *   new      not in the folder
 *
 * window.PostLabels in the window; require() in tests.
 */
(function (root) {
  const FILTERS = [
    { id: 'all', text: 'All', title: 'Every loaded post' },
    { id: 'new', text: 'New', title: 'Not in your folder' },
    { id: 'larger', text: 'Larger', title: 'A larger copy than the one in your folder' },
    { id: 'check', text: 'Check', title: 'Maybe the same picture as another copy; compare them to decide' },
    { id: 'variant', text: 'Variant', title: 'An edited version of a picture in your folder' },
    { id: 'folder', text: 'In folder', title: 'Already in your folder' }
  ];

  /**
   * @param {object} post
   * @param {{match?: object, downloaded?: boolean}} known
   *   match: compared with the folder (pictureMatch.js); downloaded: the
   *   folder has it. The post itself has `maybe` and `upgrade` on the All
   *   sites tab (allSites.js): another picture it may be a copy of, and the
   *   larger copy it downloads.
   */
  function labelOf(post, { match, downloaded } = {}) {
    if ((post.maybe || match?.status === 'ask') && !downloaded) return 'check';
    if (match?.status === 'bigger' || (downloaded && post.upgrade?.applied && !post.upgrade.saved && match?.status !== 'have')) return 'larger';
    if (downloaded || match?.status === 'have') return 'folder';
    if (match?.status === 'variant') return 'variant';
    return 'new';
  }

  const api = { FILTERS, labelOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PostLabels = api;
})(typeof window !== 'undefined' ? window : globalThis);
