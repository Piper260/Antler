import { sanitizeForFilesystem, underscoresToSpaces } from '../../../utils/stringUtils.js';

// Downloading posts and their tags, and where they go.
// Mixed into ArtistSearchTool (see utils/mixMethods.js).
export default class ArtistSearchDownloads {
/**
 * Open the current artist's or character's dataset folder, or the folder
 * that holds them all when nothing has been searched yet.
 */
async openDatasetFolder() {
  const name = this.session ? this.sessionFolderName() : '';
  try {
    const result = await window.electronAPI.utils.openDownloadsFolder(name, this.getDownloadType());
    if (!result?.success) this.showToast(result?.message || 'Could not open the folder', 'error');
  } catch (error) {
    console.error('❌ Error opening folder:', error);
    this.showToast('Could not open the folder', 'error');
  }
}

/**
 * Download the selected posts. Runs in the background: progress shows in the
 * sidebar's Processes section, and the tool can be left (it is kept alive)
 * or used for a new search while it runs. Everything the download needs is
 * captured up front so a new search or selection doesn't change it midway.
 */
async downloadSelectedPosts() {
  if (this.selectedPosts.size === 0) {
    this.showToast('No posts selected for download', 'warning');
    return;
  }

  if (!this.readyToDownload()) return;

  const target = this.downloadTarget();
  const { folderPath } = target;
  const selectedIds = Array.from(this.selectedPosts);
  const posts = selectedIds.map(id => this.currentPosts.find(p => p.id === id)).filter(Boolean);
  const plans = new Map(posts.map(post => [post.id, this.postPlan(post)]));
  const searchType = this.searchMode === 'artist' ? 'artist' : 'character';
  const searchName = this.currentArtist;
  const tagsOnly = this.elements.tags_only_toggle?.checked ?? false;

  console.log(`⬇️ Starting batch download: ${posts.length} posts for ${searchType} "${searchName}" to ${folderPath}/${tagsOnly ? ' [tags only]' : ''}`);

  // The queued posts leave the selection now, so the same posts can't be
  // queued twice and a new selection can be built while this runs.
  posts.forEach(post => {
    this.selectedPosts.delete(post.id);
    this.updatePostSelectionUI(post.id);
  });
  this.updateSelectionUI();

  const process = this.app?.startProcess?.({
    toolId: this.id,
    label: `${tagsOnly ? 'Updating tags' : 'Downloading'}: ${searchName}`,
    total: posts.length
  });
  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < posts.length; i++) {
    process?.update({ done: i, detail: `Post ${posts[i].id}` });
    try {
      await this.downloadSinglePost(posts[i], target, tagsOnly, plans.get(posts[i].id));
      successCount++;
    } catch (error) {
      console.error(`❌ Failed to download post ${posts[i].id}:`, error);
      errorCount++;
    }
  }

  process?.finish({
    message: errorCount > 0 ? `${successCount} done, ${errorCount} failed` : `${successCount} done`,
    failed: successCount === 0 && errorCount > 0,
    warning: errorCount > 0
  });

  if (errorCount === 0) {
    const modeLabel = tagsOnly ? 'tag files' : 'posts';
    this.showToast(`Updated ${successCount} ${modeLabel} in ${folderPath}/ folder`, 'success');
  } else {
    this.showToast(`Downloaded ${successCount} posts, ${errorCount} failed`, 'warning');
  }
}

/** The dataset on screen, as a download keeps it: a later search doesn't move it. */
downloadTarget() {
  return { folderName: this.getDownloadFolderName(), downloadType: this.getDownloadType(), folderPath: this.getDownloadFolderPath() };
}

/** Whether a download's dataset is still the one on screen. */
isCurrentTarget(target) {
  return Boolean(this.currentArtist) && target.folderName === this.getDownloadFolderName() && target.downloadType === this.getDownloadType();
}

/** Where in the dataset a post goes: its category, or the smaller file it replaces. */
postPlan(post) {
  return { category: this.postCategories.get(post.id) || '', replacing: this.matchReplacement?.(post) || null };
}

/**
 * Download a single post. `target` (downloadTarget) and `plan` (postPlan) are
 * taken before the first wait, or by the caller when it queues many posts.
 */
