const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const PictureMatch = require('../src/main/services/pictureMatch');
const { dhash, look } = require('../src/main/services/imageMatch');

// A picture with smooth structure, so its fingerprint isn't flat or brittle.
function picture(seed, width, height) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      const value = 128 + 60 * Math.sin((u * 3 + seed) * 2.1) + 60 * Math.cos((v * 2 + seed * 0.7) * 2.9);
      data.fill(Math.max(0, Math.min(255, Math.round(value))), (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

describe('PictureMatch', () => {
  let dir;
  let thumbs;
  let matcher;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-match-'));
    fs.mkdirSync(path.join(dir, 'flat'));
    await picture(1, 800, 1000).png().toFile(path.join(dir, '111.png'));
    await picture(2, 1200, 1200).jpeg().toFile(path.join(dir, 'flat', '222.jpg'));
    // Thumbnails as the sites would serve them, keyed by URL.
    thumbs = {
      // Sites' thumbnails are their own downscaled, recompressed copies.
      'thumb/a': await sharp(path.join(dir, '111.png')).resize(150).jpeg({ quality: 60 }).toBuffer(),
      'thumb/b': await sharp(path.join(dir, 'flat', '222.jpg')).resize(150).jpeg({ quality: 60 }).toBuffer(),
      'thumb/c': await picture(3, 150, 150).jpeg({ quality: 60 }).toBuffer()
    };
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  beforeEach(() => {
    matcher = new PictureMatch({ fingerprintUrl: jest.fn(async url => ({ hash: await dhash(thumbs[url]), look: await look(thumbs[url]) })), imageSize: jest.fn() });
  });

  const files = () => [path.join(dir, '111.png'), path.join(dir, 'flat', '222.jpg')];

  test('a larger copy is "bigger", a same-size one "have", another picture nothing', async () => {
    const results = await matcher.matchPosts([
      { id: 'x1', preview: 'thumb/a', width: 1600, height: 2000, fileType: 'jpg' },
      { id: 'bs2', preview: 'thumb/b', width: 1200, height: 1200, fileType: 'jpg' },
      { id: 'x3', preview: 'thumb/c', width: 3000, height: 3000, fileType: 'png' }
    ], files(), dir);
    const by = Object.fromEntries(results.map(r => [r.postId, r]));
    expect(by.x1).toMatchObject({ status: 'bigger', file: '111.png', local: { width: 800, height: 1000 } });
    expect(by.bs2).toMatchObject({ status: 'have', file: path.join('flat', '222.jpg') });
    expect(by.x3).toBeUndefined();
  });

  test('a post\'s own file is not a match, and videos are skipped', async () => {
    const results = await matcher.matchPosts([
      { id: '111', preview: 'thumb/a', width: 1600, height: 2000, fileType: 'png' },
      { id: 'x9', preview: 'thumb/a', width: 1600, height: 2000, fileType: 'mp4' }
    ], files(), dir);
    expect(results).toEqual([]);
  });

  test('another image of the same post is not a copy', async () => {
    const sibling = path.join(dir, 'bs3lwmc5wozrs2e_1.png');
    fs.copyFileSync(path.join(dir, '111.png'), sibling);
    try {
      const results = await matcher.matchPosts([{ id: 'bs3lwmc5wozrs2e_2', preview: 'thumb/a', width: 1600, height: 2000, fileType: 'jpg' }], [sibling], dir);
      expect(results).toEqual([]);
    } finally {
      fs.rmSync(sibling);
    }
  });

  test('another e621 post is another picture, however alike', async () => {
    const other = path.join(dir, '5784317.png');
    fs.copyFileSync(path.join(dir, '111.png'), other);
    try {
      const post = { preview: 'thumb/a', width: 1600, height: 2000, fileType: 'jpg' };
      expect(await matcher.matchPosts([{ ...post, id: 5784318 }], [other], dir)).toEqual([]);
      expect(await matcher.matchPosts([{ ...post, id: 'x1801234567890' }], [other], dir)).toHaveLength(1);
    } finally {
      fs.rmSync(other);
    }
  });

  test('the size is read from the file when the site gives none', async () => {
    matcher.imageSize.mockResolvedValue({ width: 2400, height: 3000, fileSize: 5000000 });
    const [r] = await matcher.matchPosts([{ id: 'pc1', preview: 'thumb/a', original: 'full/a', fileType: 'png' }], files(), dir);
    expect(matcher.imageSize).toHaveBeenCalledWith('full/a');
    expect(r).toMatchObject({ status: 'bigger', remote: { width: 2400, height: 3000 } });
  });

  test('answers are kept: "different" drops the pair, "variant" marks it', async () => {
    const post = { id: 'x1', preview: 'thumb/a', width: 1600, height: 2000, fileType: 'jpg' };
    matcher.recordDecision('x1', '111.png', 'variant', 0);
    expect((await matcher.matchPosts([post], files(), dir))[0].status).toBe('variant');
    matcher.recordDecision('x1', '111.png', 'different', 0);
    expect(await matcher.matchPosts([post], files(), dir)).toEqual([]);
  });

  test('files are fingerprinted once, and again after they change', async () => {
    const file = path.join(dir, '111.png');
    const first = await matcher.fingerprintFile(file);
    expect(await matcher.fingerprintFile(file)).toBe(first);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    expect(await matcher.fingerprintFile(file)).not.toBe(first);
  });
});
