const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('electron', () => ({ app: { getPath: () => require('os').tmpdir(), getVersion: () => '0' }, ipcMain: { handle: () => {} } }));

const { buildTools } = require('../src/main/mcp/tools');
const { internals: { editTags, pick, strongestBox } } = require('../src/main/mcp/tools/datasets');
const { ALLOWED, recordHandlers, HandlerCaller } = require('../src/main/mcp/handlers');
const { check } = require('../src/main/mcp/schema');
const { Files } = require('../src/main/mcp/files');
const { Jobs } = require('../src/main/mcp/jobs');
const guide = require('../src/main/mcp/guide');

const tools = buildTools();
const byName = new Map(tools.map(tool => [tool.name, tool]));
const guideText = guide.topicNames().filter(topic => topic !== 'tools').map(topic => guide.read(topic, byName)).join('\n');

describe('tool definitions', () => {
  test('complete, and no name twice', () => {
    expect(byName.size).toBe(tools.length);
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z0-9_]{3,40}$/);
      expect(tool.description.length).toBeGreaterThan(40);
      expect(['read', 'write', 'replace']).toContain(tool.effect);
      expect(tool.input.type).toBe('object');
      for (const name of tool.input.required || []) expect(tool.input.properties).toHaveProperty(name);
    }
  });

  test('tools only use channels they may', () => {
    const folder = path.join(__dirname, '../src/main/mcp/tools');
    for (const file of fs.readdirSync(folder)) {
      const code = fs.readFileSync(path.join(folder, file), 'utf8');
      for (const [, channel] of code.matchAll(/(?:call|run)\('([a-z0-9-]+:[a-z0-9-]+)'/g)) expect([file, channel, ALLOWED.has(channel)]).toEqual([file, channel, true]);
    }
  });

  test('every channel exists in the app', () => {
    const read = (folder) => fs.readdirSync(folder).map(name => fs.readFileSync(path.join(folder, name), 'utf8')).join('\n');
    const main = read(path.join(__dirname, '../src/main/ipc')) + fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
    for (const channel of ALLOWED) expect([channel, main.includes(`'${channel}'`)]).toEqual([channel, true]);
  });

  test('logins, settings, updates and deleting stay out of reach', () => {
    for (const channel of ALLOWED) expect(channel).not.toMatch(/^(settings|mcp|window):|credentials(?!-status)|login|sign-?in|sign-?out|password|delete|install|reset|clear/);
  });
});

describe('the guide', () => {
  test('mentions every tool', () => {
    const families = [...guideText.matchAll(/`([a-z]+_)\*`/g)].map(match => match[1]);
    const missing = tools.map(t => t.name).filter(name => !guideText.includes(name) && !families.some(family => name.startsWith(family)));
    expect(missing).toEqual([]);
  });

  test('names no tool that does not exist', () => {
    const prefixes = [...new Set(tools.map(tool => tool.name.split('_')[0]))].join('|');
    const named = new Set([...guideText.matchAll(new RegExp(`\`((?:${prefixes})_[a-z_]+)[\` {]`, 'g'))].map(match => match[1]));
    const argument = new Set(tools.flatMap(tool => Object.keys(tool.input.properties)));
    expect([...named].filter(name => !byName.has(name) && !argument.has(name) && !/^(job_id|post_id|image_size)$/.test(name))).toEqual([]);
  });

  test('its example calls are valid', () => {
    let examples = 0;
    for (const [, name, json] of guideText.matchAll(/`([a-z0-9_]+) (\{.*?\})`/g)) {
      if (json.includes('...')) continue;
      expect(() => check(byName.get(name).input, JSON.parse(json))).not.toThrow();
      examples++;
    }
    expect(examples).toBeGreaterThan(15);
  });

  test('every topic is a resource', () => {
    for (const { uri } of guide.resources()) expect(guide.readResource(uri, byName).text.length).toBeGreaterThan(200);
    expect(guide.readResource('antler://guide/../../package', byName)).toBeNull();
  });
});

describe('arguments', () => {
  const { input } = byName.get('search_posts');
  test('defaults are filled in and mistakes explained', () => {
    expect(check(input, { name: 'pngx' })).toMatchObject({ name: 'pngx', site: 'e621', page: 1, limit: 50 });
    expect(() => check(input, {})).toThrow(/name/);
    expect(() => check(input, { name: 'pngx', site: 'e62' })).toThrow(/e621/);
    expect(() => check(input, { name: 'pngx', artist: 'x' })).toThrow(/artist/);
  });

  test('post ids may come as numbers', () => {
    expect(check(byName.get('post_details').input, { ids: [123] }).ids).toEqual(['123']);
  });
});

describe('handlers', () => {
  test('only allowed channels run, and failures throw', async () => {
    const ipcMain = { handle: () => {} };
    const handlers = recordHandlers(ipcMain);
    ipcMain.handle('settings:get-all', () => 'secret');
    ipcMain.handle('utils:scan-video-folder', (event, value) => {
      event.sender.send('progress', 1);
      return value ? { success: true, value } : { success: false, message: 'No', error: 'reason' };
    });
    const caller = new HandlerCaller(handlers);
    const sent = [];
    await expect(caller.run('settings:get-all')).rejects.toThrow(/Not available/);
    await expect(caller.run('utils:scan-video-folder', [2], { onSend: (...args) => sent.push(args) })).resolves.toMatchObject({ value: 2 });
    await expect(caller.run('utils:scan-video-folder', [0])).rejects.toThrow('No: reason');
    expect(sent).toEqual([['progress', 1]]);
  });
});

