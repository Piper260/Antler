const { groupDatasets, filterFiles, pathFromUrl, fileSizeText } = window.DatasetView;

// Smallest picture width in the grid, remembered between sessions.
const SIZES = { small: 130, medium: 200, large: 320 };
const SIZE_KEY = 'datasetViewer.size';
const TAGS_KEY = 'datasetViewer.showTags';

function remembered(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; it still applies now.
  }
}

const count = (number, word) => `${number.toLocaleString()} ${word}${number === 1 ? '' : 's'}`;

/**
 * Looks through datasets: pick one on the left, scroll its pictures, open
 * one full size with its tags. It only reads; editing is the Tag Editor's.
 */
class DatasetViewerTool extends BaseTool {
  constructor() {
    super({
      name: 'Dataset Viewer',
      id: 'dataset-viewer',
      icon: 'fas fa-images',
      description: 'Look through your datasets',
      version: '1.0.0',
      category: 'LORA Tools'
    });

    this.datasets = [];
    this.dataset = null; // kept when another tool is opened, so coming back shows it again
    this.files = [];
    this.visible = [];
    this.open = -1; // position in `visible` of the picture shown full size
    this.request = 0;
    this.thumbs = new Map();
    this.observer = null;
    this.el = {};
  }

  getTemplate() {
    return `
      <div class="tool-container dv-tool">
        <aside class="dv-side">
          <input type="search" class="form-input" id="dv-find" placeholder="Find a dataset" aria-label="Find a dataset">
          <nav class="dv-list" id="dv-list" aria-label="Datasets"></nav>
        </aside>
        <section class="dv-main">
          <div class="toolbar dv-toolbar" id="dv-toolbar" hidden>
            <h2 class="dv-name" id="dv-name"></h2>
            <span class="toolbar-text" id="dv-count"></span>
            <span class="toolbar-spacer"></span>
            <input type="search" class="form-input dv-search" id="dv-search" placeholder="Search by tag" aria-label="Search by tag" title="Separate several tags with commas">
            <select class="form-select dv-size" id="dv-size" aria-label="Picture size">
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </div>
          <div class="dv-grid" id="dv-grid" hidden></div>
          <div class="empty-state" id="dv-note"><p id="dv-note-text"></p></div>
        </section>

        <div class="dv-view" id="dv-view" role="dialog" aria-modal="true" aria-label="Picture" hidden>
          <div class="dv-view-bar">
            <span class="dv-view-name" id="dv-view-name"></span>
            <span class="toolbar-text" id="dv-view-info"></span>
            <span class="toolbar-spacer"></span>
            <span class="toolbar-text" id="dv-view-position"></span>
            <button class="btn" id="dv-prev" title="Left arrow">Previous</button>
            <button class="btn" id="dv-next" title="Right arrow">Next</button>
            <button class="btn" id="dv-tags-toggle" title="T"></button>
            <button class="btn" id="dv-folder">Show in folder</button>
            <button class="btn" id="dv-close" title="Esc">Close</button>
          </div>
          <div class="dv-view-body">
            <div class="dv-stage" id="dv-stage" tabindex="-1">
              <img id="dv-img" alt="" draggable="false">
              <p class="dv-stage-error" id="dv-img-error" hidden>This picture couldn't be opened.</p>
            </div>
            <div class="dv-tags" id="dv-tags"></div>
          </div>
        </div>
      </div>
    `;
  }

  async initialize(container) {
    this.setRoot(container);
    container.innerHTML = this.getTemplate();
    this.el = this.cacheElements([
      'dv-find', 'dv-list', 'dv-toolbar', 'dv-name', 'dv-count', 'dv-search', 'dv-size', 'dv-grid', 'dv-note', 'dv-note-text',
      'dv-view', 'dv-view-name', 'dv-view-info', 'dv-view-position', 'dv-prev', 'dv-next', 'dv-tags-toggle', 'dv-folder', 'dv-close',
      'dv-stage', 'dv-img', 'dv-img-error', 'dv-tags'
    ]);
    this.setupEvents();
    this.setSize(remembered(SIZE_KEY, 'medium'));
    this.showTags(remembered(TAGS_KEY, 'yes') === 'yes');
    await this.loadDatasets();
  }

