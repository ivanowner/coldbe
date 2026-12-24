import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { parseMultipart, extractBoundary, cleanupTempDir, MultipartError } from '../src/security/multipart.js';

const BOUNDARY = 'WOOBEXBOUND';

/** Build a multipart body from fields and files. */
function buildBody({ fields, files }) {
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  for (const { name, filename, content } of files) {
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      Buffer.from(content),
      Buffer.from('\r\n'),
    );
  }
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(parts);
}

function fakeRequest(body) {
  return Readable.from([body]);
}

async function parse(body, extra = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mp-'));
  const result = await parseMultipart(fakeRequest(body), {
    boundary: BOUNDARY,
    tempDir,
    maxBytes: 1024 * 1024,
    fieldMaxBytes: 64 * 1024,
    maxParts: 8,
    ...extra,
  });
  return { result, tempDir };
}

test('extractBoundary parses quoted and bare boundaries', () => {
  assert.equal(extractBoundary('multipart/form-data; boundary=abc'), 'abc');
  assert.equal(extractBoundary('multipart/form-data; boundary="abc"'), 'abc');
  assert.equal(extractBoundary('text/plain'), null);
  assert.equal(extractBoundary(undefined), null);
});

test('parses fields and files', async () => {
  const body = buildBody({
    fields: { ksPassword: 'hunter2', ksAlias: 'release' },
    files: [
      { name: 'apk', filename: 'app.apk', content: 'PK-apk-bytes' },
      { name: 'keystore', filename: 'k.jks', content: Buffer.from([0x00, 0x01, 0x02]) },
    ],
  });

  const { result, tempDir } = await parse(body);
  try {
    assert.equal(result.fields.ksPassword, 'hunter2');
    assert.equal(result.fields.ksAlias, 'release');

    const apk = result.files.find((f) => f.field === 'apk');
    assert.ok(apk);
    assert.equal(apk.filename, 'app.apk');
    assert.equal(fs.readFileSync(apk.path, 'utf8'), 'PK-apk-bytes');

    const ks = result.files.find((f) => f.field === 'keystore');
    assert.ok(ks);
    assert.deepEqual(fs.readFileSync(ks.path), Buffer.from([0x00, 0x01, 0x02]));
  } finally {
    cleanupTempDir(tempDir);
  }
});

test('enforces the overall byte cap', async () => {
  const body = buildBody({
    fields: {},
    files: [{ name: 'apk', filename: 'app.apk', content: 'x'.repeat(2048) }],
  });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mp-'));
  try {
    await assert.rejects(
      parseMultipart(fakeRequest(body), {
        boundary: BOUNDARY,
        tempDir,
        maxBytes: 1024,
        fieldMaxBytes: 64 * 1024,
        maxParts: 8,
      }),
      MultipartError,
    );
  } finally {
    cleanupTempDir(tempDir);
  }
});

test('enforces the field cap', async () => {
  const body = buildBody({ fields: { big: 'y'.repeat(4096) }, files: [] });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mp-'));
  try {
    await assert.rejects(
      parseMultipart(fakeRequest(body), {
        boundary: BOUNDARY,
        tempDir,
        maxBytes: 1024 * 1024,
        fieldMaxBytes: 1024,
        maxParts: 8,
      }),
      MultipartError,
    );
  } finally {
    cleanupTempDir(tempDir);
  }
});

test('rejects an incomplete body', async () => {
  const body = Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n`);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mp-'));
  try {
    await assert.rejects(
      parseMultipart(fakeRequest(body), {
        boundary: BOUNDARY,
        tempDir,
        maxBytes: 1024 * 1024,
        fieldMaxBytes: 64 * 1024,
        maxParts: 8,
      }),
      MultipartError,
    );
  } finally {
    cleanupTempDir(tempDir);
  }
});

test('rejects a part without a field name', async () => {
  const body = Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data\r\n\r\nx\r\n--${BOUNDARY}--\r\n`);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-mp-'));
  try {
    await assert.rejects(
      parseMultipart(fakeRequest(body), {
        boundary: BOUNDARY,
        tempDir,
        maxBytes: 1024 * 1024,
        fieldMaxBytes: 64 * 1024,
        maxParts: 8,
      }),
      MultipartError,
    );
  } finally {
    cleanupTempDir(tempDir);
  }
});
