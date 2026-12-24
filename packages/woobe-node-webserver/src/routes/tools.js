/**
 * Tools routes: the local APK signer.
 *
 * Uploaded APK and keystore are spooled to a private temp directory (0700,
 * files 0600), signed with the local apksigner binary, streamed back as a
 * download, and the temp directory is removed in all cases.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { renderToolsPage } from './pages.js';
import { sendPlain } from './auth.js';
import { parseMultipart, extractBoundary, cleanupTempDir, MultipartError } from '../security/multipart.js';
import { signApk, SignerError } from './apk-signer.js';

const APPROVED_APK = /\.apk$/i;
const APPROVED_KEYSTORE = /\.(jks|p12|keystore|ks)$/i;

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps
 * @param {ReturnType<import('../config.js').loadConfig>} deps.config
 */
export function handleToolsPage(_req, res) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(renderToolsPage());
}

/**
 * POST /tools/apk-sign (multipart/form-data)
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps
 * @param {ReturnType<import('../config.js').loadConfig>} deps.config
 */
export async function handleApkSign(req, res, { config, logger = console }) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'woobe-node-tools-'));
  fs.chmodSync(tempDir, 0o700);

  try {
    const contentType = req.headers['content-type'];
    const boundary = extractBoundary(contentType);
    if (!boundary) {
      sendPlain(res, 400, 'multipart/form-data required');
      return;
    }

    const { fields, files } = await parseMultipart(req, {
      boundary,
      tempDir,
      maxBytes: config.toolsMaxBytes,
      fieldMaxBytes: 64 * 1024,
      maxParts: 8,
    });

    const apk = files.find((f) => f.field === 'apk' && APPROVED_APK.test(f.filename));
    const keystore = files.find((f) => f.field === 'keystore' && APPROVED_KEYSTORE.test(f.filename));

    if (!apk || !keystore) {
      sendPlain(res, 400, 'An APK file and a keystore file are required');
      return;
    }

    const ksPassword = String(fields.ksPassword ?? '');
    if (!ksPassword) {
      sendPlain(res, 400, 'Keystore password is required');
      return;
    }
    const alias = fields.ksAlias?.trim() ? fields.ksAlias.trim() : null;

    const { outPath } = await signApk({
      apkPath: apk.path,
      ksPath: keystore.path,
      ksPassword,
      alias,
      signerPath: config.apkSignerPath,
      timeoutMs: config.signerTimeoutMs,
    });

    const data = fs.readFileSync(outPath);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="signed.apk"',
    );
    res.setHeader('Content-Length', String(data.length));
    res.end(data);
  } catch (error) {
    if (error instanceof MultipartError) {
      sendPlain(res, 413, error.message);
      return;
    }
    if (error instanceof SignerError) {
      sendPlain(res, error.userSafe ? 503 : 500, error.message);
      return;
    }
    logger.warn?.(`apk signer error: ${error?.message ?? error}`);
    sendPlain(res, 500, 'Signing failed');
  } finally {
    cleanupTempDir(tempDir);
  }
}
