#!/usr/bin/env node
/**
 * CLI: configure or rotate the login secret store.
 *
 * The password is entered in the terminal with echo off and is stored only
 * as a salted scrypt hash (never plaintext). Run it whenever the secret
 * store needs to be set up or changed:
 *
 *   node scripts/signin.js
 */

import { loadConfig, ConfigError } from '../src/config.js';
import { saveSecretStore, loadSecretStore, clearSecretStore } from '../src/auth/secret-store.js';
import { getMachineId } from '../src/auth/machine-id.js';
import { promptVisible, promptHidden } from '../src/auth/prompt.js';

async function main() {
  const config = loadConfig(process.env);

  const existing = loadSecretStore(config.stateDir);
  if (existing !== null) {
    console.log(`An existing login is configured (${existing.email}).`);
    const answer = (await promptVisible('Rotate it? (yes/no): ')).trim().toLowerCase();
    if (answer !== 'yes') {
      console.log('No changes made.');
      return;
    }
    clearSecretStore(config.stateDir);
  }

  const email = await promptVisible('Login email: ');
  if (!email.trim()) {
    console.error('email must not be empty');
    process.exit(1);
  }
  const password = await promptHidden('Login password: ');
  if (!password) {
    console.error('password must not be empty');
    process.exit(1);
  }
  const confirm = await promptHidden('Confirm password: ');
  if (password !== confirm) {
    console.error('passwords do not match');
    process.exit(1);
  }

  const machineId = getMachineId(config.stateDir);
  const saved = saveSecretStore(config.stateDir, { email, password, machineId });
  console.log(
    `Login configured for ${saved.email} — machine ID ${saved.machineId} is locked to this device.`,
  );
}

main().catch((error) => {
  if (error instanceof ConfigError) {
    console.error(`configuration error: ${error.message}`);
    process.exit(2);
  }
  console.error(`signin failed: ${error?.message ?? error}`);
  process.exit(1);
});
