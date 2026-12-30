const fs = require('fs');
const os = require('os');
const path = require('path');
const AllSites = require('../src/main/services/AllSites');
const { siteOf, postOf } = require('../src/main/services/postIds');
const { readLook } = require('../src/main/services/imageMatch');
const { groupPictures } = AllSites;

// Looks made by hand: `seed` is the picture, `noise` how far a copy is from it.
function lookOf(seed, noise = 0, red = 0) {
  const bytes = Buffer.alloc(768);
  for (let i = 0; i < 256; i++) {
    const value = 128 + 60 * Math.sin(i * (0.05 + seed * 0.37)) + 40 * Math.cos(i * seed * 1.3) + noise * ((i * 7919) % 13 - 6);
    for (let c = 0; c < 3; c++) bytes[i * 3 + c] = Math.max(0, Math.min(255, Math.round(value + (c ? 0 : red))));
  }
  return bytes.toString('base64');
}
const item = (site, id, ...look) => ({ site, id, look: readLook(lookOf(...look)), shape: 1 });
const ids = groups => groups.map(group => group.members.map(member => member.id));

describe('post ids', () => {
  test.each([
    ['5784317', 'e621', '5784317'],
    ['x1801234567890_2', 'x', 'x1801234567890'],
    ['bs3lwmc5wozrs2e_1', 'bluesky', 'bs3lwmc5wozrs2e'],
    ['ib123456', 'inkbunny', 'ib123456'],
    ['pc_patreon_947091_144288858', 'pawchive', 'pc_patreon_947091_144288858'],
    ['pc_patreon_947091_144288858_12', 'pawchive', 'pc_patreon_947091_144288858'],
    ['my drawing_2', null, 'my drawing_2']
  ])('%s', (id, site, post) => {
    expect(siteOf(id)).toBe(site);
    expect(postOf(id)).toBe(post);
  });
});

describe('groupPictures', () => {
  test('copies on different sites are one picture', async () => {
    const groups = await groupPictures([item('e621', 1001, 1), item('e621', 1002, 2), item('bluesky', 'bsaaaaaaaaaaaa1', 1, 1), item('x', 'x55', 1, 2), item('x', 'x56', 3)]);
    expect(ids(groups)).toEqual([[1001, 'bsaaaaaaaaaaaa1', 'x55'], [1002], ['x56']]);
  });

  test('two versions posted together are two pictures; the closer one is the copy', async () => {
    const groups = await groupPictures([item('e621', 1001, 1), item('bluesky', 'bsaaaaaaaaaaaaa_1', 1, 2), item('bluesky', 'bsaaaaaaaaaaaaa_2', 1, 1)]);
    expect(ids(groups)).toEqual([[1001, 'bsaaaaaaaaaaaaa_2'], ['bsaaaaaaaaaaaaa_1']]);
    expect(groups[1].maybe).toBeNull();
  });

  test('two e621 posts are never one picture; the same post again on X is', async () => {
    const groups = await groupPictures([item('e621', 1001, 1), item('e621', 1002, 1), item('x', 'x55', 3), item('x', 'x56', 3)]);
    expect(ids(groups)).toEqual([[1001], [1002], ['x55', 'x56']]);
  });

  test('another colour is asked about, a very different one is another picture', async () => {
    const [, close] = await groupPictures([item('e621', 1001, 1), item('x', 'x55', 1, 0, 45)]);
    expect(close.maybe).toMatchObject({ item: { id: 1001 } });
    const [, far] = await groupPictures([item('e621', 1001, 1), item('x', 'x55', 1, 0, 120)]);
    expect(far.maybe).toBeNull();
  });

  test('a close pair is asked about, and the answer is used', async () => {
    let noise = 2;
    let groups;
    do groups = await groupPictures([item('e621', 1001, 1), item('x', 'x55', 1, noise++)]); while (groups.length === 1);
    expect(groups[1].maybe).toMatchObject({ item: { id: 1001 } });
    const items = [item('e621', 1001, 1), item('x', 'x55', 1, noise - 1)];
    expect(ids(await groupPictures(items, { '1001|x55': 'same' }))).toEqual([[1001, 'x55']]);
    expect((await groupPictures(items, { '1001|x55': 'different' }))[1].maybe).toBeNull();
    expect(ids(await groupPictures([item('e621', 1001, 1), item('x', 'x55', 1)], { '1001|x55': 'different' }))).toEqual([[1001], ['x55']]);
  });
});

