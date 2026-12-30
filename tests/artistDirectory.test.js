const fs = require('fs');
const os = require('os');
const path = require('path');
const ArtistDirectory = require('../src/main/services/ArtistDirectory');
const E621Service = require('../src/main/services/E621Service');

// e621 as it answers for hale. (a real case): two entries list the handle,
// one of them unused.
const PAGES = {
  'hale.': [{ url: 'https://twitter.com/kisaartdealer', active: true }, { url: 'https://boosty.to/kisaboy', active: true }],
  twang: [{ url: 'https://x.com/a_one', active: true }, { url: 'https://x.com/Twang', active: true }, { url: 'https://www.patreon.com/Twang', active: true }],
  cherrybuns: [{ url: 'https://x.com/_cherrybuns__', active: true }, { url: 'https://x.com/lewd_cherrybuns', active: true }],
  spare: [{ url: 'https://x.com/realone', active: true }],
  many: [{ url: 'https://x.com/one', active: true }, { url: 'https://x.com/two', active: true }]
};
const LINKS = [
  { url: 'https://x.com/realone', active: true, artist: 'spare' },
  { url: 'https://x.com/realone', active: true, artist: 'twang' },
  { url: 'https://twitter.com/kisaartdealer?t=x&s=09', active: true, artist: 'kisaboy_(artist)' },
  { url: 'https://twitter.com/KisaArtDealer', active: true, artist: 'hale.' },
  { url: 'https://twitter.com/kisaartdealer2', active: true, artist: 'someone_else' },
  { url: 'https://x.com/moved', active: false, artist: 'left_it' },
  { url: 'https://x.com/shared', active: true, artist: 'hale.' },
  { url: 'https://x.com/shared', active: true, artist: 'twang' },
  { url: 'https://www.patreon.com/cw/Twang', active: true, artist: 'twang' },
  { url: 'https://inkbunny.net/twang', active: true, artist: 'twang' }
];
const fakeE621 = () => ({
  findArtist: jest.fn(async (name) => {
    const found = Object.keys(PAGES).find(key => key.replace('.', '') === String(name).toLowerCase().replace('.', ''));
    return found ? { name: found, urls: PAGES[found] } : null;
  }),
  findArtistLinks: jest.fn(async () => LINKS),
  postCounts: jest.fn(async () => new Map([['hale.', 232], ['twang', 710]]))
});

describe('whose account it is', () => {
  test('the artist listing it, leaving out unused entries and similar handles', async () => {
    const e621 = fakeE621();
    const directory = new ArtistDirectory({ e621 });
    expect(await directory.findOwner('x', 'kisaartdealer')).toMatchObject({ status: 'known', artist: 'hale.' });
    // Saved: the next time e621 isn't asked, whatever the capitals.
    const asked = e621.findArtistLinks.mock.calls.length;
    expect((await directory.findOwner('x', 'KisaArtDealer')).artist).toBe('hale.');
    expect(e621.findArtistLinks.mock.calls.length).toBe(asked);
  });

  test('several artists, nobody, and an account the artist has left', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect(await directory.findOwner('x', 'shared')).toMatchObject({ status: 'several', artist: null, candidates: ['hale.', 'twang'] });
    expect(await directory.findOwner('x', 'nobody')).toMatchObject({ status: 'none', artist: null });
    expect(await directory.findOwner('x', 'moved')).toMatchObject({ status: 'none', artist: null });
  });

  test('e621 being down is reported, and asked again next time', async () => {
    const e621 = fakeE621();
    e621.findArtistLinks.mockRejectedValueOnce(new Error('offline'));
    const directory = new ArtistDirectory({ e621 });
    expect((await directory.findOwner('x', 'kisaartdealer')).status).toBe('error');
    expect((await directory.findOwner('x', 'kisaartdealer')).artist).toBe('hale.');
  });

  test('Pawchive creators by their Patreon name, and Inkbunny users', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect((await directory.findOwner('pawchive', { service: 'patreon', id: '45810195', name: 'Twang', publicId: 'Twang' })).artist).toBe('twang');
    expect((await directory.findOwner('pawchive', { service: 'patreon', id: '1', name: 'Twang', publicId: 'other' })).artist).toBeNull();
    expect((await directory.findOwner('inkbunny', 'Twang')).artist).toBe('twang');
  });
});

