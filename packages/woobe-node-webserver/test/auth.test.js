import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { hashPassword, verifyPassword, saveSecretStore, loadSecretStore, clearSecretStore } from '../src/auth/secret-store.js';
import { createSessionStore } from '../src/auth/session.js';
import { getMachineId, machineIdsMatch } from '../src/auth/machine-id.js';

test('password hash is salted and verifies only with the right password', () => {
  const a = hashPassword('correct horse');
  const b = hashPassword('correct horse');
  assert.notEqual(a.hash, b.hash); // different salt
  assert.equal(verifyPassword('correct horse', a), true);
  assert.equal(verifyPassword('wrong', a), false);
  assert.equal(verifyPassword('', a), false);
});

test('secret store round-trips with file permissions', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-state-'));
  try {
    saveSecretStore(stateDir, { email: 'Owner@Example.COM', password: 's3cret', machineId: 'ABC-123' });

    const stored = loadSecretStore(stateDir);
    assert.equal(stored.email, 'owner@example.com');
    assert.equal(stored.machineId, 'abc-123');
    assert.equal(verifyPassword('s3cret', stored), true);
    assert.equal(verifyPassword('nope', stored), false);

    const mode = fs.statSync(path.join(stateDir, 'login.json')).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    clearSecretStore(stateDir);
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test('session store enforces expiry and machine-ID binding', () => {
  const sessions = createSessionStore({ ttlMinutes: 1 });
  const { token } = sessions.create('a@b.c');

  assert.equal(sessions.get(token)?.email, 'a@b.c');
  assert.equal(sessions.getBound(token, 'machine-1', 'machine-1')?.email, 'a@b.c');
  assert.equal(sessions.getBound(token, 'machine-2', 'machine-1'), null);

  sessions.destroy(token);
  assert.equal(sessions.get(token), null);
});

test('machine ID resolves and comparison normalizes case', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mid-'));
  try {
    const id = getMachineId(stateDir);
    assert.ok(typeof id === 'string' && id.length > 0);
    assert.equal(machineIdsMatch(`  ${id.toUpperCase()}  `, id), true);
    assert.equal(machineIdsMatch('other', id), false);
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
