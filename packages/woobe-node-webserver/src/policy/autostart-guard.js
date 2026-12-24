/**
 * Autostart refusal policy.
 *
 * The webserver refuses to run under any automatic activation mechanism:
 * crontab entries, watchdogs, boot scripts, or `source` lines injected into
 * shell profiles. It is started explicitly and only when asked.
 *
 * The guard scans the usual locations and reports violations so the process
 * can refuse to start.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * Pattern that identifies references to this webserver in autostart surfaces.
 */
const PATTERN = /woobe[-_]node[-_]webserver|@woobe\/node-webserver|woobe-node-signer|termux-start\.sh|termux-setup\.sh/i;

/**
 * @param {string} home
 * @returns {string[]} paths of profile files that reference the webserver
 */
function scanProfileFiles(home) {
  const violations = [];
  const profiles = [
    '.bashrc',
    '.bash_profile',
    '.profile',
    '.zshrc',
    '.bash_aliases',
    '.bash_login',
  ];
  for (const name of profiles) {
    const file = path.join(home, name);
    try {
      const content = fs.readFileSync(file, 'utf8');
      if (PATTERN.test(content)) {
        violations.push(file);
      }
    } catch {
      // not present
    }
  }
  return violations;
}

/**
 * @param {string} home
 * @returns {string[]} boot files (Termux/Android and systemd user units)
 */
function scanBootFiles(home) {
  const violations = [];
  const bootDir = path.join(home, '.termux', 'boot');
  try {
    for (const entry of fs.readdirSync(bootDir)) {
      const file = path.join(bootDir, entry);
      try {
        if (PATTERN.test(fs.readFileSync(file, 'utf8'))) {
          violations.push(file);
        }
      } catch {
        // not readable
      }
    }
  } catch {
    // no Termux boot dir
  }

  const systemdDir = path.join(home, '.config', 'systemd', 'user');
  try {
    for (const entry of fs.readdirSync(systemdDir)) {
      const file = path.join(systemdDir, entry);
      try {
        if (PATTERN.test(fs.readFileSync(file, 'utf8'))) {
          violations.push(file);
        }
      } catch {
        // not readable
      }
    }
  } catch {
    // no systemd user dir
  }

  return violations;
}

/**
 * Inspect the user crontab for references to this webserver.
 * @returns {Promise<string[]>}
 */
function scanCrontab() {
  return new Promise((resolve) => {
    const proc = spawn('crontab', ['-l'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    proc.stdout.on('data', (chunk) => {
      out += chunk;
    });
    proc.on('error', () => resolve([]));
    proc.on('close', (code) => {
      if (code !== 0) {
        resolve([]);
        return;
      }
      resolve(out.split('\n').filter((line) => PATTERN.test(line)).map((line) => `crontab: ${line.trim()}`));
    });
  });
}

/**
 * Run the autostart refusal scan.
 * @param {{ home?: string }} [options]
 * @returns {Promise<{ ok: boolean, violations: string[] }>}
 */
export async function checkAutostart({ home = process.env.HOME || process.env.USERPROFILE || '' } = {}) {
  const violations = [];
  if (home) {
    violations.push(...scanProfileFiles(home));
    violations.push(...scanBootFiles(home));
  }
  violations.push(...(await scanCrontab()));

  return { ok: violations.length === 0, violations };
}

/**
 * Format a refusal message for startup logs.
 * @param {string[]} violations
 * @returns {string}
 */
export function formatRefusal(violations) {
  return [
    'autostart refusal: this webserver does not run under automatic activation.',
    'Detected references in:',
    ...violations.map((v) => `  - ${v}`),
    'Remove the crontab entry / watchdog / boot script / profile source line,',
    'then start the webserver explicitly (for example: npm start).',
  ].join('\n');
}
