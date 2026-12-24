/**
 * APK signer orchestration.
 *
 * Signs APKs with the local `apksigner` binary (no third-party npm packages,
 * no network). The keystore password is passed to the child process through
 * an isolated environment variable — never on the command line, never in
 * logs. All work happens in a private temp directory that is always removed.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export class SignerError extends Error {
  constructor(message, { userSafe = true, cause } = {}) {
    super(message);
    this.name = 'SignerError';
    this.userSafe = userSafe;
    if (cause) this.cause = cause;
  }
}

/** Random env var name used to hand the keystore password to apksigner. */
const KS_PASS_ENV = 'WOOBE_KS_PASS_VALUE';

let signerCache = null;

/**
 * Locate and probe the apksigner binary.
 * @param {string | null} configuredPath
 * @returns {Promise<string | null>} absolute/executable path or null when absent
 */
export async function detectApkSigner(configuredPath = null) {
  if (signerCache !== null) return signerCache;

  const candidates = configuredPath ? [configuredPath] : ['apksigner'];
  for (const candidate of candidates) {
    const result = await new Promise((resolve) => {
      const proc = spawn(candidate, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      proc.stdout.on('data', (c) => {
        out += c;
      });
      proc.stderr.on('data', (c) => {
        out += c;
      });
      proc.on('error', () => resolve(null));
      proc.on('close', (code) => resolve(code === 0 ? candidate : null));
    });
    if (result !== null) {
      signerCache = result;
      return result;
    }
  }
  return null;
}

/** Forget the cached signer probe (tests / after installation). */
export function resetSignerCache() {
  signerCache = null;
}

/**
 * Best-effort zipalign. Returns the path to use as signing input:
 * the aligned file when zipalign exists, otherwise the original.
 * @param {string} apkPath
 * @param {string} workDir
 * @returns {Promise<string>}
 */
async function zipalignIfPossible(apkPath, workDir) {
  const alignedPath = path.join(workDir, `aligned-${Date.now()}.apk`);
  const result = await new Promise((resolve) => {
    const proc = spawn('zipalign', ['-p', '-f', '4', apkPath, alignedPath], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    proc.stderr.on('data', (c) => {
      err += c;
    });
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => resolve(code === 0 ? alignedPath : null));
  });
  return result ?? apkPath;
}

/**
 * Remove any occurrence of the keystore password from text output.
 * @param {string} text
 * @param {string} secret
 * @returns {string}
 */
function scrubSecret(text, secret) {
  if (!secret) return text;
  return text.split(secret).join('***');
}

/**
 * Run apksigner for one signing operation.
 * @param {string} signerPath
 * @param {{ apkPath: string, ksPath: string, ksPassword: string, alias: string | null, outPath: string, timeoutMs: number }} input
 * @returns {Promise<void>}
 */
function runApkSigner(signerPath, { apkPath, ksPath, ksPassword, alias, outPath, timeoutMs }) {
  const args = [
    'sign',
    '--ks',
    ksPath,
    '--ks-pass',
    `env:${KS_PASS_ENV}`,
    '--out',
    outPath,
    apkPath,
  ];
  if (alias) {
    args.push('--ks-key-alias', alias);
  }

  return new Promise((resolve, reject) => {
    const proc = spawn(signerPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, [KS_PASS_ENV]: ksPassword },
    });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => {
      stdout += c;
    });
    proc.stderr.on('data', (c) => {
      stderr += c;
    });

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new SignerError('signing timed out', { userSafe: true }));
    }, timeoutMs);

    proc.on('error', (error) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT') {
        reject(
          new SignerError(
            'apksigner is not installed. On Termux run: pkg install apksigner (zipalign is also recommended).',
          ),
        );
      } else {
        reject(new SignerError(`failed to run apksigner: ${error.message}`, { userSafe: false }));
      }
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const cleaned = scrubSecret(`${stdout}\n${stderr}`, ksPassword).trim();
      reject(
        new SignerError(
          `apksigner failed (exit ${code}).${cleaned ? ` ${cleaned.split('\n').slice(0, 4).join(' ')}` : ''}`,
          { userSafe: true },
        ),
      );
    });
  });
}

/**
 * Sign an APK.
 *
 * @param {{
 *   apkPath: string,
 *   ksPath: string,
 *   ksPassword: string,
 *   alias: string | null,
 *   signerPath: string | null,
 *   timeoutMs: number,
 * }} input
 * @returns {Promise<{ outPath: string }>}
 */
export async function signApk({ apkPath, ksPath, ksPassword, alias, signerPath, timeoutMs }) {
  const signer = await detectApkSigner(signerPath);
  if (signer === null) {
    throw new SignerError(
      'apksigner is not installed. On Termux run: pkg install apksigner (zipalign is also recommended).',
    );
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'woobe-node-signer-'));
  fs.chmodSync(workDir, 0o700);
  try {
    const inputPath = await zipalignIfPossible(apkPath, workDir);
    const outPath = path.join(workDir, 'signed.apk');
    await runApkSigner(signer, { apkPath: inputPath, ksPath, ksPassword, alias, outPath, timeoutMs });
    return { outPath };
  } catch (error) {
    if (error instanceof SignerError) throw error;
    throw new SignerError(`signing failed: ${error.message}`, { userSafe: false });
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
}
