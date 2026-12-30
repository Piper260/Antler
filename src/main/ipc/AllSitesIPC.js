// src/main/ipc/AllSitesIPC.js - the All sites tab of Artist/Character Search (AllSites)
const { ipcMain } = require('electron');
const { errorText } = require('../utils/errorText');

const PROGRESS_GAP = 150;

class AllSitesIPC {
  constructor(allSites) {
    const handle = (channel, run) => ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { success: true, ...(await run(event, ...args)) };
      } catch (error) {
        if (error.type !== 'superseded') console.warn(`⚠️ ${channel} failed:`, error.message);
        return { success: false, message: errorText(error), type: error.type || 'unknown-error' };
      }
    });

    handle('all-sites:gather', (event, artist, token) => {
      let last = 0;
      return allSites.gather(String(artist || ''), (progress) => {
        if (Date.now() - last < PROGRESS_GAP && progress.done < progress.total) return;
        last = Date.now();
        if (!event.sender.isDestroyed()) event.sender.send('all-sites:progress', { ...progress, token });
      });
    });
    handle('all-sites:answer', (event, a, b, answer) => allSites.answer(a, b, answer));
    handle('all-sites:stop', () => { allSites.stop(); });
  }
}

module.exports = AllSitesIPC;
