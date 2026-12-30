const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const PictureMatch = require('../src/main/services/pictureMatch');
const { planMerge, runMerge, listFiles } = require('../src/main/services/datasetMerge');

let root;
let source;
let target;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-merge-'));
  source = path.join(root, 'artists_handle');
  target = path.join(root, 'artists_name');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** A picture of blocks: the same seed is the same picture at any size. */
async function picture(folder, name, seed, size = 256) {
  let state = seed * 7919;
  const cells = Buffer.from(Array.from({ length: 64 }, () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % 256;
  }));
  const file = path.join(folder, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(cells, { raw: { width: 8, height: 8, channels: 1 } }).resize(size, size, { kernel: 'cubic' }).toFormat(path.extname(name).slice(1)).toFile(file);
}
const text = (folder, name, content) => {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  fs.writeFileSync(path.join(folder, name), content);
};
const names = async folder => (await listFiles(folder)).map(f => f.rel.replace(/\\/g, '/')).sort();
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const plan = () => planMerge(source, target, new PictureMatch());

describe('merging a dataset folder into another', () => {
  test('into a folder that is not there yet: all files, subfolders and backups', async () => {
    await picture(source, 'a.png', 1);
    text(source, 'a.txt', 'a');
    await picture(source, 'flat/b.jpg', 2);
    text(source, 'flat/b.txt', 'b');
    text(source, 'bak/a.txt', 'old a');
    const made = await plan();
    expect(made).toMatchObject({ moved: 2, same: [], larger: [], renamed: 0 });
    expect(fs.existsSync(target)).toBe(false); // planning moves nothing
    expect(await runMerge(made)).toEqual({ removed: true });
    expect(await names(target)).toEqual(['a.png', 'a.txt', 'bak/a.txt', 'flat/b.jpg', 'flat/b.txt']);
    expect(fs.existsSync(source)).toBe(false);
  });

  test('copies of what is there go to bak, larger ones take over, captions stay', async () => {
    await picture(target, '100.png', 1, 256);
    text(target, '100.txt', 'curated');
    await picture(target, '200.png', 2, 128);
    text(target, '200.txt', 'curated too');
    await picture(source, 'bsky1.jpg', 1, 128);
    text(source, 'bsky1.txt', 'raw');
    await picture(source, 'bsky2.jpg', 2, 512);
    text(source, 'bsky2.txt', 'raw');
    await picture(source, 'bsky3.jpg', 3);
    text(source, 'bsky3.txt', 'new');
    const made = await plan();
    expect(made.moved).toBe(1);
    expect(made.same).toMatchObject([{ file: 'bsky1.jpg', other: '100.png' }]);
    expect(made.larger).toMatchObject([{ file: 'bsky2.jpg', other: '200.png', size: '512×512', otherSize: '128×128' }]);
    await runMerge(made);
    expect(await names(target)).toEqual([
      '100.png', '100.txt', '200.jpg', '200.txt',
      'bak/200.png', 'bak/artists_handle/bsky1.jpg', 'bak/artists_handle/bsky1.txt', 'bak/artists_handle/bsky2.txt',
      'bsky3.jpg', 'bsky3.txt'
    ]);
    expect(read(target, '200.txt')).toBe('curated too');
    expect((await sharp(path.join(target, '200.jpg')).metadata()).width).toBe(512);
  });

  test('of two larger copies the largest replaces, in the same format too', async () => {
    await picture(target, '1.png', 4, 64);
    await picture(source, 'm.png', 4, 128);
    await picture(source, 'l.png', 4, 512);
    const made = await plan();
    expect(made.larger.map(p => p.file)).toEqual(['l.png']);
    expect(made.same.map(p => p.file)).toEqual(['m.png']);
    await runMerge(made);
    expect((await sharp(path.join(target, '1.png')).metadata()).width).toBe(512);
    expect((await sharp(path.join(target, 'bak/1.png')).metadata()).width).toBe(64);
  });

  test('another picture under the same name gets a new one, with its caption', async () => {
    await picture(target, '1.png', 5);
    text(target, '1.txt', 'theirs');
    await picture(source, '1.png', 6);
    text(source, '1.txt', 'mine');
    const made = await plan();
    expect(made).toMatchObject({ moved: 1, renamed: 1 });
    await runMerge(made);
    expect(await names(target)).toEqual(['1-2.png', '1-2.txt', '1.png', '1.txt']);
    expect(read(target, '1-2.txt')).toBe('mine');
    expect(read(target, '1.txt')).toBe('theirs');
  });

  test('images of one post are not copies of each other', async () => {
    await picture(target, 'post_1.png', 7);
    await picture(source, 'post_2.png', 7);
    expect(await plan()).toMatchObject({ moved: 1, same: [] });
  });

  test('videos and loose files: the same file is a copy, another one is kept beside it', async () => {
    text(target, 'v.webm', 'video');
    text(target, 'notes.json', 'theirs');
    text(source, 'v.webm', 'video');
    text(source, 'notes.json', 'mine');
    const made = await plan();
    expect(made.same).toHaveLength(1);
    await runMerge(made);
    expect(await names(target)).toEqual(['bak/artists_handle/v.webm', 'notes-2.json', 'notes.json', 'v.webm']);
  });

  test('a failed move puts everything back', async () => {
    await picture(target, '1.png', 1, 64);
    await picture(source, 'a.png', 1, 256);
    text(source, 'z.json', '{}');
    const before = [await names(source), await names(target)];
    const made = await plan();
    let n = 0;
    const move = async (from, to) => {
      if (++n === 3) throw new Error('disk full');
      fs.renameSync(from, to);
    };
    await expect(runMerge(made, { move })).rejects.toThrow('Everything was put back');
    expect([await names(source), await names(target)]).toEqual(before);
    expect((await sharp(path.join(target, '1.png')).metadata()).width).toBe(64);
  });

  test('files that changed since the preview stop it, before anything moves', async () => {
    await picture(source, 'a.png', 1);
    const made = await plan();
    text(source, 'late.txt', 'new');
    await expect(runMerge(made)).rejects.toThrow('changed in the meantime');
    expect(await names(source)).toEqual(['a.png', 'late.txt']);
  });

  test('a file that appeared under a planned name is not overwritten', async () => {
    text(source, 'a.json', 'mine');
    const made = await plan();
    text(target, 'a.json', 'theirs');
    await expect(runMerge(made)).rejects.toThrow('Everything was put back');
    expect(read(target, 'a.json')).toBe('theirs');
    expect(read(source, 'a.json')).toBe('mine');
  });
});
