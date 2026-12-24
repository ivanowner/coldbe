/**
 * Auth routes: sign-in page, credential verification, sign-out.
 *
 * Verification is a cryptographic check against the terminal-configured
 * secret store (salted scrypt hash, timing-safe compare). Failed attempts
 * return a generic message so the email cannot be enumerated.
 */

import { renderLoginPage } from './pages.js';
import { verifyPassword } from '../auth/secret-store.js';

export const SESSION_COOKIE = 'wnws_session';

/**
 * Parse cookies from a Cookie header.
 * @param {string | undefined} header
 * @returns {Record<string, string>}
 */
export function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

/**
 * Extract the session token from cookie or Authorization header.
 * @param {import('node:http').IncomingMessage} req
 * @returns {string | null}
 */
export function extractToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) {
    return cookies[SESSION_COOKIE];
  }
  const auth = req.headers.authorization;
  const match = /^Bearer\s+(.+)$/i.exec(auth ?? '');
  return match ? match[1].trim() : null;
}

/**
 * Build the session Set-Cookie value.
 * @param {string} token
 * @param {number} maxAgeSeconds
 * @returns {string}
 */
export function sessionCookie(token, maxAgeSeconds) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

/** Clear the session cookie. */
export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

/**
 * Parse an application/x-www-form-urlencoded body (login form).
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @returns {Promise<Record<string, string>>}
 */
export function readForm(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('form body exceeds the size cap'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      /** @type {Record<string, string>} */
      const out = {};
      for (const [key, value] of new URLSearchParams(raw)) {
        out[key] = value;
      }
      resolve(out);
    });
    req.on('error', reject);
  });
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps
 * @param {ReturnType<import('../auth/session.js').createSessionStore>} deps.sessions
 * @param {ReturnType<import('../auth/secret-store.js').loadSecretStore>} deps.secretStore
 * @param {(dir: string) => string} deps.getMachineId
 */
export function createAuthHandlers({ sessions, secretStore, getMachineId }) {
  return {
    /** GET /login */
    handleLoginPage(req, res, { config }) {
      const token = extractToken(req);
      const currentMachineId = getMachineId(config.stateDir);
      if (sessions.getBound(token, currentMachineId, secretStore?.machineId ?? '') !== null) {
        res.statusCode = 302;
        res.setHeader('Location', '/tools');
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(renderLoginPage());
    },

    /**
     * POST /login
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {object} deps
     * @param {ReturnType<import('../auth/rate-limit.js').createRateLimiter>} deps.loginLimiter
     */
    async handleLoginSubmit(req, res, { config, loginLimiter }) {
      const clientKey = req.socket?.remoteAddress ?? 'unknown';
      const limit = loginLimiter.check(`login:${clientKey}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', Math.max(1, Math.ceil(limit.retryAfterMs / 1000)));
        sendPlain(res, 429, 'Too Many Requests');
        return;
      }

      if (!secretStore) {
        sendPlain(res, 503, 'Login is not configured on this device yet');
        return;
      }

      let form;
      try {
        form = await readForm(req, config.bodyLimitBytes);
      } catch (error) {
        sendPlain(res, error.statusCode ?? 400, error.message);
        return;
      }

      const email = String(form.email ?? '').trim().toLowerCase();
      const password = String(form.password ?? '');

      const matchesEmail = email === secretStore.email;
      const passwordOk = verifySafe(password, secretStore);
      const ok = matchesEmail && passwordOk;

      if (!ok) {
        sendPlain(res, 401, 'Invalid credentials');
        return;
      }

      const { token, expiresAt } = sessions.create(secretStore.email);
      const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      res.statusCode = 302;
      res.setHeader('Location', '/tools');
      res.setHeader('Set-Cookie', sessionCookie(token, maxAge));
      res.end();
    },

    /** POST /logout */
    handleLogout(req, res, { sessions }) {
      const token = extractToken(req);
      if (token) {
        sessions.destroy(token);
      }
      res.statusCode = 302;
      res.setHeader('Location', '/');
      res.setHeader('Set-Cookie', clearSessionCookie());
      res.end();
    },
  };
}

/**
 * Verify a password against the stored salted scrypt hash.
 * @param {string} password
 * @param {{ email: string, salt: string, hash: string }} stored
 * @returns {boolean}
 */
function verifySafe(password, stored) {
  return verifyPassword(password, stored);
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string} message
 */
export function sendPlain(res, status, message) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(message);
}