describe('files', () => {
  let root;
  let files;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'antler-mcp-'));
    const library = path.join(root, 'library');
    fs.mkdirSync(path.join(library, 'artists_pngx'), { recursive: true });
    fs.mkdirSync(path.join(root, 'library-two'));
    fs.writeFileSync(path.join(library, 'artists_pngx', '1.png'), 'x');
    fs.writeFileSync(path.join(root, 'library-two', 'private.png'), 'x');
    const settings = { storage: { libraries: [{ id: 'a', name: 'Main', path: library }], defaultLibrary: 'a' }, mcp: { folders: [] } };
    files = new Files({ getLibraries: () => ({ libraries: settings.storage.libraries, defaultId: 'a' }), getSetting: key => key.split('.').reduce((value, part) => value?.[part], settings), getSettings: () => settings, settings });
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('a dataset by name, and its images', async () => {
    const dataset = files.dataset('pngx');
    expect(dataset).toMatchObject({ name: 'pngx', type: 'artist' });
    expect(await files.images({ dataset: 'artists_pngx', images: ['1.png'] })).toEqual([path.join(dataset.path, '1.png')]);
    expect(() => files.dataset('nobody')).toThrow(/nobody/);
  });

  test('nothing outside the shared folders', async () => {
    const outside = path.join(root, 'library-two', 'private.png');
    expect(() => files.path(outside)).toThrow(/outside/);
    expect(() => files.path(path.join(root, 'library', '..', 'library-two', 'private.png'))).toThrow(/outside/);
    await expect(files.images({ dataset: 'pngx', images: ['../../library-two/private.png'] })).rejects.toThrow();
    await expect(files.images({ images: [outside] })).rejects.toThrow(/outside/);
  });

  test('a link leading out is refused', () => {
    const link = path.join(root, 'library', 'link');
    fs.symlinkSync(path.join(root, 'library-two'), link, 'junction');
    expect(() => files.path(path.join(link, 'private.png'))).toThrow(/outside/);
  });
});

describe('jobs', () => {
  test('progress, result, one at a time, and stopping', async () => {
    const jobs = new Jobs();
    let release;
    const first = jobs.start({ tool: 't', title: 'First', lock: 'gpu' }, async ({ progress }) => {
      progress({ done: 1, total: 2 });
      await new Promise((resolve) => { release = resolve; });
      return { ok: 1 };
    });
    await new Promise(resolve => setImmediate(resolve));
    expect(await jobs.status(first.id)).toMatchObject({ state: 'running', done: 1, total: 2 });
    expect(() => jobs.start({ tool: 't', title: 'Second', lock: 'gpu' }, async () => {})).toThrow(/job-1/);
    release();
    expect(await jobs.status(first.id, 5)).toMatchObject({ state: 'done', result: { ok: 1 } });

    const stopped = jest.fn();
    const second = jobs.start({ tool: 't', title: 'Second', lock: 'gpu', cancel: stopped }, ({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve({ some: 1 }))));
    await new Promise(resolve => setImmediate(resolve));
    jobs.cancel(second.id);
    expect(await jobs.status(second.id, 5)).toMatchObject({ state: 'cancelled' });
    expect(stopped).toHaveBeenCalled();

    const never = jest.fn();
    const third = jobs.start({ tool: 't', title: 'Third' }, never);
    jobs.cancel(third.id);
    expect(await jobs.status(third.id, 5)).toMatchObject({ state: 'cancelled' });
    expect(never).not.toHaveBeenCalled();
    expect(() => jobs.require('job-9')).toThrow(/job-9/);
  });
});

describe('editing tags', () => {
  test('removes, replaces and adds in one go', () => {
    const tags = ['Hi_Res', 'grey fur', 'solo', 'gray fur'];
    expect(editTags(tags, { remove: ['hi res'], replace: [{ from: 'grey_fur', to: 'gray fur' }], add: ['pngx style', 'solo'], add_at: 'start' })).toEqual(['pngx style', 'gray fur', 'solo']);
  });

  test('filters', () => {
    const files = [{ file: '1.png', tags: ['solo', 'wolf'] }, { file: path.join('sketch', '2.png'), tags: [] }];
    expect(pick(files, { has_tags: ['Solo'], lacks_tags: ['fox'] })).toEqual([files[0]]);
    expect(pick(files, { uncaptioned: true })).toEqual([files[1]]);
    expect(pick(files, { images: ['sketch/2.png'] })).toEqual([files[1]]);
  });

  test('a heatmap becomes a box', () => {
    // A block of cells that agree wins over a single stronger one.
    const [rows, cols] = [10, 10];
    const values = new Array(rows * cols).fill(0);
    for (let y = 2; y < 6; y++) for (let x = 3; x < 7; x++) values[y * cols + x] = 1;
    values[99] = 1.2;
    expect(strongestBox(values, { rows, cols }, { width: 1000, height: 500 })).toEqual({ x: 300, y: 100, w: 400, h: 200 });
    expect(strongestBox([0, 0], { rows: 1, cols: 2 }, { width: 10, height: 10 })).toBeNull();
  });
});
