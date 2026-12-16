// Settings > AI access: lets an AI client use Antler over the network (see
// main/mcp). Also shows its jobs under Processes, whatever page is open.
// Mixed into AntlerApp (see utils/mixMethods.js).
class AppAiAccess {
  /** Called once at startup: an AI client's jobs appear like any other work. */
  watchAiAccess() {
    if (!window.electronAPI?.mcp) return;
    const shown = new Map(); // job id -> process
    window.electronAPI.mcp.onJob((job) => {
      if (!shown.has(job.id)) {
        if (job.state !== 'running') return;
        shown.set(job.id, this.startProcess({ toolId: 'ai-access', label: `AI: ${job.title}`, total: job.total || 0 }));
      }
      const process = shown.get(job.id);
      if (job.state === 'running') {
        process.update({ done: job.done, total: job.total, detail: job.detail || '' });
        return;
      }
      shown.delete(job.id);
      process.finish({
        message: job.state === 'done' ? 'Done' : job.state === 'cancelled' ? 'Stopped' : job.error || 'Failed',
        failed: job.state === 'failed',
        warning: job.state === 'cancelled'
      });
      this.refreshAiActivity();
    });
    window.electronAPI.mcp.onActivity(() => this.refreshAiActivity());
  }

  async setupAiAccessSection() {
    if (!document.querySelector('[data-ai-access]') || !window.electronAPI?.mcp) return;
    this.renderAiAccess(await window.electronAPI.mcp.getStatus());
  }

