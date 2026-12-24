/**
 * Minimal in-memory sliding-window rate limiter.
 *
 * Loopback-only traffic is tiny, so a simple per-key timestamp window is
 * sufficient and dependency-free.
 */

/**
 * @param {{ windowMs?: number, max?: number }} [options]
 */
export function createRateLimiter({ windowMs = 60_000, max = 120 } = {}) {
  /** @type {Map<string, number[]>} */
  const buckets = new Map();

  /**
   * @param {string} key Client address (or any stable key).
   * @returns {{ allowed: boolean, retryAfterMs?: number, remaining?: number }}
   */
  function check(key) {
    const now = Date.now();
    const cutoff = now - windowMs;

    let hits = buckets.get(key);
    if (hits === undefined) {
      hits = [];
      buckets.set(key, hits);
    }
    while (hits.length > 0 && hits[0] <= cutoff) {
      hits.shift();
    }

    if (hits.length >= max) {
      return { allowed: false, retryAfterMs: windowMs - (now - hits[0]) };
    }

    hits.push(now);
    return { allowed: true, remaining: max - hits.length };
  }

  return { check };
}