  setupEvents() {
    const el = this.el;
    this.on(el.dv_find, 'input', () => this.renderList());
    this.on(el.dv_list, 'click', (event) => {
      const id = event.target.closest('[data-id]')?.dataset.id;
      const dataset = this.datasets.find(entry => entry.id === id);
      if (dataset) this.openDataset(dataset);
    });
    this.on(el.dv_search, 'input', () => {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.renderGrid(), 150);
    });
    this.on(el.dv_size, 'change', () => {
      this.setSize(el.dv_size.value);
      remember(SIZE_KEY, el.dv_size.value);
    });
    this.on(el.dv_grid, 'click', (event) => {
      const cell = event.target.closest('.dv-cell');
      if (cell) this.view(Number(cell.dataset.position));
    });

    // Load errors don't bubble, so they are caught on the way down.
    this.on(el.dv_grid, 'error', (event) => {
      if (event.target.matches('.dv-cell img')) this.markBroken(event.target);
    }, true);

    this.on(el.dv_prev, 'click', () => this.view(this.open - 1));
    this.on(el.dv_next, 'click', () => this.view(this.open + 1));
    this.on(el.dv_close, 'click', () => this.closeView());
    this.on(el.dv_tags_toggle, 'click', () => this.toggleTags());
    this.on(el.dv_folder, 'click', () => this.showInFolder());
    this.on(el.dv_img, 'load', () => this.zoom(false));
    this.on(el.dv_img, 'error', () => {
      if (!el.dv_img.getAttribute('src')) return;
      el.dv_img.hidden = true;
      el.dv_img_error.hidden = false;
    });
    this.setupZoom();
    this.onDocument('keydown', (event) => this.onKeyDown(event));
  }

  onKeyDown(event) {
    if (this.open < 0 || event.ctrlKey || event.altKey || event.metaKey) return;
    const actions = {
      ArrowLeft: () => this.view(this.open - 1),
      ArrowRight: () => this.view(this.open + 1),
      Escape: () => this.closeView(),
      t: () => this.toggleTags()
    };
    const action = actions[event.key] || actions[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    action();
  }

  // ---------------------------------------------------------------- datasets

  async loadDatasets() {
    const request = ++this.request;
    this.showNote('Loading datasets...');
    try {
      const result = await window.electronAPI.tagEditor.getAvailableArtists();
      if (request !== this.request) return;
      if (!result.success) throw new Error(result.error || result.message);
      this.datasets = result.artists || [];
    } catch (error) {
      if (request !== this.request) return;
      console.error('Failed to list datasets:', error);
      this.showNote(`Your datasets couldn't be listed: ${error.message}`);
      return;
    }

    this.renderList();
    const last = this.dataset && this.datasets.find(entry => entry.id === this.dataset.id);
    if (last) {
      await this.openDataset(last);
      return;
    }
    this.dataset = null;
    this.showNote(this.datasets.length
      ? 'Pick a dataset on the left.'
      : 'No datasets yet. Download some posts in Artist Search, or add a folder under Settings > Storage.');
  }

  renderList() {
    const groups = groupDatasets(this.datasets, this.el.dv_find.value);
    const list = document.createDocumentFragment();
    for (const group of groups) {
      const title = document.createElement('h3');
      title.textContent = group.title;
      list.append(title);
      for (const dataset of group.datasets) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dv-item';
        button.dataset.id = dataset.id;
        button.title = dataset.path;
        const name = document.createElement('span');
        name.textContent = dataset.displayName || dataset.name;
        const total = document.createElement('span');
        total.className = 'dv-item-count';
        total.textContent = (dataset.fileCount || 0).toLocaleString();
        button.append(name, total);
        list.append(button);
      }
    }
    if (!groups.length && this.datasets.length) {
      const none = document.createElement('p');
      none.className = 'dv-list-none';
      none.textContent = 'No dataset with that name.';
      list.append(none);
    }
    this.el.dv_list.replaceChildren(list);
    this.markCurrent();
  }

  markCurrent() {
    this.el.dv_list.querySelectorAll('.dv-item').forEach(item => {
      const current = item.dataset.id === this.dataset?.id;
      item.classList.toggle('is-current', current);
      if (current) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
  }

  async openDataset(dataset) {
    const request = ++this.request;
    this.dataset = dataset;
    this.files = [];
    this.markCurrent();
    this.showNote('Loading pictures...');
    try {
      const result = await window.electronAPI.tagEditor.loadArtistFiles(dataset);
      if (request !== this.request) return; // another dataset was picked meanwhile
      if (!result.success) throw new Error(result.error || result.message);
      this.files = result.data.files || [];
    } catch (error) {
      if (request !== this.request) return;
      console.error('Failed to open dataset:', error);
      this.showNote(`This dataset couldn't be opened: ${error.message}`);
      return;
    }
    const el = this.el;
    el.dv_name.textContent = dataset.displayName || dataset.name;
    el.dv_search.value = '';
    el.dv_toolbar.hidden = false;
    this.renderGrid();
  }

  /** Shows a line of text in place of the pictures. */
  showNote(text) {
    const el = this.el;
    el.dv_note_text.textContent = text;
    el.dv_note.hidden = false;
    el.dv_grid.hidden = true;
    el.dv_toolbar.hidden = true;
  }

  // -------------------------------------------------------------------- grid

  renderGrid() {
    const el = this.el;
    this.visible = filterFiles(this.files, el.dv_search.value);
    el.dv_count.textContent = this.visible.length === this.files.length
      ? count(this.files.length, 'picture')
      : `${this.visible.length.toLocaleString()} of ${count(this.files.length, 'picture')}`;

    const cells = document.createDocumentFragment();
    this.visible.forEach((file, position) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'dv-cell';
      cell.dataset.position = position;
      cell.setAttribute('aria-label', file.postId);
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.dataset.full = file.imagePath;
      const thumb = this.thumbs.get(file.imagePath);
      if (thumb) img.src = thumb;
      cell.append(img);
      cells.append(cell);
    });
    el.dv_grid.replaceChildren(cells);
    el.dv_grid.scrollTop = 0;
    el.dv_grid.hidden = this.visible.length === 0;
    el.dv_note.hidden = this.visible.length > 0;
    el.dv_note_text.textContent = this.files.length ? 'No pictures with those tags.' : 'This dataset has no pictures.';
    this.watchThumbs();
  }

  /** Small cached copies are made only for pictures near the visible part. */
  watchThumbs() {
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        this.loadThumb(entry.target);
      }
    }, { root: this.el.dv_grid, rootMargin: '600px 0px' });
    this.el.dv_grid.querySelectorAll('img:not([src])').forEach(img => this.observer.observe(img));
  }

  async loadThumb(img) {
    const full = img.dataset.full;
    let url = full;
    try {
      const result = await window.electronAPI.tagEditor.thumbnail(full);
      if (result?.success) url = result.url;
    } catch {
      // The full picture is shown instead.
    }
    this.thumbs.set(full, url);
    if (img.isConnected) img.src = url;
  }

  /** A damaged file shows its name in the grid instead of a torn-picture icon. */
  markBroken(img) {
    const name = document.createElement('span');
    name.className = 'dv-cell-broken';
    name.textContent = `${img.closest('.dv-cell').getAttribute('aria-label')} can't be opened`;
    img.replaceWith(name);
  }

  setSize(size) {
    const key = SIZES[size] ? size : 'medium';
    this.el.dv_size.value = key;
    this.el.dv_grid.style.setProperty('--dv-cell', `${SIZES[key]}px`);
  }

  // --------------------------------------------------------------- full size

  view(position) {
    const file = this.visible[position];
    if (!file) return;
    const el = this.el;
    this.open = position;
    el.dv_view.hidden = false;
    el.dv_stage.classList.remove('is-zoomed', 'can-zoom');
    el.dv_img.style.width = '';
    el.dv_img.hidden = false;
    el.dv_img_error.hidden = true;
    el.dv_img.src = file.imagePath;

    el.dv_view_name.textContent = file.subFolder ? `${file.subFolder}/${file.postId}` : file.postId;
    el.dv_view_info.textContent = [
      file.width ? `${file.width} × ${file.height}` : '',
      String(file.fileType || '').toUpperCase(),
      fileSizeText(file.fileSize)
    ].filter(Boolean).join(', ');
    el.dv_view_position.textContent = `${(position + 1).toLocaleString()} of ${this.visible.length.toLocaleString()}`;
    el.dv_prev.disabled = position === 0;
    el.dv_next.disabled = position === this.visible.length - 1;
    el.dv_tags.textContent = file.tags.length ? file.tags.join(', ') : 'No tags saved for this picture.';
    el.dv_tags.classList.toggle('is-empty', !file.tags.length);
    el.dv_tags.scrollTop = 0;
    if (!el.dv_view.contains(document.activeElement) || document.activeElement.disabled) el.dv_stage.focus();

    // The next one is read ahead, so stepping through doesn't wait.
    const next = this.visible[position + 1];
    if (next) {
      this.ahead = new Image();
      this.ahead.src = next.imagePath;
    }
  }

  closeView() {
    if (this.open < 0) return;
    const cell = this.el.dv_grid.children[this.open];
    this.open = -1;
    this.ahead = null;
    this.el.dv_view.hidden = true;
    this.el.dv_img.removeAttribute('src');
    cell?.scrollIntoView({ block: 'nearest' });
    cell?.focus({ preventScroll: true });
  }

  showTags(show) {
    this.tagsShown = show;
    this.el.dv_tags.hidden = !show;
    this.el.dv_tags_toggle.textContent = show ? 'Hide tags' : 'Show tags';
  }

  toggleTags() {
    this.showTags(!this.tagsShown);
    remember(TAGS_KEY, this.tagsShown ? 'yes' : 'no');
    this.zoom(false);
  }

  async showInFolder() {
    const file = this.visible[this.open];
    if (!file) return;
    const result = await window.electronAPI.utils.showInFolder(pathFromUrl(file.imagePath));
    if (!result?.success) this.showToast(result?.message || 'The folder could not be opened', 'error');
  }

  /** Click for actual size at that point, drag to move around, click again to fit. */
  setupZoom() {
    const { dv_stage: stage, dv_img: img } = this.el;
    let drag = null;
    this.on(stage, 'pointerdown', (event) => {
      if (event.button !== 0 || event.target !== img) return;
      drag = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop, moved: false };
      stage.setPointerCapture(event.pointerId);
    });
    this.on(stage, 'pointermove', (event) => {
      if (!drag) return;
      const x = event.clientX - drag.x;
      const y = event.clientY - drag.y;
      if (Math.hypot(x, y) > 4) drag.moved = true;
      if (!drag.moved) return;
      stage.scrollLeft = drag.left - x;
      stage.scrollTop = drag.top - y;
    });
    this.on(stage, 'pointerup', (event) => {
      if (drag && !drag.moved) this.zoom(!stage.classList.contains('is-zoomed'), event);
      drag = null;
    });
    this.on(stage, 'pointercancel', () => { drag = null; });
  }

  zoom(on, point = null) {
    const { dv_stage: stage, dv_img: img } = this.el;
    const before = img.getBoundingClientRect();
    if (!stage.classList.contains('is-zoomed')) {
      stage.classList.toggle('can-zoom', img.naturalWidth > before.width + 1);
    }
    const zoomed = on && stage.classList.contains('can-zoom');
    stage.classList.toggle('is-zoomed', zoomed);
    img.style.width = zoomed ? `${img.naturalWidth}px` : '';
    if (!zoomed) {
      stage.classList.toggle('can-zoom', img.naturalWidth > img.getBoundingClientRect().width + 1);
      return;
    }
    if (!point) return;
    // Keep the clicked spot under the pointer.
    const after = img.getBoundingClientRect();
    stage.scrollLeft += after.left + (point.clientX - before.left) / before.width * after.width - point.clientX;
    stage.scrollTop += after.top + (point.clientY - before.top) / before.height * after.height - point.clientY;
  }

  destroy() {
    this.request++;
    clearTimeout(this.searchTimer);
    this.observer?.disconnect();
    this.observer = null;
    this.ahead = null;
    this.open = -1;
    this.files = [];
    this.visible = [];
    // An edited picture gets a new small copy, so ask again next time.
    this.thumbs.clear();
    super.destroy();
  }
}

window.DatasetViewerTool = DatasetViewerTool;
export default DatasetViewerTool;