  renderAiAccess(status) {
    const box = document.querySelector('[data-ai-access]');
    if (!box) return;
    if (!status?.success) {
      box.textContent = status?.message || 'Could not read the AI access settings';
      return;
    }
    const esc = (value) => {
      const div = document.createElement('div');
      div.textContent = String(value ?? '');
      return div.innerHTML.replace(/"/g, '&quot;');
    };
    const address = status.addresses.some(item => item.address === this.aiAddress) ? this.aiAddress : status.addresses[0].address;
    this.aiAddress = address;
    const state = status.error ? status.error
      : status.running ? `On. ${status.tools} tools at http://${address}:${status.port}/mcp`
        : 'Off';

    box.innerHTML = `
      <div class="form-group">
        <label class="ai-check"><input type="checkbox" data-ai-enabled ${status.enabled ? 'checked' : ''}> Let AI assistants use Antler</label>
        <span class="library-note${status.error ? ' is-error' : ''}" data-ai-state>${esc(state)}</span>
      </div>
      <div data-ai-details ${status.enabled ? '' : 'hidden'}>
        <div class="ai-row">
          <div class="form-group">
            <label class="form-label" for="ai-network">Reachable from</label>
            <select class="form-input" id="ai-network">
              <option value="lan" ${status.network === 'lan' ? 'selected' : ''}>This computer and local network</option>
              <option value="local" ${status.network === 'local' ? 'selected' : ''}>This computer only</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="ai-port">Port</label>
            <input type="number" class="form-input" id="ai-port" min="1024" max="65535" value="${status.port}">
          </div>
        </div>
        <div class="ai-row">
          <div class="form-group">
            <label class="form-label" for="ai-address">The assistant runs on</label>
            <select class="form-input" id="ai-address">
              ${status.addresses.map(({ name, address: value }, i) => `<option value="${esc(value)}" ${value === address ? 'selected' : ''}>${i === 0 ? 'This computer' : `Another computer, through ${esc(name)}`} (${esc(value)})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" data-ai-copy="command" title="Paste it in a terminal on the assistant's computer">Copy Claude Code command</button>
          <button class="btn btn-secondary" data-ai-copy="json" title="For clients that take an mcpServers entry">Copy as JSON</button>
          <button class="btn btn-secondary" data-ai-new-token title="Disconnects every assistant until you copy the connection again">New token</button>
        </div>
        <p class="library-note">What you copy contains the access token. Anyone on your network who has it can use Antler. The connection isn't encrypted, so use it only on a network you trust.</p>

        <div class="form-group ai-gap">
          <label class="ai-check"><input type="checkbox" data-ai-images ${status.allowImages ? 'checked' : ''}> Let it look at pictures</label>
          <span class="library-note">Pictures are then sent to the assistant's provider, and use more of your allowance. Without this it works from tags.</span>
        </div>

        <div class="form-group">
          <label class="form-label">Folders it may use</label>
          <span class="library-note">Your dataset libraries, and any you add here.</span>
          ${status.folders.length ? `<div class="library-list ai-folders">${status.folders.map(folder => `
            <div class="library-row">
              <div class="library-main"><span class="library-path" title="${esc(folder)}">${esc(folder)}</span></div>
              <div class="library-actions"><button class="btn btn-sm btn-secondary" data-ai-remove-folder="${esc(folder)}">Remove</button></div>
            </div>`).join('')}</div>` : ''}
          <div class="form-actions"><button class="btn btn-secondary" data-ai-add-folder>Add folder</button></div>
        </div>

        <div class="form-group">
          <label class="form-label">Recent activity</label>
          <div data-ai-activity></div>
        </div>
      </div>`;

    this.renderAiActivity(status);
    const api = window.electronAPI.mcp;
    const change = async (changes, message) => {
      const result = await api.configure(changes);
      if (!result?.success) {
        this.showToast(result?.message || 'Could not save', 'error');
        this.renderAiAccess(await api.getStatus());
        return;
      }
      if (result.error) this.showToast(result.error, 'error');
      else if (message) this.showToast(message, 'success');
      this.renderAiAccess(result);
    };
    const on = (selector, event, handler) => box.querySelectorAll(selector).forEach(element => element.addEventListener(event, () => handler(element)));

    on('[data-ai-enabled]', 'change', el => change({ enabled: el.checked }, el.checked ? 'AI access is on' : 'AI access is off'));
    on('#ai-network', 'change', el => change({ network: el.value }, 'Saved'));
    on('#ai-port', 'change', el => change({ port: Number(el.value) }, 'Port changed. Copy the connection again'));
    on('[data-ai-images]', 'change', el => change({ allowImages: el.checked }, 'Saved'));
    on('#ai-address', 'change', async (el) => {
      this.aiAddress = el.value;
      this.renderAiAccess(await api.getStatus());
    });
    on('[data-ai-copy]', 'click', async (el) => {
      const result = await api.copyConnection(el.dataset.aiCopy, this.aiAddress);
      this.showToast(result?.success ? 'Copied, with the token' : result?.message || 'Could not copy', result?.success ? 'success' : 'error');
    });
    on('[data-ai-new-token]', 'click', async () => {
      if (!confirm('Make a new token? Every connected assistant stops working until you copy the connection to it again.')) return;
      const result = await api.newToken();
      this.showToast(result?.success ? 'New token made. Copy the connection again' : result?.message, result?.success ? 'success' : 'error');
    });
    on('[data-ai-add-folder]', 'click', async () => {
      const result = await api.addFolder();
      if (result?.success) this.renderAiAccess(result);
      else this.showToast(result?.message || 'Could not add the folder', 'error');
    });
    on('[data-ai-remove-folder]', 'click', async (el) => {
      const result = await api.removeFolder(el.dataset.aiRemoveFolder);
      if (result?.success) this.renderAiAccess(result);
    });
  }

  /** Refreshes the activity list when Settings is open; several calls at once count as one. */
  refreshAiActivity() {
    if (this.aiActivityTimer || !document.querySelector('[data-ai-activity]')) return;
    this.aiActivityTimer = setTimeout(async () => {
      this.aiActivityTimer = null;
      const status = await window.electronAPI.mcp.getStatus();
      if (status?.success) this.renderAiActivity(status);
    }, 400);
  }

  renderAiActivity({ activity, jobs }) {
    const box = document.querySelector('[data-ai-activity]');
    if (!box) return;
    box.replaceChildren();
    if (jobs.length) {
      const stop = document.createElement('button');
      stop.className = 'btn btn-sm btn-danger';
      stop.textContent = jobs.length === 1 ? 'Stop the running job' : `Stop ${jobs.length} running jobs`;
      stop.onclick = async () => {
        await window.electronAPI.mcp.stopJobs();
        this.refreshAiActivity();
      };
      box.append(stop);
    }
    if (!activity.length) {
      const none = document.createElement('span');
      none.className = 'library-note';
      none.textContent = 'Nothing yet';
      box.append(none);
      return;
    }
    // Everything here came over the network, so it is only ever set as text.
    const list = document.createElement('div');
    list.className = 'library-list ai-activity';
    for (const entry of activity) {
      const row = document.createElement('div');
      row.className = 'ai-activity-row';
      const cell = (className, text) => {
        const span = document.createElement('span');
        span.className = className;
        span.textContent = text;
        row.append(span);
      };
      cell('ai-activity-time', new Date(entry.at).toLocaleTimeString());
      cell('ai-activity-tool', entry.tool);
      cell(`ai-activity-detail${entry.ok ? '' : ' is-error'}`, entry.ok ? entry.detail : `Failed: ${entry.error}`);
      row.title = `From ${entry.from}, ${entry.ms} ms${entry.detail ? `\n${entry.detail}` : ''}`;
      list.append(row);
    }
    box.append(list);
  }
}