describe('the account a name means', () => {
  test('the one listed on their page, with or without the punctuation, then saved', async () => {
    const e621 = fakeE621();
    const directory = new ArtistDirectory({ e621 });
    expect(await directory.accountFor('x', 'hale')).toEqual({ status: 'e621', account: 'kisaartdealer', artist: 'hale.' });
    expect(await directory.accountFor('x', 'Hale.')).toEqual({ status: 'saved', account: 'kisaartdealer', artist: 'hale.' });
    expect(directory.ownerOf('x', 'kisaartdealer')).toBe('hale.');
  });

  test('an unused entry of someone gives the entry with their posts', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect(await directory.accountFor('x', 'spare')).toEqual({ status: 'e621', account: 'realone', artist: 'twang' });
    expect(directory.getLink('x', 'twang')).toBe('realone');
  });

  test('of several, the one typed exactly; otherwise a question', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect((await directory.accountFor('x', 'twang')).account).toBe('Twang');
    expect((await directory.accountFor('x', 'cherrybuns')).status).toBe('several');
    expect(await directory.accountFor('x', 'many')).toMatchObject({ status: 'several', accounts: ['one', 'two'] });
    expect(await directory.accountFor('bluesky', 'hale.')).toMatchObject({ status: 'no-account', artist: 'hale.' });
    expect(await directory.accountFor('x', 'unknown')).toEqual({ status: 'no-artist' });
  });
});

describe('the user\'s answers', () => {
  test('an artist picked for a handle nobody lists; a made-up e621 name is refused', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    await expect(directory.setOwner('x', ['nobody'], 'no such artist')).rejects.toMatchObject({ type: 'not-found' });
    expect(await directory.setOwner('x', ['nobody'], 'hale')).toEqual({ artist: 'hale.', folder: null, own: false });
    expect(await directory.findOwner('x', 'Nobody')).toMatchObject({ status: 'known', artist: 'hale.' });
    // A second account keeps the first as the one searched.
    await directory.setOwner('x', ['second'], 'hale.');
    expect(directory.getLink('x', 'hale.')).toBe('nobody');
    expect(directory.ownerOf('x', 'second')).toBe('hale.');
  });

  test('a name of their own never asks e621, and can become an artist later', async () => {
    const e621 = fakeE621();
    const directory = new ArtistDirectory({ e621 });
    expect(await directory.setOwner('bluesky', ['someone.bsky.social', 'did:plc:abc'], 'My Artist', { own: true })).toEqual({ artist: 'my_artist', folder: null, own: true });
    expect(directory.ownerOf('bluesky', 'did:plc:abc')).toBe('my_artist');
    expect(await directory.accountFor('x', 'my artist')).toEqual({ status: 'no-account', artist: 'my_artist' });
    expect(await directory.overview('my artist')).toMatchObject({ own: true, onE621: false, accounts: { bluesky: ['someone.bsky.social'] } });
    expect(e621.findArtist).not.toHaveBeenCalled();
    await directory.setOwner('bluesky', ['someone.bsky.social'], 'twang');
    expect(directory.ownerOf('bluesky', 'someone.bsky.social')).toBe('twang');
    expect(directory.getLink('bluesky', 'my artist')).toBeNull();
  });

  test('a folder of their choice, for every account of the artist', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect(directory.setFolder('hale.', 'hale_v2').folder).toBe('hale_v2');
    expect(await directory.findOwner('x', 'kisaartdealer')).toMatchObject({ artist: 'hale.', folder: 'hale_v2' });
    expect(directory.setFolder('hale.', 'Hale').folder).toBeNull();
    expect(() => directory.setFolder('hale.', '..')).toThrow('letters or numbers');
  });

  test('the overview lists the accounts of each site', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    expect(await directory.overview('hale')).toEqual({ artist: 'hale.', folder: null, own: false, onE621: true, unchecked: false, accounts: { x: ['kisaartdealer'] } });
    expect((await directory.overview('many')).accounts.x).toEqual(['one', 'two']);
  });

  test('accounts are read as typed or pasted', () => {
    const directory = new ArtistDirectory();
    expect(directory.setAccount('x', 'a', 'https://x.com/Some_One?s=09')).toBe('Some_One');
    expect(directory.setAccount('bluesky', 'a', '@name.bsky.social')).toBe('name.bsky.social');
    expect(directory.setAccount('inkbunny', 'a', 'https://inkbunny.net/Bun')).toBe('Bun');
    expect(() => directory.setAccount('bluesky', 'a', 'just a name')).toThrow('not an account');
  });
});

