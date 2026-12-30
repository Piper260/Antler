// The filters above the results (All, New, Larger, Check, Variant, In folder),
// with counts. What each label means is in utils/postLabels.js. Also the
// Select and Filters menus beside them. Mixed into ArtistSearchTool.

export default class ArtistSearchLabels {
labelOf(post) {
  return window.PostLabels.labelOf(post, {
    match: this.matchResults?.get(post.id),
    downloaded: this.downloadedPosts.has(post.id)
  });
}

/** The posts the current filter shows, in their order on screen. */
shownPosts() {
  if (this.labelFilter === 'all') return this.currentPosts;
  return this.currentPosts.filter(post => this.labelOf(post) === this.labelFilter);
}

/** Something about the posts changed. Many changes in a row are counted once. */
labelsChanged() {
  if (this.labelsTimer) return;
  this.labelsTimer = setTimeout(() => this.renderLabels(), 50);
}

/** Counts the posts, draws the filters, and hides the cards not asked for. */
renderLabels() {
  clearTimeout(this.labelsTimer);
  this.labelsTimer = null;
  const bar = this.elements.label_filters;
  if (!bar) return;
  if (!bar.children.length) {
    bar.innerHTML = window.PostLabels.FILTERS.map(f =>
      `<button type="button" class="label-filter" data-label="${f.id}" title="${this.escapeHtml(f.title)}">${f.text}<span class="label-filter-count"></span></button>`).join('');
    bar.querySelectorAll('.label-filter').forEach(btn => this.on(btn, 'click', () => this.setLabelFilter(btn.dataset.label)));
  }

  const known = this.folderKnown();
  if (!known) this.labelFilter = 'all'; // nothing to compare with yet
  const labels = new Map(this.currentPosts.map(post => [String(post.id), this.labelOf(post)]));
  const counts = { all: labels.size };
  for (const label of labels.values()) counts[label] = (counts[label] || 0) + 1;

  for (const btn of bar.children) {
    const { label } = btn.dataset;
    const active = label === this.labelFilter;
    const count = counts[label] || 0;
    btn.hidden = !active && label !== 'all' && (!known || !count);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.querySelector('.label-filter-count').textContent = count.toLocaleString();
  }

  for (const card of this.elements.posts_grid_content?.children || []) {
    card.classList.toggle('filtered-out', this.labelFilter !== 'all' && labels.get(card.dataset.postId) !== this.labelFilter);
  }
  const filter = window.PostLabels.FILTERS.find(f => f.id === this.labelFilter);
  this.elements.no_label_posts.style.display = this.labelFilter !== 'all' && !counts[this.labelFilter] ? '' : 'none';
  this.elements.no_label_posts.textContent = `No posts left under ${filter.text}.`;

  // Posts still being compared count as new until they are done.
  const pending = this.matchPending?.size ? this.currentPosts.filter(post => this.matchPending.has(post.id)).length : 0;
  this.elements.comparing_text.textContent = pending ? `Comparing ${pending.toLocaleString()} with your folder` : '';
  this.elements.review_btn.style.display = this.labelFilter === 'check' && counts.check ? '' : 'none';
  this.updateSelectionUI();
}

setLabelFilter(id) {
  if (this.labelFilter === id) return;
  this.labelFilter = id;
  this.lastSelectedId = null;
  this.renderLabels();
  if (this.elements.posts_container) this.elements.posts_container.scrollTop = 0;
}

/* ---------- Menus ---------- */

setupMenus() {
  for (const button of [this.elements.select_menu_btn, this.elements.filters_menu_btn]) {
    const menu = button.nextElementSibling;
    this.on(button, 'click', () => {
      const open = menu.hidden;
      this.closeMenus();
      if (!open) return;
      if (button === this.elements.select_menu_btn) this.renderSelectMenu();
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      menu.querySelector('select, input, button:not([hidden])')?.focus();
    });
    this.on(menu, 'keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.closeMenus();
      button.focus();
    });
  }
  this.on(this.elements.select_menu, 'click', (e) => {
    const action = e.target.closest('[data-select]')?.dataset.select;
    if (!action) return;
    this.closeMenus();
    this.selectFromMenu(action);
  });
  this.onDocument('click', (e) => {
    if (!e.target.closest('.toolbar-menu-wrap')) this.closeMenus();
  });
}

closeMenus() {
  for (const button of [this.elements.select_menu_btn, this.elements.filters_menu_btn]) {
    if (!button) continue;
    button.nextElementSibling.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
}

/** Offers only what there is to select. */
renderSelectMenu() {
  const menu = this.elements.select_menu;
  const count = (test) => this.currentPosts.filter(test).length;
  const show = (action, n) => {
    const item = menu.querySelector(`[data-select="${action}"]`);
    item.hidden = !n;
    item.querySelector('span').textContent = n.toLocaleString();
  };
  show('shown', this.shownPosts().length);
  show('wanted', this.labelFilter === 'all' && this.folderKnown() ? count(post => this.isWanted(post)) : 0);
  show('elsewhere', this.isAllTab() ? count(post => post.source !== 'e621') : 0);
}

/** Worth downloading: not in the folder, or larger than what is there. */
isWanted(post) {
  return ['new', 'larger'].includes(this.labelOf(post));
}

selectFromMenu(action) {
  if (action === 'shown') this.selectAllPosts();
  else if (action === 'wanted') this.addToSelection(this.currentPosts.filter(post => this.isWanted(post)));
  else if (action === 'elsewhere') this.addToSelection(this.currentPosts.filter(post => post.source !== 'e621'));
  else if (action === 'invert') this.invertSelection();
  else if (action === 'top') this.selectTopPosts();
}

/** The Filters button says how many are set, since the menu hides them. */
renderFiltersButton() {
  const { rating, minScore } = this.searchFilters;
  const set = [rating, minScore, this.currentTagFilter].filter(Boolean).length;
  if (this.elements.filters_menu_btn) this.elements.filters_menu_btn.textContent = set ? `Filters (${set})` : 'Filters';
}

/** Takes every search filter off and searches again. */
removeFilters() {
  if (this.elements.rating_filter) this.elements.rating_filter.value = '';
  if (this.elements.min_score_filter) this.elements.min_score_filter.value = '';
  this.setTagFilter('');
  this.applyFilters();
}
}
