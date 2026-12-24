import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { checkAutostart, formatRefusal } from '../src/policy/autostart-guard.js';

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-home-'));
}

test('clean home has no autostart violations', async () => {
  const home = tempHome();
  try {
    const result = await checkAutostart({ home });
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refuses a bashrc source line pointing at the webserver', async () => {
  const home = tempHome();
  try {
    fs.writeFileSync(
      path.join(home, '.bashrc'),
      'export PATH=$PATH\nsource /sdcard/woobe-node-webserver/scripts/termux-start.sh\n',
    );
    const result = await checkAutostart({ home });
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.endsWith('.bashrc')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refuses a Termux boot script', async () => {
  const home = tempHome();
  try {
    const bootDir = path.join(home, '.termux', 'boot');
    fs.mkdirSync(bootDir, { recursive: true });
    fs.writeFileSync(path.join(bootDir, 'start.sh'), 'npm --prefix woobe-node-webserver start\n');
    const result = await checkAutostart({ home });
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.includes('.termux/boot')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refuses a systemd user unit', async () => {
  const home = tempHome();
  try {
    const unitDir = path.join(home, '.config', 'systemd', 'user');
    fs.mkdirSync(unitDir, { recursive: true });
    fs.writeFileSync(
      path.join(unitDir, 'woobe-node-webserver.service'),
      '[Service]\nExecStart=/opt/woobe-node-webserver/npm start\n',
    );
    const result = await checkAutostart({ home });
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.includes('.service')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refusal message explains the policy', () => {
  const message = formatRefusal(['/home/u/.bashrc']);
  assert.match(message, /does not run under automatic activation/);
  assert.match(message, /\.bashrc/);
});
