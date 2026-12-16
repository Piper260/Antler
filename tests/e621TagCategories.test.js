const fs = require('fs');
const os = require('os');
const path = require('path');
const { E621TagCategories, parseCsvLine, buildIndex, findInIndex } = require('../src/main/services/e621TagCategories');

const DAY = 24 * 60 * 60 * 1000;
const CSV = [
  'id,name,category,post_count,created_at,updated_at,is_locked',
  '1,canine,5,1700000,x,x,f',
  '2,pngx,1,476,x,x,f',
  '3,solo,0,900000,x,x,f',
  '4,unused_tag,4,0,x,x,f',
  '5,"quoted, name",4,3,x,x,f',
  '6,a,0,5,x,x,f',
  '7,ab,3,5,x,x,f'
];
async function* lines(list) { for (const line of list) yield line; }

describe('tag export index', () => {
  test('reads quoted CSV fields', () => {
    expect(parseCsvLine('5,"a, ""b""",4')).toEqual(['5', 'a, "b"', '4']);
  });

  test('finds every tag that is on a post, and nothing else', async () => {
    const index = await buildIndex(lines(CSV));
    expect(findInIndex(index, 'canine')).toBe(5);
    expect(findInIndex(index, 'pngx')).toBe(1);
    expect(findInIndex(index, 'solo')).toBe(0);
    expect(findInIndex(index, 'a')).toBe(0);
    expect(findInIndex(index, 'ab')).toBe(3);
    expect(findInIndex(index, 'quoted, name')).toBe(4);
    expect(findInIndex(index, 'unused_tag')).toBeUndefined();
    expect(findInIndex(index, 'png')).toBeUndefined();
    expect(findInIndex(index, 'zzz')).toBeUndefined();
    expect(findInIndex('', 'a')).toBeUndefined();
  });
});

describe('E621TagCategories', () => {
  let dir;
  let now;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-tags-'));
    now = 1e12;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = (lookup, exportLines = async () => { throw new Error('offline'); }) => {
    const s = new E621TagCategories({ dir, lookup, exportLines, now: () => now });
    s.save = () => {};
    return s;
  };

  test('looks unknown tags up once, then remembers them', async () => {
    const lookup = jest.fn(async () => [{ name: 'pngx', category: 1 }]);
    const s = store(lookup);
    const first = await s.categoriesFor(['pngx', 'mystery']);
    expect(first.get('pngx')).toBe(1);
    expect(first.get('mystery')).toBe(0);
    await s.categoriesFor(['pngx', 'mystery']);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  test('asks again about a tag e621 did not know after a day, a known one after a month', async () => {
    const lookup = jest.fn(async (names) => (names.includes('pngx') ? [{ name: 'pngx', category: 1 }] : []));
    const s = store(lookup);
    await s.categoriesFor(['pngx', 'new_artist']);
    now += 2 * DAY;
    lookup.mockImplementation(async () => [{ name: 'new_artist', category: 1 }]);
    const later = await s.categoriesFor(['pngx', 'new_artist']);
    expect(lookup).toHaveBeenLastCalledWith(['new_artist']);
    expect(later.get('new_artist')).toBe(1);
    now += 31 * DAY;
    await s.categoriesFor(['pngx']);
    expect(lookup).toHaveBeenLastCalledWith(['pngx']);
  });

  test('keeps an old answer when e621 cannot be reached', async () => {
    const lookup = jest.fn(async () => [{ name: 'pngx', category: 1 }]);
    const s = store(lookup);
    await s.categoriesFor(['pngx']);
    now += 40 * DAY;
    lookup.mockRejectedValue(new Error('offline'));
    expect((await s.categoriesFor(['pngx'])).get('pngx')).toBe(1);
  });

  test('fetches the export when many tags are unknown, then stops asking', async () => {
    const many = Array.from({ length: 150 }, (_, i) => `tag_${i}`);
    const csv = [CSV[0], ...many.map((name, i) => `${i},${name},4,2,x,x,f`)];
    const lookup = jest.fn(async () => []);
    const s = store(lookup, async () => lines(csv));
    await s.categoriesFor(many);
    await s.exporting;
    expect(lookup).toHaveBeenCalledTimes(2); // 150 names, 100 a request
    expect(fs.existsSync(path.join(dir, 'e621-tag-export.txt'))).toBe(true);
    const again = await s.categoriesFor([...many, 'made_since']);
    expect(again.get('tag_7')).toBe(4);
    expect(lookup).toHaveBeenLastCalledWith(['made_since']);

    // A new run reads the saved export.
    const fresh = store(lookup);
    expect((await fresh.categoriesFor(['tag_3'])).get('tag_3')).toBe(4);
  });

  test('reads what 1.11 saved, asking again about its zeros', async () => {
    fs.writeFileSync(path.join(dir, 'e621-tag-categories.json'), JSON.stringify({ pngx: 1, was_unknown: 0 }));
    const lookup = jest.fn(async () => []);
    const result = await store(lookup).categoriesFor(['pngx', 'was_unknown']);
    expect(result.get('pngx')).toBe(1);
    expect(lookup).toHaveBeenCalledWith(['was_unknown']);
  });
});
