/**
 * Strict configuration for the experimental Node webserver.
 *
 * Defaults are locked to a localhost-only, single-port run:
 *   - host:    127.0.0.1 (loopback only, anything else is rejected)
 *   - port:    7070     (the single locked default entry point)
 *
 * Validation is intentionally strict: misconfiguration fails fast at
 * startup instead of silently widening the exposure.
 *
 * The webserver is deliberately Python-free: it is a self-contained Node
 * process with zero third-party dependencies and no integration with any
 * Python stack.
 */

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Addresses the server is allowed to bind to without an explicit override. */
export const LOOPBACK_HOSTS = Object.freeze(new Set(['127.0.0.1', '::1', 'localhost']));

const LOG_LEVELS = Object.freeze(new Set(['error', 'warn', 'info', 'debug']));

/** Package root (…/packages/woobe-node-webserver). */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readInt(env, key, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(
      `${key} must be an integer between ${min} and ${max}. Got "${raw}".`,
    );
  }
  return value;
}

/**
 * Load and validate the webserver configuration from environment variables.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {Readonly<{
 *   host: string,
 *   port: number,
 *   allowNonLocal: boolean,
 *   rateLimitPerMinute: number,
 *   bodyLimitBytes: number,
 *   logLevel: 'error' | 'warn' | 'info' | 'debug',
 *   sessionTtlMinutes: number,
 *   loginAttemptsPerWindow: number,
 *   loginWindowMs: number,
 *   toolsMaxBytes: number,
 *   signerTimeoutMs: number,
 *   stateDir: string,
 *   apkSignerPath: string | null
 * }>}
 */
export function loadConfig(env = process.env) {
  const host = (env.WOOBE_NODE_HOST ?? '127.0.0.1').trim();
  if (!LOOPBACK_HOSTS.has(host)) {
    if (env.WOOBE_NODE_ALLOW_NON_LOCAL !== 'true') {
      throw new ConfigError(
        `WOOBE_NODE_HOST must be a loopback address (127.0.0.1, ::1, localhost). Got "${host}". ` +
          'Set WOOBE_NODE_ALLOW_NON_LOCAL=true only if you deliberately accept the exposure risk.',
      );
    }
  }

  const port = readInt(env, 'WOOBE_NODE_PORT', 7070, { min: 0, max: 65535 });
  const rateLimitPerMinute = readInt(env, 'WOOBE_NODE_RATE_LIMIT_PER_MINUTE', 120, {
    min: 1,
    max: 100000,
  });
  const bodyLimitBytes = readInt(env, 'WOOBE_NODE_BODY_LIMIT_BYTES', 16384, {
    min: 1,
    max: 1024 * 1024 * 1024,
  });

  const logLevel = (env.WOOBE_NODE_LOG_LEVEL ?? 'info').trim();
  if (!LOG_LEVELS.has(logLevel)) {
    throw new ConfigError(
      `WOOBE_NODE_LOG_LEVEL must be one of ${[...LOG_LEVELS].join(', ')}. Got "${logLevel}".`,
    );
  }

  // Auth / session (crypto-bound secret store, single machine + single email).
  const sessionTtlMinutes = readInt(env, 'WOOBE_NODE_SESSION_TTL_MINUTES', 480, {
    min: 1,
    max: 60 * 24 * 7,
  });
  const loginAttemptsPerWindow = readInt(env, 'WOOBE_NODE_LOGIN_ATTEMPTS_PER_WINDOW', 10, {
    min: 1,
    max: 100000,
  });
  const loginWindowMs = readInt(env, 'WOOBE_NODE_LOGIN_WINDOW_MINUTES', 15, {
    min: 1,
    max: 60 * 24,
  }) * 60_000;

  // Tools (APK signer uploads can be large APK archives).
  const toolsMaxBytes = readInt(env, 'WOOBE_NODE_TOOLS_MAX_MB', 256, {
    min: 1,
    max: 4096,
  }) * 1024 * 1024;
  const signerTimeoutMs = readInt(env, 'WOOBE_NODE_SIGNER_TIMEOUT_SECONDS', 180, {
    min: 1,
    max: 3600,
  }) * 1000;

  const stateDir = (env.WOOBE_NODE_STATE_DIR ?? path.join(PACKAGE_ROOT, '.state'))
    .trim()
    .replace(/[/\\]+$/, '');

  const apkSignerPath =
    env.WOOBE_NODE_APKSIGNER_PATH?.trim() ||
    env.WOOBE_NODE_APKSIGNER_PATH === ''
      ? (env.WOOBE_NODE_APKSIGNER_PATH?.trim() || null)
      : null;

  return Object.freeze({
    host,
    port,
    allowNonLocal: env.WOOBE_NODE_ALLOW_NON_LOCAL === 'true' && !LOOPBACK_HOSTS.has(host),
    rateLimitPerMinute,
    bodyLimitBytes,
    logLevel,
    sessionTtlMinutes,
    loginAttemptsPerWindow,
    loginWindowMs,
    toolsMaxBytes,
    signerTimeoutMs,
    stateDir,
    apkSignerPath,
  });
}

export { os };
