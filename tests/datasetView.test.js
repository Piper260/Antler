const { groupDatasets, filterFiles, pathFromUrl, fileSizeText } = require('../src/renderer/js/utils/datasetView');

describe('groupDatasets', () => {
  const datasets = [
    { name: 'twang', type: 'artist' },
    { name: 'Nick_Wilde', type: 'character' },
    { name: 'hale.', type: 'artist' },
    { name: 'old stuff', type: 'legacy' }
  ];

  test('groups by kind, sorted by name', () => {
    expect(groupDatasets(datasets).map(group => [group.title, group.datasets.map(entry => entry.name)])).toEqual([
      ['Artists', ['hale.', 'twang']],
      ['Characters', ['Nick_Wilde']],
      ['Other folders', ['old stuff']]
    ]);
  });

  test('finds by part of the name, whatever the case or underscores', () => {
    const groups = groupDatasets(datasets, 'nick wil');
    expect(groups).toHaveLength(1);
    expect(groups[0].datasets[0].name).toBe('Nick_Wilde');
    expect(groupDatasets(datasets, 'nobody')).toEqual([]);
  });
});

describe('filterFiles', () => {
  const files = [
    { postId: '100', tags: ['solo', 'full body'] },
    { postId: '200', tags: ['solo'] },
    { postId: '300', tags: [] }
  ];
  const ids = (query) => filterFiles(files, query).map(file => file.postId);

  test('every part has to match', () => {
    expect(ids('solo')).toEqual(['100', '200']);
    expect(ids('Solo, full_body')).toEqual(['100']);
    expect(ids('solo, 200')).toEqual(['200']);
  });

  test('an empty search, or only commas, shows everything', () => {
    expect(ids('')).toHaveLength(3);
    expect(ids(' , ')).toHaveLength(3);
  });
});

describe('pathFromUrl', () => {
  test('Windows, network and Linux paths', () => {
    expect(pathFromUrl('file:///F:/Sets/artists_a%20%23b/100%25.png')).toBe('F:\\Sets\\artists_a #b\\100%.png');
    expect(pathFromUrl('file://nas/sets/a.png')).toBe('\\\\nas\\sets\\a.png');
    expect(pathFromUrl('file:///home/me/a.png')).toBe('/home/me/a.png');
  });
});

test('fileSizeText', () => {
  expect(fileSizeText(0)).toBe('');
  expect(fileSizeText(100)).toBe('1 KB');
  expect(fileSizeText(1536 * 1024)).toBe('1.5 MB');
});
