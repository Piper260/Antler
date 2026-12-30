const { labelOf, FILTERS } = require('../src/renderer/js/utils/postLabels');

describe('labelOf', () => {
  const post = { id: 1 };
  const upgraded = { id: 1, upgrade: { applied: true } };

  test.each([
    ['not in the folder', post, {}, 'new'],
    ['found by its id', post, { downloaded: true }, 'folder'],
    ['found by picture', post, { match: { status: 'have' } }, 'folder'],
    ['larger than the folder\'s copy', post, { match: { status: 'bigger' } }, 'larger'],
    ['not in the folder, downloading a larger copy than e621\'s', upgraded, {}, 'new'],
    ['a larger copy on another site of a file in the folder', upgraded, { downloaded: true }, 'larger'],
    ['that larger copy downloaded', { id: 1, upgrade: { applied: true, saved: true } }, { downloaded: true }, 'folder'],
    ['an unsure match with the folder', post, { match: { status: 'ask' } }, 'check'],
    ['an unsure match, downloaded since', post, { match: { status: 'ask' }, downloaded: true }, 'folder'],
    ['maybe a copy of another picture', { id: 1, maybe: {} }, {}, 'check'],
    ['maybe a copy of another picture, but in the folder', { id: 1, maybe: {} }, { downloaded: true }, 'folder'],
    ['found by picture, as large as the largest copy', upgraded, { downloaded: true, match: { status: 'have' } }, 'folder'],
    ['an edited version of a file', post, { match: { status: 'variant' } }, 'variant']
  ])('%s', (_, item, known, label) => {
    expect(labelOf(item, known)).toBe(label);
    expect(FILTERS.map(f => f.id)).toContain(label);
  });
});
