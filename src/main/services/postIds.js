/**
 * What a post id (and so the file named after it) says: which site it is
 * from, and for one image of several, which post.
 *
 *   5784317                            e621
 *   x1801234567890, x1801234567890_2   X; the second image of a tweet
 *   bs3lwmc5wozrs2e_1                  Bluesky
 *   ib123456                           Inkbunny
 *   pc_patreon_947091_144288858_2      Pawchive: service, creator, post, image
 */
const PAWCHIVE = /^(pc_.+_\d{4,})(?:_\d{1,3})?$/;
const OTHERS = /^((?:x|ib)\d+|bs[a-z0-9]{8,})(?:_\d{1,3})?$/;

/** The site's id (utils/sites.js), or null for a name no site gives. */
function siteOf(id) {
  const name = String(id);
  if (/^\d{4,}$/.test(name)) return 'e621';
  if (PAWCHIVE.test(name)) return 'pawchive';
  return OTHERS.test(name) ? { x: 'x', i: 'inkbunny', b: 'bluesky' }[name[0]] : null;
}

/** The post an image belongs to: the id without its image number. */
function postOf(id) {
  const name = String(id);
  return (name.match(PAWCHIVE) || name.match(OTHERS))?.[1] || name;
}

module.exports = { siteOf, postOf };
