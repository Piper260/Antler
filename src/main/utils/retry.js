// src/main/utils/retry.js - trying a download again when the failure looks
// temporary: the connection dropped, it stalled, the file arrived short, or
// the site answered 429 or 5xx. A 403 or 404 will not change, so it fails
// at once.

/** Whether an error from a request is worth another try. */
function isTemporary(error) {
  const status = error?.status;
  if (!status) return true; // no answer at all: network, stall, cut short
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Runs `attempt` until it succeeds, up to `tries` times, waiting 1s, 2s, 4s...
 * between tries. The last error is thrown, with `attempts` set on it.
 * @param {(n: number) => Promise<T>} attempt - n counts from 1
 */
async function withRetries(attempt, { tries = 3, baseDelay = 1000, sleep = ms => new Promise(r => setTimeout(r, ms)), onRetry } = {}) {
  for (let n = 1; ; n++) {
    try {
      return await attempt(n);
    } catch (error) {
      if (n >= tries || !isTemporary(error)) {
        error.attempts = n;
        throw error;
      }
      onRetry?.(error, n);
      await sleep(baseDelay * 2 ** (n - 1));
    }
  }
}

module.exports = { withRetries, isTemporary };