describe('AllSites', () => {
  const post = (id, preview, width, extra = {}) => ({
    id,
    tags: { general: [] },
    metadata: { fileType: 'jpg', dimensions: { width, height: width }, fileSize: width * 10, sources: [] },
    fileUrls: { original: `full/${id}`, preview },
    ...extra
  });
  let services;
  let accounts;
  let imageSize;
  let dir;
  let made;
  const create = () => {
    const all = new AllSites({
      accountFor: async site => accounts[site] || { status: 'no-account' },
      services,
      matcher: () => ({ fingerprintPost: async ({ preview }) => ({ look: lookOf(...preview), shape: 1 }) }),
      imageSize,
      storePath: path.join(dir, 'all-sites.json')
    });
    made.push(all);
    return all;
  };

  beforeEach(() => {
    made = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-all-'));
    imageSize = jest.fn(async () => ({ width: 3000, height: 3000, fileSize: 9 }));
    accounts = { pawchive: { account: { service: 'patreon', id: '1', name: 'Them' } }, bluesky: { status: 'several' }, x: { account: 'them' } };
    services = {
      e621: { allPostsByArtist: async () => ({ posts: [post(1001, [1], 1000), post(1002, [2], 1000)], complete: true }) },
      pawchive: {
        search: jest.fn(async (mode, name, { page }) => ({
          posts: page === 1 ? [post('pc_patreon_1_10000', [1, 1], 0), post('pc_patreon_1_10001', [4], 0)] : [post('pc_patreon_1_10002', [5], 0)],
          pagination: { hasMore: page === 1 }
        }))
      },
      x: { savedPosts: () => null }
    };
  });
  afterEach(async () => {
    await Promise.all(made.map(all => all.saving));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the e621 post stands for the picture, with the largest copy to download', async () => {
    const { pictures, sites } = await create().gather('them');
    expect(pictures.map(p => p.id)).toEqual([1001, 1002, 'pc_patreon_1_10001', 'pc_patreon_1_10002']);
    expect(pictures[0]).toMatchObject({ source: 'e621', larger: { site: 'pawchive', url: 'full/pc_patreon_1_10000', width: 3000 }, metadata: { dimensions: { width: 1000 } } });
    expect(pictures[0].copies.map(copy => copy.site)).toEqual(['pawchive', 'e621']);
    expect(pictures[1].larger).toBeNull();
    // Only the size that decides something is read.
    expect(imageSize).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(sites.map(s => [s.site, s.status]))).toEqual({ e621: 'ok', pawchive: 'ok', inkbunny: 'no-account', bluesky: 'choose', x: 'unread' });
    expect(sites[1]).toMatchObject({ count: 3, complete: true, account: 'Them' });
  });

  test('a copy that can\'t be read isn\'t the one to download', async () => {
    imageSize.mockRejectedValue(new Error('gone'));
    expect((await create().gather('them')).pictures[0]).toMatchObject({ larger: null, copies: [{ site: 'e621' }, { site: 'pawchive' }] });
    expect(imageSize).toHaveBeenCalledTimes(1);
  });

  test('a lost file is looked for once, not again with every answer', async () => {
    imageSize.mockRejectedValue(new Error('gone'));
    const all = create();
    await all.gather('them');
    await all.answer(1002, 'pc_patreon_1_10001', 'different');
    expect(imageSize).toHaveBeenCalledTimes(1);
  });

  test('one site failing leaves the others', async () => {
    services.e621.allPostsByArtist = async () => { throw new Error('down'); };
    const { pictures, sites } = await create().gather('them');
    expect(sites[0]).toMatchObject({ status: 'error', message: 'down' });
    expect(pictures).toHaveLength(3);
  });

  test('an answer splits a picture, and is kept', async () => {
    const all = create();
    await all.gather('them');
    expect((await all.answer(1001, 'pc_patreon_1_10000', 'different')).pictures).toHaveLength(5);
    await all.saving;
    expect((await create().gather('them')).pictures).toHaveLength(5);
  });

  test('a newer reading replaces one still going', async () => {
    const all = create();
    const first = all.gather('them');
    const second = all.gather('them');
    await expect(first).rejects.toMatchObject({ type: 'superseded' });
    expect((await second).pictures).toHaveLength(4);
  });
});