async downloadSinglePost(post, target = this.downloadTarget(), tagsOnly = this.elements.tags_only_toggle?.checked ?? false, plan = this.postPlan(post)) {
  const postId = post.id;
  
  // A larger copy of a picture already in the folder replaces that file
  // and keeps its caption (pictureMatch.js).
  const replacing = tagsOnly ? null : plan.replacing;
  const upgraded = post.upgrade;
  const tasks = replacing ? [] : [this.downloadPostTags(post, target, plan.category)];
  if (!tagsOnly) {
    tasks.push(this.downloadPostImage(post, target, plan.category, replacing));
  }

  // Download image (unless tags-only) and tags
  await Promise.all(tasks);

  // Mark as downloaded so the card border highlights, unless another
  // dataset is on screen by now.
  if (!tagsOnly && this.isCurrentTarget(target)) {
    if (upgraded) upgraded.saved = true;
    if (replacing) this.matchReplaced(post);
    this.downloadedPosts.add(postId);
    this.updateDownloadStatusUI(postId, true);
  }
  
  console.log(`✅ Downloaded post ${postId} to ${target.folderPath}/${tagsOnly ? ' (tags only)' : ''}`);
}

/**
 * Download post image
 */
async downloadPostImage(post, { folderName, downloadType }, category = '', replacing = null) {
  const imageUrl = this.getPostImageUrl(post);
  if (!imageUrl) {
    throw new Error('No image URL available');
  }
  
  const ext = post.metadata?.fileType || 'jpg';
  const fileName = `${replacing ? replacing.base : post.id}.${ext}`;
  const subFolder = replacing ? replacing.subFolder : category;

  // A Pawchive upgrade, or a larger copy replacing a file, may be another
  // format than the copy already on disk; that copy is moved to bak/ rather
  // than kept beside it.
  const replaces = replacing ? [replacing.ext].filter(e => e && e !== ext)
    : post.upgrade?.applied && post.upgrade.originalType ? [post.upgrade.originalType] : [];

  const result = await window.electronAPI.utils.downloadImage({
    url: imageUrl,
    artistName: folderName,
    fileName,
    downloadType,
    subFolder,
    replaces,
    // Same name and type: the smaller copy is kept in bak/ before it is overwritten.
    backupExisting: Boolean(replacing)
  });

  if (!result.success) {
    throw new Error(result.message);
  }
}

/**
 * Download post tags
 */
async downloadPostTags(post, { folderName, downloadType }, category = '') {
  const tags = this.getPostTrainingTags(post);
  // Convert underscores to spaces for saved tags (e.g. "blue_eyes" -> "blue eyes")
  const processedTags = tags.map(tag => underscoresToSpaces(tag));
  const content = processedTags.join(', ');
  const fileName = `${post.id}.txt`;
  const subFolder = category;

  const result = await window.electronAPI.utils.saveToDownloads({
    artistName: folderName,
    fileName,
    content,
    downloadType,
    subFolder
  });

  if (!result.success) {
    throw new Error(result.message);
  }
}

/**
 * Get image URL from post
 */
getPostImageUrl(post) {
  const fileUrls = post.fileUrls;
  return fileUrls?.original || fileUrls?.sample || fileUrls?.preview || null;
}

/**
 * Get training tags from post
 */
getPostTrainingTags(post) {
  const tags = [];
  
  if (post.tags?.character) {
    tags.push(...post.tags.character);
  }

  if (post.tags?.copyright) {
    tags.push(...post.tags.copyright);
  }

  if (post.tags?.species) {
    tags.push(...post.tags.species);
  }
  
  if (post.tags?.general) {
    tags.push(...post.tags.general);
  }
  
  return [...new Set(tags)].sort();
}

/**
 * Get folder name for downloads (without type prefix)
 */
getDownloadFolderName(name = this.datasetArtist || this.currentArtist) {
  // A folder picked for this artist, as it is on disk.
  if (this.datasetFolder) return this.datasetFolder;
  // Another site's account that belongs to an e621 artist saves into that
  // artist's dataset (datasetArtist, from the search), not one named after
  // the handle. Underscores become spaces, then the name is made file-safe.
  const nameWithSpaces = underscoresToSpaces(name) || 'unknown';
  return sanitizeForFilesystem(nameWithSpaces);
}

/**
 * Get download type based on search mode
 */
getDownloadType() {
  return this.searchMode === 'artist' ? 'artist' : 'character';
}

/**
 * Get folder path for downloads based on search mode (legacy)
 */
getDownloadFolderPath() {
  const searchType = this.searchMode === 'artist' ? 'artists' : 'characters';
  return `${searchType}/${this.getDownloadFolderName()}`;
}

/**
 * Get artist name for folder creation (legacy compatibility)
 */
getArtistName() {
  return this.getDownloadFolderName();
}
}
