const http = require('http');
const { McpServer } = require('../src/main/mcp/server');
const { isLocalNetwork, isLocalHostName, isLocalOrigin, lanAddresses, tokenMatches } = require('../src/main/mcp/network');

const TOKEN = 'test-token';
const MODERN = '2026-07-28';

describe('who may connect', () => {
  test('private addresses only', () => {
    for (const local of ['127.0.0.1', '::1', '::ffff:192.168.1.5', '10.1.2.3', '172.16.0.1', '172.31.9.9', 'fe80::1%eth0', 'fd12::1']) expect([local, isLocalNetwork(local)]).toEqual([local, true]);
    for (const outside of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:db8::1', '', 'nonsense']) expect([outside, isLocalNetwork(outside)]).toEqual([outside, false]);
  });

  test('names that are not this computer are refused', () => {
    expect(isLocalHostName('localhost:47800', 'desk')).toBe(true);
    expect(isLocalHostName('DESK.local:47800', 'desk')).toBe(true);
    expect(isLocalHostName('[::1]:47800', 'desk')).toBe(true);
    expect(isLocalHostName('evil.example:47800', 'desk')).toBe(false);
    expect(isLocalHostName('192.168.1.5.evil.example', 'desk')).toBe(false);
    expect(isLocalOrigin('https://evil.example', 'desk')).toBe(false);
    expect(isLocalOrigin('null', 'desk')).toBe(false);
  });

  test('real adapters come before virtual ones', () => {
    const v4 = (address) => [{ family: 'IPv4', address, internal: false }];
    expect(lanAddresses({ 'vEthernet (WSL)': v4('172.20.0.1'), Ethernet: v4('192.168.1.5'), Public: v4('8.8.8.8') }).map(a => a.address)).toEqual(['192.168.1.5', '172.20.0.1']);
  });

  test('an empty token never matches', () => {
    expect(tokenMatches('a', 'a')).toBe(true);
    expect(tokenMatches('a', 'b')).toBe(false);
    expect(tokenMatches('', '')).toBe(false);
    expect(tokenMatches(undefined, undefined)).toBe(false);
  });
});

describe('the protocol over HTTP', () => {
  let server;
  let port;

  const send = ({ method = 'POST', path = '/mcp', headers = {}, body }) => new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (response) => {
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text ? JSON.parse(text) : null }));
    });
    request.on('error', reject);
    request.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  const rpc = (method, params = {}, headers = {}) => send({ body: { jsonrpc: '2.0', id: 1, method, params }, headers });
  const modern = (method, params = {}, name = null) => rpc(
    method,
    { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } },
    { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) }
  );

  beforeAll(async () => {
    server = new McpServer({
      info: { name: 'antler', version: '1' },
      instructions: 'Read the guide',
      token: () => TOKEN,
      listTools: () => [{ name: 'echo', inputSchema: { type: 'object' } }],
      callTool: async (name, args) => (name === 'echo' ? { content: [{ type: 'text', text: args.text }], isError: false } : null),
      listResources: () => [{ uri: 'antler://guide/overview', name: 'overview' }],
      readResource: uri => (uri === 'antler://guide/overview' ? { uri, text: 'Hello' } : null)
    });
    port = await server.start({ port: 0, localOnly: true });
  });
  afterAll(() => server.stop());

  test('older clients: initialize, then tools', async () => {
    const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(hello.body.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'antler' }, instructions: 'Read the guide' });
    expect((await send({ body: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status).toBe(202);
    expect((await rpc('tools/list')).body.result.tools).toHaveLength(1);
    expect((await rpc('tools/call', { name: 'echo', arguments: { text: 'hi' } })).body.result.content[0].text).toBe('hi');
    expect((await rpc('resources/read', { uri: 'antler://guide/overview' })).body.result.contents[0].text).toBe('Hello');
  });

  test('newest clients: discover, no initialize', async () => {
    const found = await modern('server/discover');
    expect(found.status).toBe(200);
    expect(found.body.result).toMatchObject({ resultType: 'complete', instructions: 'Read the guide' });
    expect(found.body.result.supportedVersions).toContain(MODERN);
    const called = await modern('tools/call', { name: 'echo', arguments: { text: 'hi' } }, 'echo');
    expect(called.body.result.content[0].text).toBe('hi');
  });

  test('a header that contradicts the body is refused', async () => {
    const reply = await modern('tools/call', { name: 'echo', arguments: {} }, 'another');
    expect([reply.status, reply.body.error.code]).toEqual([400, -32020]);
  });

  test('no token or a wrong one gets nothing', async () => {
    for (const authorization of ['', 'Bearer nope', TOKEN]) {
      const reply = await rpc('tools/list', {}, { authorization });
      expect(reply.status).toBe(401);
      expect(JSON.stringify(reply.body)).not.toContain('echo');
    }
  });

  test('web pages on other sites are refused, even with the token', async () => {
    expect((await rpc('tools/list', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await rpc('tools/list', {}, { host: 'evil.example' })).status).toBe(403);
  });

  test('anything else is turned down politely', async () => {
    expect((await send({ method: 'GET', body: '' })).status).toBe(405);
    expect((await send({ path: '/other', body: {} })).status).toBe(404);
    expect((await send({ body: '{nope' })).body.error.code).toBe(-32700);
    expect((await rpc('no/such')).body.error.code).toBe(-32601);
    expect((await rpc('tools/call', { name: 'missing' })).body.error).toBeTruthy();
  });
});
