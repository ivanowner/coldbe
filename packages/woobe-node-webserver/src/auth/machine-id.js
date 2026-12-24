/**
 * Device machine-ID resolution and lock.
 *
 * The webserver locks to a single machine ID. The identity captured when the
 * login secret store is created is re-checked on every protected request; if
 * the machine ID changes (device swap, reimage, manual tampering), every
 * session is rejected.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const ID_FILES = ['/etc/machine-id', '/var/lib/dbus/machine-id'];

/**
 * Resolve the current machine ID of this device.
 *
 * Order: Node's os.machineId() (reads the system ID where available),
 * then the well-known ID files, then a locally generated ID persisted in the
 * state directory (Termux/Android typically have no system machine-id).
 *
 * @param {string} stateDir
 * @returns {string} normalized (lowercase) machine ID
 */
export function getMachineId(stateDir) {
  const candidates = [];

  try {
    candidates.push(os.machineId());
  } catch {
    // os.machineId() throws on platforms without a machine-id source.
  }
  for (const file of ID_FILES) {
    try {
      candidates.push(fs.readFileSync(file, 'utf8'));
    } catch {
      // ignore missing files
    }
  }

  for (const candidate of candidates) {
    const value = String(candidate ?? '').trim().toLowerCase();
    if (value) {
      return value;
    }
  }

  // Fallback: generate and persist locally (state dir is created 0700).
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  } catch {
    // If even the state dir cannot be created, use an ephemeral ID.
  }
  const file = path.join(stateDir, 'machine-id');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim().toLowerCase();
    if (existing) {
      return existing;
    }
  } catch {
    // not present yet
  }
  const generated = randomUUID().toLowerCase();
  try {
    fs.writeFileSync(file, `${generated}\n`, { mode: 0o600 });
  } catch {
    // fall through: still return the generated value for this run
  }
  return generated;
}

/**
 * @param {string} machineId
 * @returns {boolean}
 */
export function machineIdsMatch(machineId, lockedMachineId) {
  return String(machineId ?? '').trim().toLowerCase() === String(lockedMachineId ?? '').trim().toLowerCase();
}
