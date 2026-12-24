/**
 * Request pipeline for the experimental Node webserver.
 *
 * Order of enforcement (outermost first):
 *   1. Host header allowlist   -> 421
 *   2. Request body size cap   -> 413 (per-route caps)
 *   3. Rate limit              -> 429
 *   4. Method allowlist        -> 405 (POST only on explicit routes)
 *   5. Authentication          -> 302 /login or 401 on protected routes
 *   6. Route dispatch          -> 200 / 302 / 404
 *   7. Security headers        -> applied to every response
 *
 * The webserver is deliberately Python-free: no Python process, script or
 * package is involved anywhere in this pipeline.
 */

import { applySecurityHeaders } from './security/headers.js';
import { isAllowedHost } from './security/host-guard.js';
import { handleRoot } from './routes/pages.js';
import { handleHealthz, handleReadyz } from './routes/health.js';
import { createAuthHandlers, extractToken, sendPlain } from './routes/auth.js';
import { handleToolsPage, handleApkSign } from './routes/tools.js';

/** Methods the webserver accepts. */
const GLOBAL_METHODS = Object.freeze(new Set(['GET', 'HEAD', 'OPTIONS']));

/** Routes that additionally accept POST. */
const POST_ROUTES = Object.freeze(new Set(['/login', '/tools/apk-sign', '/logout']));

/** Routes that require an authenticated session. */
const PROTECTED_ROUTES = Object.freeze(new Set(['/tools', '/tools/apk-sign', '/logout']));

/**
 * Per-route body cap. The tools route (APK uploads) gets a larger, explicit
 * cap; everything else keeps the locked default.
 */
function routeBodyLimit(pathname, config) {
  if (pathname === '/tools/apk-sign') {
    return config.toolsMaxBytes;
  }
  return config.bodyLimitBytes;
}

/**
 * @param {ReturnType<import('./config.js').loadConfig>} config
 * @param {object} deps
 * @param {ReturnType<import('./security/rate-limit.js').createRateLimiter>} deps.rateLimiter
 * @param {ReturnType<import('./security/rate-limit.js').createRateLimiter>} deps.loginLimiter
 * @param {ReturnType<import('./auth/session.js').createSessionStore>} deps.sessions
 * @param {ReturnType<import('./auth/secret-store.js').loadSecretStore> | null} deps.secretStore
 * @param {(dir: string) => string} deps.getMachineId
 * @param {{ warn: (msg: string) => void }} [deps.logger]
 * @returns {import('node:http').RequestListener}
 */
export function createRequestHandler(config, deps) {
  const { rateLimiter, loginLimiter, sessions, secretStore, getMachineId, logger = console } = deps;
  const auth = createAuthHandlers({ sessions, secretStore, getMachineId });

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  return async function handleRequest(req, res) {
    // Always apply security headers, even on early rejections.
    applySecurityHeaders(res);

    // 1. Host header allowlist (anti DNS-rebinding).
    if (!isAllowedHost(req.headers.host)) {
      sendPlain(res, 421, 'Misdirected Request');
      return;
    }

    let pathname;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      sendPlain(res, 400, 'Bad Request');
      return;
    }

    // 2. Body size cap (per-route). Drain the stream for rejected bodies.
    const method = (req.method ?? '').toUpperCase();
    const declared = Number(req.headers['content-length'] ?? 0);
    const limit = routeBodyLimit(pathname, config);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      sendPlain(res, 413, 'Request entity too large');
      return;
    }

    // 3. Rate limit per client address.
    const clientKey = req.socket?.remoteAddress ?? 'unknown';
    const limitState = rateLimiter.check(clientKey);
    if (!limitState.allowed) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil(limitState.retryAfterMs / 1000)));
      sendPlain(res, 429, 'Too Many Requests');
      return;
    }

    // 4. Method allowlist (POST is limited to explicit routes).
    if (!GLOBAL_METHODS.has(method) && !POST_ROUTES.has(pathname)) {
      res.setHeader('Allow', allowedMethodsFor(pathname));
      sendPlain(res, 405, 'Method Not Allowed');
      return;
    }

    // OPTIONS: answer with the allowed method set for this route.
    if (method === 'OPTIONS') {
      res.setHeader('Allow', allowedMethodsFor(pathname));
      res.statusCode = 204;
      res.end();
      return;
    }

    // 5. Authentication on protected routes.
    if (PROTECTED_ROUTES.has(pathname)) {
      const currentMachineId = getMachineId(config.stateDir);
      const session = sessions.getBound(extractToken(req), currentMachineId, secretStore?.machineId ?? '');
      if (session === null) {
        if (method === 'POST') {
          sendPlain(res, 401, 'Authentication required');
        } else {
          res.statusCode = 302;
          res.setHeader('Location', '/login');
          res.end();
        }
        return;
      }
    }

    // 6. Route dispatch. POST handlers consume the body themselves; GET
    // handlers get a drained (or empty) stream.
    try {
      if (method === 'POST') {
        if (pathname === '/login') {
          await auth.handleLoginSubmit(req, res, { config, loginLimiter });
          return;
        }
        if (pathname === '/logout') {
          auth.handleLogout(req, res, { sessions });
          return;
        }
        if (pathname === '/tools/apk-sign') {
          await handleApkSign(req, res, { config, logger });
          return;
        }
        sendPlain(res, 404, 'Not Found');
        return;
      }

      req.resume(); // drain any remaining body without buffering

      if (pathname === '/') {
        handleRoot(req, res);
      } else if (pathname === '/healthz') {
        handleHealthz(req, res);
      } else if (pathname === '/readyz') {
        handleReadyz(req, res);
      } else if (pathname === '/login') {
        auth.handleLoginPage(req, res, { config });
      } else if (pathname === '/tools') {
        handleToolsPage(req, res);
      } else {
        sendPlain(res, 404, 'Not Found');
      }
    } catch (error) {
      logger.warn?.(`unhandled request error: ${error?.message ?? error}`);
      if (!res.headersSent) {
        sendPlain(res, 500, 'Internal Server Error');
      } else {
        res.destroy();
      }
    }
  };
}

/**
 * Allowed methods for a path, used in Allow headers.
 * @param {string} pathname
 */
function allowedMethodsFor(pathname) {
  if (POST_ROUTES.has(pathname)) {
    return 'GET, HEAD, OPTIONS, POST';
  }
  return 'GET, HEAD, OPTIONS';
}
