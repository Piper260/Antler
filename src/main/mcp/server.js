// src/main/mcp/server.js - the Model Context Protocol over HTTP ("Streamable
// HTTP"), answering every request with plain JSON and keeping no session.
//
// Two generations of the protocol are spoken. Clients up to 2025-11-25 open
// with `initialize`; from 2026-07-28 there is no opening, and every request
// names its version in a header and in _meta.
const http = require('http');
const { isLoopback, isLocalNetwork, isLocalHostName, isLocalOrigin, tokenMatches } = require('./network');

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SUPPORTED = [MODERN, ...LEGACY];
const ENDPOINT = '/mcp';
const MAX_BODY = 8 * 1024 * 1024;
const CACHE_MS = 5 * 60 * 1000;
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

class RpcError extends Error {
  constructor(code, message, { data, status = 200 } = {}) {
    super(message);
    this.code = code;
    this.data = data;
    this.status = status;
  }
}

class McpServer {
  /**
   * @param {object} options
   * @param {{name: string, title: string, version: string}} options.info
   * @param {string} options.instructions  shown to the model on connecting
   * @param {() => string} options.token   the token every request must carry
   * @param {() => object[]} options.listTools
   * @param {(name: string, args: object, from: string) => Promise<object>} options.callTool
   * @param {() => object[]} options.listResources
   * @param {(uri: string) => object|null} options.readResource
   */
  constructor(options) {
    Object.assign(this, options);
    this.http = null;
    this.localOnly = true;
  }

  get running() {
    return Boolean(this.http?.listening);
  }

