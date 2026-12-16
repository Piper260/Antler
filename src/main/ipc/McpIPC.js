// src/main/ipc/McpIPC.js - Settings > AI access (main/mcp/McpService.js)
const { BrowserWindow, clipboard, dialog, ipcMain } = require('electron');
const { newToken } = require('../mcp/network');
const { requireLocalPath } = require('../utils/pathGuard');

class McpIPC {
  constructor(mcpService) {
    const handle = (channel, fn) => ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { success: true, ...await fn(event, ...args) };
      } catch (error) {
        console.error(`❌ ${channel} error:`, error);
        return { success: false, message: error.message || String(error) };
      }
    });

    handle('mcp:status', () => mcpService.status());

    // Only these can be set from the window, each checked.
    handle('mcp:configure', (event, changes = {}) => {
      const clean = {};
      if (typeof changes.enabled === 'boolean') clean.enabled = changes.enabled;
      if (typeof changes.allowImages === 'boolean') clean.allowImages = changes.allowImages;
      if (changes.network !== undefined) clean.network = changes.network === 'local' ? 'local' : 'lan';
      if (changes.port !== undefined) {
        const port = Number(changes.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port must be a number from 1024 to 65535');
        clean.port = port;
      }
      return mcpService.configure(clean);
    });

    handle('mcp:new-token', () => mcpService.configure({ token: newToken() }));

    handle('mcp:copy-connection', (event, kind, address) => {
      clipboard.writeText(mcpService.connection(kind === 'json' ? 'json' : 'command', address));
      return {};
    });

    handle('mcp:add-folder', async (event) => {
      const choice = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        title: 'Choose a folder AI assistants may use',
        buttonLabel: 'Allow this folder',
        properties: ['openDirectory']
      });
      if (choice.canceled || !choice.filePaths[0]) return mcpService.status();
      const folder = requireLocalPath(choice.filePaths[0], 'folder');
      const { folders } = mcpService.config();
      if (folders.some(known => known.toLowerCase() === folder.toLowerCase())) return mcpService.status();
      return mcpService.configure({ folders: [...folders, folder] });
    });

    handle('mcp:remove-folder', (event, folder) =>
      mcpService.configure({ folders: mcpService.config().folders.filter(known => known !== folder) }));

    handle('mcp:stop-jobs', () => ({ stopped: mcpService.jobs.cancelAll() }));
  }
}

module.exports = McpIPC;
