/**
 * What the Dataset Viewer shows: the dataset list in groups, the images a
 * tag search leaves, and small helpers for the full-size view.
 */
(function (root) {
  const GROUPS = [
    { type: 'artist', title: 'Artists' },
    { type: 'character', title: 'Characters' },
    { type: 'other', title: 'Other folders' }
  ];

  const nameOf = (dataset) => dataset.displayName || dataset.name || '';
  const plain = (text) => String(text).toLowerCase().replace(/_/g, ' ').trim();

  /** Datasets whose name contains `query`, by kind and then by name; empty groups are left out. */
  function groupDatasets(datasets, query = '') {
    const wanted = plain(query);
    const groups = GROUPS.map(group => ({ ...group, datasets: [] }));
    for (const dataset of datasets) {
      if (wanted && !plain(nameOf(dataset)).includes(wanted)) continue;
      const group = groups.find(entry => entry.type === dataset.type) || groups[groups.length - 1];
      group.datasets.push(dataset);
    }
    for (const group of groups) {
      group.datasets.sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true }));
    }
    return groups.filter(group => group.datasets.length > 0);
  }

  /**
   * Images that have every comma-separated part of `query` in one of their
   * tags or in their file name.
   */
  function filterFiles(files, query = '') {
    const parts = String(query).split(',').map(plain).filter(Boolean);
    if (!parts.length) return files;
    return files.filter(file => {
      const words = [...file.tags, file.postId].map(plain);
      return parts.every(part => words.some(word => word.includes(part)));
    });
  }

  /** A file: address as a path on this computer. */
  function pathFromUrl(url) {
    const { hostname, pathname } = new URL(url);
    const decoded = decodeURIComponent(pathname);
    if (hostname) return `\\\\${hostname}${decoded.replace(/\//g, '\\')}`;
    return /^\/[a-z]:/i.test(decoded) ? decoded.slice(1).replace(/\//g, '\\') : decoded;
  }

  /** 1536000 -> "1.5 MB" */
  function fileSizeText(bytes) {
    if (!(bytes > 0)) return '';
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  const api = { groupDatasets, filterFiles, pathFromUrl, fileSizeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DatasetView = api;
})(typeof window !== 'undefined' ? window : globalThis);