  /** Listens on `port`; on this computer only, or on the local network too. */
  async start({ port, localOnly = true }) {
    await this.stop();
    this.localOnly = localOnly;
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((error) => {
        console.error('❌ MCP request failed:', error);
        if (!res.headersSent) this.send(res, 500, null);
        else res.end();
      });
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, localOnly ? '127.0.0.1' : '0.0.0.0', () => {
        server.removeListener('error', reject);
        server.on('error', error => console.error('❌ MCP server error:', error));
        resolve();
      });
    });
    this.http = server;
    return server.address().port;
  }

  async stop() {
    const server = this.http;
    this.http = null;
    if (!server) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  send(res, status, body, headers = {}) {
    const text = body == null ? '' : JSON.stringify(body);
    res.writeHead(status, {
      ...(text ? { 'Content-Type': 'application/json' } : {}),
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      ...headers
    });
    res.end(text);
  }

  refuse(res, status, message, headers) {
    this.send(res, status, { error: message }, headers);
  }

  async handle(req, res) {
    const from = req.socket.remoteAddress;
    if (this.localOnly ? !isLoopback(from) : !isLocalNetwork(from)) return this.refuse(res, 403, 'Only the local network may connect');
    if (!isLocalHostName(req.headers.host)) return this.refuse(res, 403, 'Unknown host name');
    if (req.headers.origin && !isLocalOrigin(req.headers.origin)) return this.refuse(res, 403, 'Requests from web pages are refused');
    if (String(req.url).split('?')[0].replace(/\/+$/, '') !== ENDPOINT) return this.refuse(res, 404, `The MCP endpoint is ${ENDPOINT}`);

    const [, given] = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '') || [];
    if (!tokenMatches(given, this.token())) {
      return this.refuse(res, 401, 'Missing or wrong token. Copy the connection again from Antler > Settings > AI access.', { 'WWW-Authenticate': 'Bearer' });
    }
    // No event stream and no sessions, so only POST means anything.
    if (req.method !== 'POST') return this.refuse(res, 405, 'Use POST', { Allow: 'POST' });

    const text = await readBody(req);
    if (text === null) return this.refuse(res, 413, 'Request too large', { Connection: 'close' });
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return this.send(res, 400, failure(null, new RpcError(PARSE_ERROR, 'Not valid JSON')));
    }
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') {
      return this.send(res, 400, failure(null, new RpcError(INVALID_REQUEST, 'Expected one JSON-RPC 2.0 message')));
    }
    // Notifications and replies need no answer.
    if (typeof message.method !== 'string' || message.id === undefined || message.id === null) return this.send(res, 202, null);

    try {
      const modern = this.version(req, message) === MODERN;
      const result = await this.dispatch(message.method, message.params || {}, { modern, from });
      this.send(res, 200, { jsonrpc: '2.0', id: message.id, result });
    } catch (error) {
      if (!(error instanceof RpcError)) console.error(`❌ MCP ${message.method} failed:`, error);
      const known = error instanceof RpcError ? error : new RpcError(INTERNAL_ERROR, error.message || 'Internal error');
      this.send(res, known.status, failure(message.id, known));
    }
  }

  /** The protocol version a request speaks, after the checks that version asks for. */
  version(req, message) {
    const header = req.headers['mcp-protocol-version'];
    const meta = message.params?._meta?.[VERSION_KEY];
    const wanted = meta || header;
    if (!wanted) return LEGACY[0];
    if (!SUPPORTED.includes(wanted)) {
      throw new RpcError(UNSUPPORTED_VERSION, 'Unsupported protocol version', { status: 400, data: { supported: SUPPORTED, requested: wanted } });
    }
    if (wanted !== MODERN) return wanted;

    const mismatch = (text) => new RpcError(HEADER_MISMATCH, text, { status: 400 });
    if (header !== meta) throw mismatch('MCP-Protocol-Version does not match the version in _meta');
    if (req.headers['mcp-method'] !== message.method) throw mismatch('Mcp-Method does not match the request');
    const named = { 'tools/call': message.params?.name, 'resources/read': message.params?.uri }[message.method];
    if (named !== undefined && req.headers['mcp-name'] !== named) throw mismatch('Mcp-Name does not match the request');
    return wanted;
  }

  async dispatch(method, params, { modern, from }) {
    const { name, title, version } = this.info;
    const capabilities = { tools: {}, resources: {} };
    // Fields the newer protocol wants on every result, and on ones a client may keep.
    const complete = (result) => (modern ? { resultType: 'complete', ...result } : result);
    const cacheable = (result) => (modern ? complete({ ...result, ttlMs: CACHE_MS, cacheScope: 'private' }) : result);

    switch (method) {
      case 'server/discover':
        return {
          resultType: 'complete',
          supportedVersions: SUPPORTED,
          capabilities,
          instructions: this.instructions,
          ttlMs: CACHE_MS,
          cacheScope: 'private',
          _meta: { 'io.modelcontextprotocol/serverInfo': { name, title, version } }
        };
      case 'initialize':
        return {
          protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0],
          capabilities,
          serverInfo: { name, title, version },
          instructions: this.instructions
        };
      case 'ping':
        return complete({});
      case 'tools/list':
        return cacheable({ tools: this.listTools() });
      case 'tools/call': {
        const result = await this.callTool(params.name, params.arguments, from);
        if (!result) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${params.name}`);
        return complete(result);
      }
      case 'resources/list':
        return cacheable({ resources: this.listResources() });
      case 'resources/templates/list':
        return cacheable({ resourceTemplates: [] });
      case 'resources/read': {
        const content = this.readResource(params.uri);
        if (!content) throw new RpcError(INVALID_PARAMS, `Unknown resource: ${params.uri}`);
        return cacheable({ contents: [content] });
      }
      case 'prompts/list':
        return cacheable({ prompts: [] });
      default:
        throw new RpcError(METHOD_NOT_FOUND, `Unknown method: ${method}`, { status: modern ? 404 : 200 });
    }
  }
}

const failure = (id, error) => ({
  jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) }
});

/** The request's body as text, or null when it is larger than allowed. */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

module.exports = { McpServer, SUPPORTED, MODERN, ENDPOINT };
