/**
 * Entry point for the experimental localhost-only Node webserver.
 *
 * Startup sequence:
 *   1. Refuse to run under any autostart mechanism (crontab, watchdog, boot,
 *      profile source line).
 *   2. Load or interactively configure the crypto-bound secret store
 *      (email + password entered in the terminal, echo off).
 *   3. Start the single locked-port server on loopback.
 *
 * Any startup failure (bad config, port in use, autostart refusal) exits
 * non-zero without starting anything.
 */

import { loadConfig, ConfigError } from './config.js';
import { startServer } from './server.js';
import { checkAutostart, formatRefusal } from './policy/autostart-guard.js';
import { loadSecretStore, saveSecretStore } from './auth/secret-store.js';
import { getMachineId } from './auth/machine-id.js';
import { promptVisible, promptHidden } from './auth/prompt.js';

const LOG_LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

/**
 * @param {string} level
 * @param {'error' | 'warn' | 'info' | 'debug'} kind
 */
function makeLogger(level) {
  const threshold = LOG_LEVELS[level] ?? LOG_LEVELS.info;
  const emit = (kind, message) => {
    if (LOG_LEVELS[kind] > threshold) return;
    const line = JSON.stringify({ ts: new Date().toISOString(), level: kind, msg: message });
    if (kind === 'error' || kind === 'warn') {
      console.error(line);
    } else {
      console.log(line);
    }
  };
  return {
    error: (m) => emit('error', m),
    warn: (m) => emit('warn', m),
    info: (m) => emit('info', m),
    debug: (m) => emit('debug', m),
  };
}

/**
 * Interactively configure the secret store from the terminal.
 * Passwords are entered with echo off and never persisted in plaintext.
 *
 * @param {string} stateDir
 * @returns {Promise<object>}
 */
async function configureSecretStore(stateDir) {
  const email = await promptVisible('Configure login email: ');
  if (!email.trim()) {
    throw new Error('email must not be empty');
  }
  const password = await promptHidden('Configure login password: ');
  if (!password) {
    throw new Error('password must not be empty');
  }
  const confirm = await promptHidden('Confirm login password: ');
  if (password !== confirm) {
    throw new Error('passwords do not match');
  }
  const machineId = getMachineId(stateDir);
  return saveSecretStore(stateDir, { email, password, machineId });
}

async function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`configuration error: ${error.message}`);
      process.exit(2);
    }
    throw error;
  }

  const logger = makeLogger(config.logLevel);

  // 1. Autostart refusal: crontab / watchdog / boot / profile sourcing.
  const autostart = await checkAutostart();
  if (!autostart.ok) {
    console.error(formatRefusal(autostart.violations));
    process.exit(3);
  }

  // 2. Secret store: load, or interactively configure from the terminal.
  let secretStore = loadSecretStore(config.stateDir);
  if (secretStore === null) {
    if (process.stdin.isTTY) {
      logger.info('no login configured yet — set it up from the terminal');
      secretStore = await configureSecretStore(config.stateDir);
      logger.info(`login configured for ${secretStore.email} (machine ID locked)`);
    } else {
      logger.warn(
        'no login configured and stdin is not a terminal: running without auth; tools are disabled',
      );
    }
  } else {
    const currentMachineId = getMachineId(config.stateDir);
    if (currentMachineId !== secretStore.machineId) {
      logger.warn('machine ID changed since the login was configured — sessions will be rejected');
    } else {
      logger.info(`login loaded for ${secretStore.email} (machine ID locked)`);
    }
  }

  // 3. Start the single-port server.
  const server = await startServer(config, { logger, secretStore });

  /** @param {NodeJS.Signals} signal */
  const shutdown = (signal) => {
    logger.warn(`received ${signal}, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`port already in use on ${process.env.WOOBE_NODE_HOST ?? '127.0.0.1'} — nothing is started`);
  } else {
    console.error(`failed to start webserver: ${error?.message ?? error}`);
  }
  process.exit(1);
});
