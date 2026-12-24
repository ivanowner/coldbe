/**
 * Login secret store.
 *
 * This is deliberately NOT a reversible vault (an openssl-style vault stays
 * decryptable). The secret is only ever captured from a terminal prompt and
 * stored as a salted scrypt hash:
 *   - plaintext password never persisted, never logged, never in env vars
 *   - verification is a cryptographic check (timing-safe compare)
 *   - the store is a single identity: one email, one machine ID
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const STATE_FILE = 'login.json';
const SCRYPT_KEYLEN = 64;

/**
 * Hash a password with a random salt.
 * @param {string} password
 * @returns {{ salt: string, hash: string }}
 */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return { salt, hash };
}

/**
 * Verify a password against a stored salted scrypt hash (timing-safe).
 * @param {string} password
 * @param {{ salt: string, hash: string }} stored
 * @returns {boolean}
 */
export function verifyPassword(password, stored) {
  try {
    const candidate = scryptSync(password, stored.salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(stored.hash, 'hex');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

/**
 * Load the secret store from the state directory, or null if unconfigured.
 * @param {string} stateDir
 * @returns {{ email: string, salt: string, hash: string, machineId: string, createdAt: string } | null}
 */
export function loadSecretStore(stateDir) {
  try {
    const raw = fs.readFileSync(path.join(stateDir, STATE_FILE), 'utf8');
    const data = JSON.parse(raw);
    if (
      typeof data?.email === 'string' &&
      typeof data?.salt === 'string' &&
      typeof data?.hash === 'string' &&
      typeof data?.machineId === 'string'
    ) {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Persist the secret store. Directory 0700, file 0600, never world-readable.
 *
 * @param {string} stateDir
 * @param {{ email: string, password: string, machineId: string }} identity
 */
export function saveSecretStore(stateDir, { email, password, machineId }) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const { salt, hash } = hashPassword(password);
  const data = {
    email: email.trim().toLowerCase(),
    salt,
    hash,
    machineId: String(machineId).trim().toLowerCase(),
    createdAt: new Date().toISOString(),
  };
  const file = path.join(stateDir, STATE_FILE);
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // best effort
  }
  return data;
}

/**
 * Delete the secret store (used when rotating credentials).
 * @param {string} stateDir
 */
export function clearSecretStore(stateDir) {
  try {
    fs.rmSync(path.join(stateDir, STATE_FILE), { force: true });
  } catch {
    // best effort
  }
}
