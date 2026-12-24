/**
 * Host header allowlist guard.
 *
 * Because the webserver binds to loopback only, it must also only answer
 * requests whose Host header points at loopback. This blocks DNS-rebinding
 * style attempts to reach the local server through an external hostname.
 */

const ALLOWED_HOSTS = Object.freeze(new Set(['127.0.0.1', 'localhost', '::1']));

/**
 * Extract the bare hostname from a Host header value, handling:
 *   127.0.0.1        -> 127.0.0.1
 *   127.0.0.1:7070   -> 127.0.0.1
 *   localhost        -> localhost
 *   [::1]:7070       -> ::1
 *   ::1             -> ::1
 *
 * @param {string | undefined} hostHeader
 * @returns {string | null}
 */
export function normalizeHost(hostHeader) {
  if (!hostHeader) {
    return null;
  }
  const value = hostHeader.trim();
  if (value.startsWith('[')) {
    // IPv6 literal with optional port: [::1]:7070
    const closing = value.indexOf(']');
    return closing === -1 ? null : value.slice(1, closing);
  }
  if (value.includes(':')) {
    return value.slice(0, value.indexOf(':'));
  }
  return value;
}

/**
 * @param {string | undefined} hostHeader
 * @returns {boolean}
 */
export function isAllowedHost(hostHeader) {
  const host = normalizeHost(hostHeader);
  return host !== null && ALLOWED_HOSTS.has(host);
}
