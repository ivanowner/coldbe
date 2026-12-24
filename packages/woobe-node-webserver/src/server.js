/**
 * HTTP server wiring for the experimental Node webserver.
 */

import http from 'node:http';

import { loadConfig } from './config.js';
import { createRateLimiter } from './security/rate-limit.js';
import { createRequestHandler } from './app.js';
import { createSessionStore } from './auth/session.js';
import { loadSecretStore } from './auth/secret-store.js';
import { getMachineId } from './auth/machine-id.js';

/**
 * Create an unstarted server from a validated config.
 *
 * @param {ReturnType<typeof loadConfig>} config
 * @param {{ logger?: typeof console, secretStore?: object | null }} [deps]
 * @returns {http.Server}
 */
export function createServer(config, { logger = console, secretStore = null } = {}) {
  const rateLimiter = createRateLimiter({ max: config.rateLimitPerMinute });
  const loginLimiter = createRateLimiter({
    windowMs: config.loginWindowMs,
    max: config.loginAttemptsPerWindow,
  });
  const sessions = createSessionStore({ ttlMinutes: config.sessionTtlMinutes });

  const resolvedSecretStore = secretStore ?? loadSecretStore(config.stateDir);

  const handler = createRequestHandler(config, {
    rateLimiter,
    loginLimiter,
    sessions,
    secretStore: resolvedSecretStore,
    getMachineId,
    logger,
  });

  return http.createServer(handler);
}

/**
 * Start the server on the configured host/port and resolve once listening.
 *
 * @param {ReturnType<typeof loadConfig>} config
 * @param {{ logger?: typeof console, secretStore?: object | null }} [deps]
 * @returns {Promise<http.Server>}
 */
export async function startServer(config, { logger = console, secretStore = null } = {}) {
  const server = createServer(config, { logger, secretStore });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(config.port, config.host);
  });

  const address = server.address();
  if (address && typeof address === 'object') {
    logger.info?.(`listening on http://${config.host}:${address.port}`);
  }
  return server;
}
