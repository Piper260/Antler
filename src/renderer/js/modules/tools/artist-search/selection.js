import { safeParseInt } from '../../../utils/parsers.js';

// Selecting posts: one by one, a range, or many from the Select menu, which
// works on the posts the filter shows. Mixed into ArtistSearchTool.
export default class ArtistSearchSelection {
/**
 * Toggle post selection
 */
togglePostSelection(postId) {
  if (this.selectedPosts.has(postId)) {
    this.selectedPosts.delete(postId);
  } else {
    this.selectedPosts.add(postId);
  }
  this.lastSelectedId = postId;

  this.updatePostSelectionUI(postId);
  this.updateSelectionUI();
}

/** Shift+click: everything shown between the last post clicked and this one. */
selectRange(postId) {
  const shown = this.shownPosts();
  const from = shown.findIndex(post => post.id === this.lastSelectedId);
  const to = shown.findIndex(post => post.id === postId);
  if (from < 0 || to < 0) {
    this.togglePostSelection(postId);
    return;
  }
  this.addToSelection(shown.slice(Math.min(from, to), Math.max(from, to) + 1));
  this.lastSelectedId = postId;
}

/**
 * Update selection UI for a specific post
 */
updatePostSelectionUI(postId) {
  const postElement = document.querySelector(`[data-post-id="${CSS.escape(String(postId))}"]`);
  postElement?.classList.toggle('selected', this.selectedPosts.has(postId));
}

/** Marks every card again after the selection changed as a whole. */
updateAllSelectionUI() {
  const selected = new Set([...this.selectedPosts].map(String));
  for (const card of this.elements.posts_grid_content?.children || []) {
    card.classList.toggle('selected', selected.has(card.dataset.postId));
  }
  this.updateSelectionUI();
}

/** The download bar: there while something is selected. */
updateSelectionUI() {
  const count = this.selectedPosts.size;
  if (this.elements.download_bar) this.elements.download_bar.style.display = count ? '' : 'none';
  if (!count) return;
  // Posts selected under another filter are still downloaded, so say so.
  const hidden = this.labelFilter === 'all' ? 0 : count - this.shownPosts().filter(post => this.selectedPosts.has(post.id)).length;
  if (this.elements.selected_count_text) {
    this.elements.selected_count_text.textContent = `${count.toLocaleString()} selected${hidden ? `, ${hidden.toLocaleString()} not shown` : ''}`;
  }
  if (this.elements.download_selected_text) this.elements.download_selected_text.textContent = `Download ${count.toLocaleString()}`;
}

addToSelection(posts) {
  for (const post of posts) this.selectedPosts.add(post.id);
  this.updateAllSelectionUI();
}

/** Selects every post shown. */
selectAllPosts() {
  this.addToSelection(this.shownPosts());
}

/** Swaps selected and not selected among the posts shown. */
invertSelection() {
  for (const post of this.shownPosts()) {
    if (!this.selectedPosts.delete(post.id)) this.selectedPosts.add(post.id);
  }
  this.updateAllSelectionUI();
}

/**
 * Select the N posts shown with the highest training scores (videos and
 * other excluded posts are never picked). Replaces the current selection.
 */
selectTopPosts() {
  const count = safeParseInt(this.elements.top_n_input?.value, 0);
  if (count < 1) {
    this.showToast('Enter how many posts to select', 'warning');
    return;
  }

  const top = this.shownPosts()
    .filter(post => post.training && !post.training.excluded)
    .sort((a, b) => b.training.score - a.training.score)
    .slice(0, count);

  if (!top.length) {
    this.showToast('No scored posts here', 'warning');
    return;
  }

  this.selectedPosts.clear();
  this.addToSelection(top);
  const lowest = top[top.length - 1].training.score;
  this.showToast(`Selected top ${top.length} post${top.length !== 1 ? 's' : ''} (score ${lowest}+)`, 'success');
}

deselectAllPosts() {
  this.selectedPosts.clear();
  this.updateAllSelectionUI();
}
}
