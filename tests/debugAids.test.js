const { scrub } = require('../src/main/utils/logFile');
const { errorText } = require('../src/main/utils/errorText');
const { withRetries, isTemporary } = require('../src/main/utils/retry');

describe('scrub', () => {
  test('hides the home folder in every spelling', () => {
    const home = 'C:\\Users\\Someone';
    expect(scrub('saved C:\\Users\\Someone\\AppData\\x.log', home)).toBe('saved ~\\AppData\\x.log');
    expect(scrub('saved C:/Users/Someone/AppData/x.log', home)).toBe('saved ~/AppData/x.log');
  });

  test('blanks logins, keys and headers', () => {
    expect(scrub('GET https://e621.net/posts.json?login=me&api_key=abc123&tags=x', '/h')).toBe('GET https://e621.net/posts.json?login=***&api_key=***&tags=x');
    expect(scrub('Authorization: Basic abcdef', '/h')).toBe('Authorization: ***');
    expect(scrub('Antler/1.12.0 (by someone on e621)', '/h')).toBe('Antler/1.12.0 (by *** on e621)');
  });
});

describe('errorText', () => {
  test('adds the cause to the friendly summary', () => {
    const error = Object.assign(new Error('E621 API Error: 401 Unauthorized'), { userMessage: 'Authentication failed.', status: 401 });
    expect(errorText(error)).toBe('Authentication failed. - E621 API Error: 401 Unauthorized');
  });
  test('adds the status when nothing mentions it', () => {
    expect(errorText(Object.assign(new Error('Refused'), { status: 403 }))).toBe('Refused - HTTP 403');
    expect(errorText(new Error('Network error (ENOTFOUND)'))).toBe('Network error (ENOTFOUND)');
  });
});

describe('withRetries', () => {
  const quick = { sleep: async () => {} };
  const http = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

  test('tries again after a dropped connection or a busy server', async () => {
    const attempt = jest.fn()
      .mockRejectedValueOnce(new Error('Download stalled'))
      .mockRejectedValueOnce(http(503))
      .mockResolvedValue('file');
    expect(await withRetries(attempt, quick)).toBe('file');
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  test('gives up at once on an answer that will not change', async () => {
    const attempt = jest.fn().mockRejectedValue(http(404));
    await expect(withRetries(attempt, quick)).rejects.toMatchObject({ status: 404, attempts: 1 });
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  test('stops after three tries, waiting longer each time', async () => {
    const waits = [];
    const attempt = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(withRetries(attempt, { sleep: async ms => { waits.push(ms); } })).rejects.toMatchObject({ attempts: 3 });
    expect(waits).toEqual([1000, 2000]);
    expect(isTemporary(http(429))).toBe(true);
    expect(isTemporary(http(403))).toBe(false);
  });
});
