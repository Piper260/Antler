// src/main/ipc/ArtistsIPC.js - one artist across sites: their accounts and dataset folder (ArtistDirectory)
const { ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { planMerge, runMerge, listFiles } = require('../services/datasetMerge');
const { findDataset, listDatasets } = require('../utils/datasetLibraries');
const { parseDatasetFolderName } = require('../utils/datasetFolders');
const { IMAGE_EXTENSIONS, requireName } = require('../utils/pathGuard');
const { errorText } = require('../utils/errorText');

class ArtistsIPC {
  constructor(directory, { pawchive, bluesky, utils }) {
    this.directory = directory;
    this.pawchive = pawchive;
    this.bluesky = bluesky;
    this.utils = utils; // UtilsIPC: the libraries, download paths and picture fingerprints
    this.plan = null; // the merge last previewed: { id, plan }
    this.merging = false;
    this.setupHandlers();
  }

  /**
   * ArtistDirectory.accountFor, with Pawchive's answer settled against its
   * creators: a Patreon page on e621 isn't always archived there. Several
   * Bluesky links are often one account, by handle and by DID.
   */
  async accountFor(site, name) {
    const found = await this.directory.accountFor(site, name);
    if (site === 'bluesky' && found.status === 'several') {
      const handles = await this.bluesky.handlesOf(found.accounts);
      if (handles.length !== 1) return { ...found, accounts: handles.length ? handles : found.accounts };
      return { status: 'e621', account: handles[0], artist: await this.directory.saveFound(site, found.artist, handles[0]) };
    }
    if (site !== 'pawchive' || !['e621', 'several'].includes(found.status)) return found;
    const listed = (await this.directory.accountsOf(site, name)).filter(account => account.active);
    const creators = new Map();
    for (const account of listed) {
      const creator = await this.pawchive.creatorOf(account);
      if (creator) creators.set(`${creator.service}/${creator.id}`, creator);
    }
    const accounts = [...creators.values()];
    if (accounts.length > 1) return { status: 'several', artist: found.artist, accounts };
    if (!accounts.length) return { status: 'not-archived', artist: found.artist };
    return { status: 'e621', account: accounts[0], artist: await this.directory.saveFound(site, found.artist, accounts[0]) };
  }

  /** Folders named after an artist's handles, with how many images each holds. */
  async handleFolders(artist, target) {
    const datasets = listDatasets(this.utils.getLibraries().libraries).filter(dataset => dataset.type === 'artist');
    const names = await this.directory.handleFolders(artist, target, [...new Set(datasets.map(dataset => dataset.name))]);
    const folders = [];
    for (const name of names) {
      const files = await listFiles(this.sourcePath(name));
      const images = files.filter(file => !file.inBak && IMAGE_EXTENSIONS.has(file.ext)).length;
      if (images) folders.push({ name, images });
    }
    return { folders: folders.sort((a, b) => b.images - a.images) };
  }

  sourcePath(name) {
    const found = findDataset(this.utils.getLibraries().libraries, requireName(name, 'folder name'), 'artist');
    if (!found) throw new Error(`There is no folder for ${name}`);
    return found.folder;
  }

  async planMerge(artist, name, target) {
    // Only a folder that was offered, so nothing else can be emptied.
    const { folders } = await this.handleFolders(artist, target);
    if (!folders.some(folder => folder.name === name)) throw new Error(`${name} isn't one of ${artist}'s folders any more`);
    const to = this.utils.getDownloadPath(target, 'artist');
    const plan = await planMerge(this.sourcePath(name), to, this.utils.pictureMatch());
    this.plan = { id: String(Date.now()), plan };
    const thumb = file => sharp(file, { failOn: 'none' }).resize(120, 120, { fit: 'inside' }).jpeg({ quality: 70 }).toBuffer()
      .then(data => `data:image/jpeg;base64,${data.toString('base64')}`).catch(() => null);
    const shown = async (pairs) => {
      const out = [];
      for (const { filePath, otherPath, ...pair } of pairs) {
        const [mine, other] = filePath ? await Promise.all([thumb(filePath), thumb(otherPath)]) : [null, null];
        out.push({ ...pair, thumb: mine, otherThumb: other });
      }
      return out;
    };
    return {
      planId: this.plan.id, targetName: parseDatasetFolderName(path.basename(to)).name, isNew: !fs.existsSync(to),
      moved: plan.moved, renamed: plan.renamed, same: await shown(plan.same), larger: await shown(plan.larger)
    };
  }

  async runMerge(id) {
    if (!this.plan || this.plan.id !== id || this.merging) throw new Error('Look at the merge again first');
    this.merging = true;
    try {
      const { plan } = this.plan;
      const result = await runMerge(plan);
      console.log(`🗂️ Merged ${plan.source} into ${plan.target}: ${plan.steps.length} files`);
      return result;
    } finally {
      this.merging = false;
      this.plan = null;
    }
  }

  setupHandlers() {
    const handle = (channel, run) => ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { success: true, ...(await run(...args)) };
      } catch (error) {
        console.warn(`⚠️ ${channel} failed:`, error.message);
        return { success: false, message: errorText(error), type: error.type || 'unknown-error' };
      }
    });
    handle('artists:overview', name => this.directory.overview(String(name || '')));
    handle('artists:describe', name => this.directory.describe(String(name || '')));
    handle('artists:account-for', (site, name) => this.accountFor(site, String(name || '')));
    handle('artists:accounts-of', async (site, name) => ({ accounts: (await this.directory.accountsOf(site, String(name || ''))).filter(a => a.active).map(a => a.id) }));
    handle('artists:set-account', (site, artist, account) => ({ account: this.directory.setAccount(site, String(artist || ''), account) }));
    handle('artists:set-owner', (site, accounts, name, options) => this.directory.setOwner(site, accounts || [], String(name || ''), options || {}));
    handle('artists:handle-folders', (artist, target) => this.handleFolders(String(artist || ''), requireName(target, 'folder name')));
    handle('artists:keep-separate', (artist, folder) => this.directory.keepSeparate(String(artist || ''), requireName(folder, 'folder name')));
    handle('artists:plan-merge', (artist, folder, target) => this.planMerge(String(artist || ''), String(folder || ''), requireName(target, 'folder name')));
    handle('artists:run-merge', id => this.runMerge(String(id || '')));
    handle('artists:set-folder', (artist, folder) => this.directory.setFolder(String(artist || ''), folder ? String(folder) : null));
  }
}

module.exports = ArtistsIPC;
