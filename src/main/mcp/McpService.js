// src/main/mcp/McpService.js - lets an AI client (Claude Code and the like)
// use Antler over the Model Context Protocol. Off until switched on in
// Settings > AI access; see docs/ai-access.md.
const { McpServer, ENDPOINT } = require('./server');
const { HandlerCaller } = require('./handlers');
const { Jobs } = require('./jobs');
const { Files } = require('./files');
const { PostCache } = require('./posts');
const { check } = require('./schema');
const { buildTools } = require('./tools');
const guide = require('./guide');
const { lanAddresses, newToken } = require('./network');
const { scrub } = require('../utils/logFile');

const DEFAULT_PORT = 47800;
const MAX_ACTIVITY = 200;
const MAX_TEXT = 60000;

class McpService {
  /**
   * @param {object} options
   * @param {object} options.settingsService
   * @param {Map<string, Function>} options.handlers  from recordHandlers()
   * @param {() => BrowserWindow|null} options.getWindow
   * @param {string} options.version  Antler's version
   */
  constructor({ settingsService, handlers, getWindow = () => null, version = '' }) {
    this.settings = settingsService;
    this.getWindow = getWindow;
    this.activity = [];
    this.error = null;
    this.jobs = new Jobs(job => this.notify('mcp:job', job));

    const caller = new HandlerCaller(handlers);
    this.context = {
      version,
      settings: settingsService,
      files: new Files(settingsService),
      posts: new PostCache(),
      jobs: this.jobs,
      call: (channel, ...args) => caller.run(channel, args),
      run: (channel, args, options) => caller.run(channel, args, options),
      mayViewImages: () => this.config().allowImages,
      inWindow: (code) => this.inWindow(code),
      windowSetting: (key) => this.windowSetting(key)
    };
    this.tools = new Map(buildTools().map(tool => [tool.name, tool]));
    this.context.tools = this.tools;

    this.server = new McpServer({
      info: { name: 'antler', title: 'Antler', version },
      instructions: guide.instructions(),
      token: () => (this.config().enabled ? this.config().token : ''),
      listTools: () => [...this.tools.values()].map(describeTool),
      callTool: (name, args, from) => this.callTool(name, args, from),
      listResources: () => guide.resources(),
      readResource: (uri) => guide.readResource(uri, this.tools)
    });
  }

  config() {
    const saved = this.settings.getSetting('mcp') || {};
    const port = Number(saved.port);
    return {
      enabled: saved.enabled === true,
      network: saved.network === 'local' ? 'local' : 'lan',
      port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT,
      token: typeof saved.token === 'string' ? saved.token : '',
      allowImages: saved.allowImages === true,
      folders: Array.isArray(saved.folders) ? saved.folders.filter(f => typeof f === 'string') : []
    };
  }

  async configure(changes) {
    const current = this.config();
    const next = { ...current, ...changes };
    if (next.enabled && !next.token) next.token = newToken();
    const result = await this.settings.setSetting('mcp', next);
    if (result?.success === false) throw new Error(result.message);
    if (next.enabled !== current.enabled || next.network !== current.network || next.port !== current.port || (next.enabled && !this.server.running)) await this.apply();
    return this.status();
  }

  /** Starts or stops the server to match the settings. */
  async apply() {
    const { enabled, network, port } = this.config();
    this.error = null;
    await this.server.stop();
    if (!enabled) {
      this.jobs.cancelAll();
      return;
    }
    try {
      await this.server.start({ port, localOnly: network === 'local' });
      console.log(`🔌 AI access is on, port ${port} (${network === 'local' ? 'this computer only' : 'local network'})`);
    } catch (error) {
      this.error = error.code === 'EADDRINUSE' ? `Port ${port} is already in use; choose another` : error.message;
      console.error('❌ AI access could not start:', error.message);
    }
  }

  status() {
    const { token, ...config } = this.config();
    return {
      ...config,
      hasToken: Boolean(token),
      running: this.server.running,
      error: this.error,
      tools: this.tools.size,
      addresses: [{ name: 'This computer', address: '127.0.0.1' }, ...(config.network === 'lan' ? lanAddresses() : [])],
      activity: this.activity.slice(-50).reverse(),
      jobs: this.jobs.list().filter(job => job.state === 'running')
    };
  }

  /** What to paste to connect a client, for an address this computer has. */
  connection(kind, address) {
    const { token, port } = this.config();
    if (!token) throw new Error('Switch AI access on first');
    const known = this.status().addresses.map(item => item.address);
    const url = `http://${known.includes(address) ? address : '127.0.0.1'}:${port}${ENDPOINT}`;
    const authorization = `Bearer ${token}`;
    if (kind === 'json') return JSON.stringify({ mcpServers: { antler: { type: 'http', url, headers: { Authorization: authorization } } } }, null, 2);
    return `claude mcp add --transport http --scope user antler ${url} --header "Authorization: ${authorization}"`;
  }

  async callTool(name, args, from) {
    const tool = this.tools.get(name);
    if (!tool) return null;
    const started = Date.now();
    const entry = { at: started, tool: name, detail: brief(args), from: String(from || '').replace(/^::ffff:/, ''), ok: true, error: null, ms: 0 };
    let reply;
    try {
      const result = await tool.run(check(tool.input, args), this.context, { tool: name });
      reply = { content: result?.content || [{ type: 'text', text: toText(result) }], isError: false };
    } catch (error) {
      entry.ok = false;
      entry.error = scrub(error.message || String(error)).slice(0, 300);
      reply = { content: [{ type: 'text', text: error.message || String(error) }], isError: true };
    }
    entry.ms = Date.now() - started;
    this.activity.push(entry);
    if (this.activity.length > MAX_ACTIVITY) this.activity.shift();
    this.notify('mcp:activity', entry);
    return reply;
  }

  notify(channel, data) {
    const window = this.getWindow();
    if (window && !window.isDestroyed()) window.webContents.send(channel, data);
  }

  /** Runs code in the app's window, for the work only a browser page can do. */
  async inWindow(code) {
    const window = this.getWindow();
    if (!window || window.isDestroyed()) throw new Error('This needs Antler\'s window to be open');
    return window.webContents.executeJavaScript(code);
  }

  /** A tool's own setting, which the window keeps; null when there is none. */
  async windowSetting(key) {
    try {
      return JSON.parse(await this.inWindow(`localStorage.getItem(${JSON.stringify(key)})`));
    } catch {
      return null;
    }
  }
}

const describeTool = ({ name, title, description, input, effect }) => ({
  name,
  title,
  description,
  inputSchema: input,
  annotations: {
    title,
    readOnlyHint: effect === 'read',
    ...(effect === 'read' ? {} : { destructiveHint: effect === 'replace', idempotentHint: false }),
    openWorldHint: false
  }
});

function toText(result) {
  const text = typeof result === 'string' ? result : JSON.stringify(result ?? { ok: true });
  if (text.length <= MAX_TEXT) return text;
  return `${text.slice(0, MAX_TEXT)}\n[Cut here: the answer was ${text.length} characters. Ask for less at a time, with limit and offset where the tool has them.]`;
}

/** A call's arguments on one short line, for the activity list. */
function brief(args) {
  const parts = Object.entries(args && typeof args === 'object' ? args : {}).map(([key, value]) => {
    if (Array.isArray(value)) return `${key}: ${value.length} item${value.length === 1 ? '' : 's'}`;
    return `${key}: ${value && typeof value === 'object' ? '{…}' : String(value).slice(0, 80)}`;
  });
  return scrub(parts.join(', ')).slice(0, 240);
}

module.exports = { McpService, DEFAULT_PORT, brief };
