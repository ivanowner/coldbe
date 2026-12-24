/**
 * Health endpoints for local probes and orchestration.
 *
 * These are informational only — they never expose configuration, versions
 * or internal state beyond a fixed status string.
 */

/**
 * Handle `GET /healthz` — process is alive.
 * @param {import('node:http').IncomingMessage} _req
 * @param {import('node:http').ServerResponse} res
 */
export function handleHealthz(_req, res) {
  sendJson(res, 200, { status: 'ok' });
}

/**
 * Handle `GET /readyz` — the server is able to accept requests.
 * @param {import('node:http').IncomingMessage} _req
 * @param {import('node:http').ServerResponse} res
 */
export function handleReadyz(_req, res) {
  sendJson(res, 200, { status: 'ready' });
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {object} body
 */
function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
