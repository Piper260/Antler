// src/main/ipc/BlueskyIPC.js - Bluesky search for Artist/Character Search
const { ipcMain } = require('electron');
const { errorText } = require('../utils/errorText');

class BlueskyIPC {
  constructor(blueskyService) {
    this.bluesky = blueskyService;
    this.setupHandlers();
  }

  setupHandlers() {
    const search = (mode) => async (event, name, options = {}) => {
      try {
        const result = await this.bluesky.search(mode, String(name || ''), options || {});
        return { success: true, ...result };
      } catch (error) {
        console.error(`❌ Bluesky ${mode} search error for ${name}:`, error);
        return { success: false, message: errorText(error), type: error.type || 'unknown-error' };
      }
    };

    ipcMain.handle('bluesky:search-by-artist', search('artist'));
    ipcMain.handle('bluesky:search-by-character', search('character'));

    ipcMain.handle('bluesky:artist-suggestions', async (event, query, limit = 10) => {
      try {
        return await this.bluesky.artistSuggestions(String(query || ''), limit);
      } catch (error) {
        console.warn('⚠️ Bluesky suggestions failed:', error.message);
        return [];
      }
    });

    // An e621 artist's Bluesky accounts: the one saved for them, and the ones
    // their e621 artist page links to. The lookup failing still returns the saved one.
    ipcMain.handle('bluesky:find-accounts', async (event, artist) => {
      const saved = this.bluesky.getLink(artist);
      try {
        const found = (await this.bluesky.directory.accountsOf('bluesky', artist)).map(({ id, active }) => ({ handle: id, active }));
        return { success: true, saved, found };
      } catch (error) {
        console.warn('⚠️ e621 artist links failed:', error.message);
        return { success: false, saved, found: [], message: error.userMessage || 'Could not read the artist page on e621' };
      }
    });
    ipcMain.handle('bluesky:set-link', (event, artist, handle) => ({ success: true, link: this.bluesky.setLink(artist, handle) }));
  }
}

module.exports = BlueskyIPC;
