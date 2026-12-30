const fs = require('fs');
const path = require('path');

const RENDERER = path.join(__dirname, '../src/renderer');
const css = fs.readFileSync(path.join(RENDERER, 'styles/themes.css'), 'utf8');
const code = fs.readFileSync(path.join(RENDERER, 'js/app/themes.js'), 'utf8');

function loadThemes() {
  const window = {};
  const document = { documentElement: { dataset: {} } };
  const localStorage = { getItem: () => null, setItem: () => {} };
  new Function('window', 'document', 'localStorage', code)(window, document, localStorage);
  return window.AntlerThemes;
}

const blocks = {};
for (const [, id, body] of css.matchAll(/:root\[data-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)) {
  blocks[id] = Object.fromEntries([...body.matchAll(/([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2]]));
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const { list } = loadThemes();

test('Settings lists exactly the themes the stylesheet has', () => {
  expect(list.map(t => t.id).sort()).toEqual(Object.keys(blocks).sort());
  expect(new Set(list.map(t => t.name)).size).toBe(list.length);
});

describe.each(list.map(t => [t.id, t]))('%s', (id, theme) => {
  const c = blocks[id];

  test('sets every colour the default sets', () => {
    expect(Object.keys(c).sort()).toEqual(Object.keys(blocks.moss).sort());
    expect(c['color-scheme']).toBe(theme.light ? 'light' : 'dark');
  });

  test('is readable', () => {
    const on = name => contrast(c[`--${name}`], c['--bg-primary']);
    expect(on('text-primary')).toBeGreaterThanOrEqual(7);
    expect(on('text-secondary')).toBeGreaterThanOrEqual(4.5);
    for (const name of ['text-tertiary', 'accent-primary', 'success', 'warning', 'error']) {
      expect([name, on(name) >= 4.4]).toEqual([name, true]);
    }
    // Slate keeps its original white-on-blue buttons.
    const button = contrast(c['--accent-primary'], c['--text-on-accent']);
    expect(button).toBeGreaterThanOrEqual(id === 'slate' ? 3.3 : 4.5);
  });
});