describe('folders named after a handle', () => {
  const folders = ['kisaartdealer', 'kisabskysocial', 'kisa', 'hale', 'twang', 'someone else', 'second'];

  test('those of the artist\'s own accounts, listed, saved and picked', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    directory.setLink('bluesky', 'hale.', 'kisa.bsky.social');
    await directory.setOwner('x', ['second'], 'hale.');
    expect(await directory.handleFolders('hale.', 'hale', folders)).toEqual(['kisaartdealer', 'kisabskysocial', 'kisa', 'second']);
    // Not the one their work goes to, or one kept separate.
    directory.keepSeparate('hale.', 'kisa');
    expect(await directory.handleFolders('hale', 'kisabskysocial', folders)).toEqual(['kisaartdealer', 'second']);
  });

  test('never another artist\'s folder, though the handle is the same', async () => {
    const directory = new ArtistDirectory({ e621: fakeE621() });
    directory.setLink('inkbunny', 'hale.', 'twang');
    expect(await directory.handleFolders('hale.', 'hale', ['twang'])).toEqual([]);
  });

  test('with e621 out of reach, nothing that might be another artist\'s', async () => {
    const e621 = fakeE621();
    e621.findArtist.mockRejectedValue(new Error('offline'));
    const directory = new ArtistDirectory({ e621 });
    directory.setLink('bluesky', 'hale.', 'kisa.bsky.social');
    expect(await directory.handleFolders('hale.', 'hale', folders)).toEqual([]);
  });
});

describe('what is saved', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-artists-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));

  test('links saved by earlier versions are taken over once, and their files kept', () => {
    write('x-links.json', { links: { cherrybuns: 'lewd_cherrybuns' } });
    write('bluesky-links.json', { links: { 'hale.': 'kisaartdealer.bsky.social' } });
    write('pawchive-upgrades.json', { links: { pngx: { service: 'patreon', id: '19442529', name: 'x6udpngx' } }, hashes: {} });
    const directory = new ArtistDirectory({ dataDir: dir });
    expect(directory.ownerOf('x', 'Lewd_Cherrybuns')).toBe('cherrybuns');
    expect(directory.getLink('bluesky', 'hale')).toBe('kisaartdealer.bsky.social');
    expect(directory.ownerOf('pawchive', { service: 'patreon', id: '19442529' })).toBe('pngx');
    expect(fs.existsSync(path.join(dir, 'x-links.json'))).toBe(true);

    directory.setLink('x', 'cherrybuns', null);
    const again = new ArtistDirectory({ dataDir: dir });
    expect(again.getLink('x', 'cherrybuns')).toBeNull();
    expect(again.ownerOf('x', 'lewd_cherrybuns')).toBeNull();
    expect(again.getLink('bluesky', 'hale.')).toBe('kisaartdealer.bsky.social');
  });

  test('picking another account, or another artist for it, leaves one owner', () => {
    const directory = new ArtistDirectory({ dataDir: dir });
    directory.setLink('x', 'one', 'wrong');
    directory.setLink('x', 'one', 'right');
    expect(directory.ownerOf('x', 'wrong')).toBeNull();
    directory.setLink('x', 'two', 'right');
    expect(directory.ownerOf('x', 'right')).toBe('two');
    expect(directory.getLink('x', 'one')).toBeNull();
  });

  test('a damaged file is kept aside', () => {
    write('artists.json', '{ not json');
    const directory = new ArtistDirectory({ dataDir: dir });
    directory.setLink('x', 'one', 'handle');
    expect(fs.readFileSync(path.join(dir, 'artists.damaged.json'), 'utf8')).toBe('{ not json');
    expect(new ArtistDirectory({ dataDir: dir }).getLink('x', 'one')).toBe('handle');
  });
});

describe('E621Service.findArtist', () => {
  const find = async (name, artists) => {
    const e621 = Object.create(E621Service.prototype);
    e621.makeRequest = async (endpoint) => (endpoint.startsWith('/artists') ? artists : [{ url: 'https://x.com/a', is_active: false }]);
    return e621.findArtist(name);
  };

  test('similar names are other people', async () => {
    expect(await find('mikae', [{ id: 1, name: 'mika-van-blight' }, { id: 2, name: 'dj-mika' }])).toBeNull();
    expect(await find('hale', [{ id: 1, name: 'hale.' }, { id: 2, name: 'kendall_hale' }])).toEqual({ name: 'hale.', urls: [{ url: 'https://x.com/a', active: false }] });
    expect((await find('hale.', [{ id: 3, name: 'hale' }, { id: 1, name: 'hale.' }])).name).toBe('hale.');
  });
});
