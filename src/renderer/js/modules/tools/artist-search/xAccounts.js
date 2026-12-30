// An X profile being indexed: results that keep arriving, and their progress
// bar. Mixed into ArtistSearchTool.
export default class ArtistSearchXAccounts {
/* ---------- Live indexing ---------- */

/** Follows the X job a search started: appends posts as they come, shows progress. */
watchXIndex(result) {
  this.xIndexKey = result.key;
  if (!this.offXProgress) {
    this.offXProgress = window.electronAPI.x.onIndexProgress((p) => this.onXProgress(p));
  }
  const p = result.progress || {};
  if (result.indexing) {
    this.xProcess?.finish({ message: 'Replaced', warning: true });
    this.xProcess = this.app?.startProcess?.({ toolId: this.id, label: `Indexing X: @${p.handle || this.currentArtist}`, total: p.total || 0 }) || null;
  }
  this.renderXIndex(p);
}

onXProgress(p) {
  if (!p || p.key !== this.xIndexKey) return;
  const elsewhere = this.source !== 'x' ? this.tabs.get('x') : null;
  if (p.posts?.length && this.source !== 'x') {
    // Another tab is open: they wait in X's own.
    if (elsewhere) {
      elsewhere.currentPosts.push(...this.prepareResults(p.posts));
      elsewhere.totalPostCount = Math.max(elsewhere.totalPostCount || 0, p.total || 0);
    }
  } else if (p.posts?.length) {
    const posts = this.prepareResults(p.posts);
    if (!this.currentPosts.length) {
      this.currentPosts = posts;
      this.displayPosts(posts, false);
    } else {
      this.currentPosts.push(...posts);
      this.appendNewPosts(posts);
    }
    this.checkDownloadStatus?.(posts);
    this.updatePostCounts();
    this.totalPostCount = Math.max(this.totalPostCount || 0, p.total || 0);
  }
  this.renderXIndex(p);
  if (p.finished) {
    if (this.session && p.found) this.session.allStale = true; // the All sites tab can use them now
    const failed = p.error && !p.found;
    this.xProcess?.finish({ message: p.error ? 'Limited by X' : p.stopped ? `Stopped at ${p.found} posts` : `${p.found} posts`, failed, warning: !!(p.error || p.stopped) && !failed });
    this.xProcess = null;
    if (this.source === 'x' && !this.currentPosts.length) this.showNoPosts();
    if (p.error) this.showToast(p.error, 'warning');
  }
}

renderXIndex(p = this.xProgress) {
  this.xProgress = p || null;
  const bar = this.elements.x_index_bar;
  if (!bar) return;
  bar.style.display = p && this.source === 'x' ? '' : 'none';
  if (!p) return;
  const n = (v) => Number(v || 0).toLocaleString();
  const handle = `@${p.handle || this.currentArtist}`;
  const fresh = p.cached ? p.found - p.cached : 0;
  let text;
  if (!p.finished) {
    text = p.cached
      ? `Checking ${handle} for new posts: ${n(fresh)} new, ${n(p.found)} saved in all`
      : `Indexing ${handle}: ${n(p.found)} posts with images or video, from ${n(p.tweets)} tweets`;
  } else if (p.error) {
    text = `${handle}: ${n(p.found)} posts. ${p.error}`;
  } else if (p.stopped) {
    text = `Stopped at ${n(p.found)} posts from ${n(p.tweets)} tweets. Searching ${handle} again continues from here.`;
  } else {
    text = `${handle}: ${n(p.found)} posts from ${n(p.tweets)} tweets${fresh > 0 ? `, ${n(fresh)} new` : ''}. Saved, so the next search only checks for new posts.`;
  }
  if (this.elements.x_index_text) this.elements.x_index_text.textContent = text;
  if (this.elements.x_index_stop_btn) this.elements.x_index_stop_btn.style.display = p.finished ? 'none' : '';

  // Determinate once X has said how many media tweets the account has.
  const track = this.elements.x_index_track;
  const fill = this.elements.x_index_fill;
  if (track && fill) {
    track.style.display = p.finished ? 'none' : '';
    const ratio = p.total ? Math.min(1, (p.mediaTweets || 0) / p.total) : 0;
    track.classList.toggle('is-determinate', !!p.total);
    fill.style.width = p.total ? `${Math.round(ratio * 100)}%` : '';
  }
  this.xProcess?.update({ done: Math.min(p.mediaTweets || 0, p.total || 0), detail: `${n(p.found)} posts` });
}

/** Hides the bar and lets go of the job (its events are ignored from now on). */
resetXIndex() {
  this.xIndexKey = null;
  this.xProgress = null;
  if (this.elements.x_index_bar) this.elements.x_index_bar.style.display = 'none';
  this.xProcess?.finish({ message: 'Replaced', warning: true });
  this.xProcess = null;
}

/** Whether X is still being read for the X tab. */
xIndexRunning() {
  return this.source === 'x' && Boolean(this.xIndexKey && this.xProgress && !this.xProgress.finished);
}

/** An X search with nothing found yet: the empty grid, not "No posts found". */
showXWaiting() {
  this.showResults();
  if (this.elements.posts_grid) this.elements.posts_grid.style.display = 'flex';
  if (this.elements.posts_grid_content) this.elements.posts_grid_content.innerHTML = '';
  this.updatePostCounts();
}
}
