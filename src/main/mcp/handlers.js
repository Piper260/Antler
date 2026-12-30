// src/main/mcp/handlers.js - the app's own IPC handlers, callable from the
// main process. An AI client's tools go through the same handlers the
// windows use, so both follow the same rules; only the channels listed here
// can be reached that way.

// Not here on purpose: anything that reads or changes logins, keys and
// settings, signs in or out, installs an update, deletes a file, or opens a
// dialog that needs someone at the screen.
const ALLOWED = new Set([
  'e621:fetch-post', 'e621:search-posts', 'e621:popular-posts', 'e621:search-by-artist', 'e621:search-by-character',
  'e621:artist-suggestions', 'e621:tag-suggestions', 'e621:search-tags', 'e621:popular-artists', 'e621:credentials-status',
  'inkbunny:search-by-artist', 'inkbunny:search-by-character', 'inkbunny:artist-suggestions',
  'bluesky:search-by-artist', 'bluesky:search-by-character', 'bluesky:artist-suggestions', 'bluesky:find-accounts', 'bluesky:set-link',
  'pawchive:search-by-artist', 'pawchive:search-by-character', 'pawchive:artist-suggestions', 'pawchive:find-creators',
  'pawchive:get-link', 'pawchive:set-link', 'pawchive:find-upgrades', 'pawchive:record-decision',
  'x:search-by-artist', 'x:search-by-character', 'x:status', 'x:find-accounts', 'x:set-link', 'x:stop-index',
  'artists:describe',
  'utils:download-image', 'utils:save-to-downloads', 'utils:check-posts-exist', 'utils:get-category-subfolders',
  'utils:scan-video-folder', 'utils:resize-save-image', 'utils:show-in-folder',
  'tag-editor:get-artist-tag-data', 'tag-editor:batch-save-tag-data', 'tag-editor:analyze-tags', 'tag-editor:export-tag-data',
  'tag-editor:hydra-available', 'tag-editor:hydra-tags', 'tag-editor:hydra-heatmap',
  'dataset-health:scan', 'dataset-health:stop', 'dataset-health:move', 'dataset-health:dedupe', 'dataset-health:tag',
  'captions:models', 'captions:run', 'captions:cancel',
  'models:status', 'models:download', 'models:cancel',
  'image-organizer:scan-folder', 'image-organizer:organize',
  'image-upscaler:status', 'image-upscaler:upscale', 'image-upscaler:upscale-all-models',
  'comic-panels:status', 'comic-panels:detect', 'comic-panels:tags', 'comic-panels:load-layout', 'comic-panels:save-layout',
  'comic-panels:export', 'comic-panels:exported-names', 'comic-panels:apply-cleaned',
  'cleanup:status', 'cleanup:check-server', 'cleanup:state', 'cleanup:save-mask', 'cleanup:find-bubbles', 'cleanup:mark-regions',
  'cleanup:repair', 'cleanup:stop', 'cleanup:keep', 'cleanup:discard', 'cleanup:crop', 'cleanup:find-signatures',
  'cleanup:heal', 'cleanup:heal-undo', 'cleanup:heal-save', 'cleanup:heal-discard', 'cleanup:heal-state',
  'system:gpu-status', 'update:get-status', 'app:get-info'
]);

/**
 * Keeps a note of every handler registered from now on. Call it before the
 * services set theirs up.
 */
function recordHandlers(ipcMain) {
  const handlers = new Map();
  const register = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => {
    register(channel, handler);
    handlers.set(channel, handler);
  };
  return handlers;
}

class HandlerCaller {
  constructor(handlers) {
    this.handlers = handlers;
  }

  /**
   * Runs a handler and returns its result, throwing when it reports failure.
   * `onSend(channel, data)` gets what it would have sent its window meanwhile.
   */
  async run(channel, args = [], { onSend = null, allowFailure = false } = {}) {
    const handler = ALLOWED.has(channel) ? this.handlers.get(channel) : null;
    if (!handler) throw new Error(`Not available to AI clients: ${channel}`);
    const sender = { isDestroyed: () => false, send: (name, data) => onSend?.(name, data) };
    const result = await handler({ sender }, ...args);
    if (result && result.success === false && !allowFailure) {
      // Some handlers say generally what failed in message and why in error.
      const reasons = [result.message, result.error].filter(text => typeof text === 'string' && text);
      throw new Error([...new Set(reasons)].join(': ') || 'It did not work, and gave no reason');
    }
    return result;
  }
}

module.exports = { ALLOWED, recordHandlers, HandlerCaller };
