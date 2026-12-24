import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { saveSecretStore, loadSecretStore } from '../src/auth/secret-store.js';
import { getMachineId } from '../src/auth/machine-id.js';

const SILENT_LOGGER = { info() {}, warn() {} };

/**
 * Start a server on an ephemeral loopback port for one test, then stop it.
 *
 * @param {(port: number, cookie: { value: string } | null) => Promise<void>} run
 * @param {{ env?: Record<string, string>, configureLogin?: boolean, machineId?: string }} [options]
 */
async function withServer(run, { env = {}, configureLogin = false, machineId } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wnws-srv-'));
  const config = loadConfig({
    WOOBE_NODE_PORT: '0',
    WOOBE_NODE_STATE_DIR: stateDir,
    ...env,
  });
  let secretStore = null;

  if (configureLogin) {
    secretStore = saveSecretStore(stateDir, {
      email: 'owner@example.com',
      password: 's3cret',
      machineId: machineId ?? getMachineId(stateDir),
    });
  }

  const server = await startServer(config, { logger: SILENT_LOGGER, secretStore });
  const { port } = server.address();
  try {
    await run(port, secretStore ? { value: '' } : null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (configureLogin) {
      fs.rmSync(config.stateDir, { recursive: true, force: true });
    }
  }
}

/**
 * Minimal HTTP client so we can set arbitrary headers and track cookies.
 */
function request(port, { method = 'GET', path: reqPath = '/', headers = {}, body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const finalHeaders = { ...headers };
    if (cookie) {
      finalHeaders.Cookie = `wnws_session=${cookie}`;
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('GET / returns the status page with security headers', async () => {
  await withServer(async (port) => {
    const res = await request(port);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['referrer-policy'], 'no-referrer');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
    assert.match(res.body, /Woobe Node Webserver/);
    assert.ok(!res.headers['x-powered-by']);
  });
});

test('GET /healthz and /readyz respond ok', async () => {
  await withServer(async (port) => {
    const health = await request(port, { path: '/healthz' });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), { status: 'ok' });

    const ready = await request(port, { path: '/readyz' });
    assert.equal(ready.status, 200);
    assert.deepEqual(JSON.parse(ready.body), { status: 'ready' });
  });
});

test('rejects unknown paths with a plain 404', async () => {
  await withServer(async (port) => {
    const res = await request(port, { path: '/../../etc/passwd' });
    assert.equal(res.status, 404);
    assert.equal(res.body, 'Not Found');
  });
});

test('rejects non-loopback Host headers with 421', async () => {
  await withServer(async (port) => {
    const bad = await request(port, { headers: { Host: `evil.example.com:${port}` } });
    assert.equal(bad.status, 421);

    const good = await request(port, { headers: { Host: `localhost:${port}` } });
    assert.equal(good.status, 200);

    const ipv6 = await request(port, { headers: { Host: `[::1]:${port}` } });
    assert.equal(ipv6.status, 200);
  });
});

test('allows HEAD and OPTIONS, rejects other methods with 405', async () => {
  await withServer(async (port) => {
    const head = await request(port, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, '');

    const options = await request(port, { method: 'OPTIONS' });
    assert.equal(options.status, 204);
    assert.match(options.headers.allow, /GET/);

    const post = await request(port, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.match(post.headers.allow, /GET/);

    const deleteReq = await request(port, { method: 'DELETE', path: '/healthz' });
    assert.equal(deleteReq.status, 405);
  });
});

test('enforces the request body size cap with 413', async () => {
  await withServer(async (port) => {
    const res = await request(port, {
      method: 'GET',
      headers: { 'Content-Length': '999999' },
    });
    assert.equal(res.status, 413);
  });
});

test('enforces the rate limit with 429', async () => {
  await withServer(
    async (port) => {
      const statuses = [];
      for (let i = 0; i < 7; i += 1) {
        const res = await request(port, { path: '/healthz' });
        statuses.push(res.status);
      }
      assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
      assert.deepEqual(statuses.slice(5), [429, 429]);
    },
    { env: { WOOBE_NODE_RATE_LIMIT_PER_MINUTE: '5' } },
  );
});

test('protected routes redirect to /login without a session', async () => {
  await withServer(async (port) => {
    const tools = await request(port, { path: '/tools' });
    assert.equal(tools.status, 302);
    assert.equal(tools.headers.location, '/login');

    const sign = await request(port, { method: 'POST', path: '/tools/apk-sign' });
    assert.equal(sign.status, 401);
  });
});

test('login verifies credentials cryptographically and issues a bound session', async () => {
  await withServer(
    async (port) => {
      // Wrong credentials: generic failure, no enumeration.
      const wrong = await request(port, {
        method: 'POST',
        path: '/login',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=owner@example.com&password=wrong',
      });
      assert.equal(wrong.status, 401);
      assert.equal(wrong.body, 'Invalid credentials');

      // Unknown email: same generic failure.
      const unknown = await request(port, {
        method: 'POST',
        path: '/login',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=nobody@example.com&password=whatever',
      });
      assert.equal(unknown.status, 401);
      assert.equal(unknown.body, 'Invalid credentials');

      // Correct credentials: redirect with a session cookie.
      const ok = await request(port, {
        method: 'POST',
        path: '/login',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=owner@example.com&password=s3cret',
      });
      assert.equal(ok.status, 302);
      assert.equal(ok.headers.location, '/tools');
      const cookie = /wnws_session=([^;]+)/.exec(ok.headers['set-cookie'][0])?.[1];
      assert.ok(cookie);

      const tools = await request(port, { path: '/tools', cookie });
      assert.equal(tools.status, 200);
      assert.match(tools.body, /APK Signer/);

      // Sign-out clears the session.
      const logout = await request(port, { method: 'POST', path: '/logout', cookie });
      assert.equal(logout.status, 302);
      const after = await request(port, { path: '/tools', cookie });
      assert.equal(after.status, 302);
    },
    { configureLogin: true },
  );
});

test('machine ID lock rejects sessions when the device identity changed', async () => {
  await withServer(
    async (port) => {
      const login = await request(port, {
        method: 'POST',
        path: '/login',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=owner@example.com&password=s3cret',
      });
      const cookie = /wnws_session=([^;]+)/.exec(login.headers['set-cookie'][0])?.[1];
      assert.ok(cookie);

      // The locked machine ID does not match the current device -> session rejected.
      const tools = await request(port, { path: '/tools', cookie });
      assert.equal(tools.status, 302);
      assert.equal(tools.headers.location, '/login');
    },
    { configureLogin: true, machineId: 'locked-machine-id-0000' },
  );
});

test('login attempts are rate limited', async () => {
  await withServer(
    async (port) => {
      const body = 'email=owner@example.com&password=wrong';
      const statuses = [];
      for (let i = 0; i < 12; i += 1) {
        const res = await request(port, {
          method: 'POST',
          path: '/login',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
        });
        statuses.push(res.status);
      }
      assert.ok(statuses.slice(0, 10).every((s) => s === 401));
      assert.equal(statuses[10], 429);
      assert.equal(statuses[11], 429);
    },
    { configureLogin: true, env: { WOOBE_NODE_LOGIN_ATTEMPTS_PER_WINDOW: '10' } },
  );
});

test('tools endpoint without apksigner returns an install instruction', async () => {
  await withServer(
    async (port) => {
      const login = await request(port, {
        method: 'POST',
        path: '/login',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'email=owner@example.com&password=s3cret',
      });
      const cookie = /wnws_session=([^;]+)/.exec(login.headers['set-cookie'][0])?.[1];
      assert.ok(cookie);

      // Build a minimal multipart body with an APK and keystore.
      const boundary = 'TESTBOUND';
      const multipart = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="ksPassword"\r\n\r\npw\r\n`),
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="apk"; filename="app.apk"\r\n` +
            'Content-Type: application/vnd.android.package-archive\r\n\r\n',
        ),
        Buffer.from('PK-fake-apk'),
        Buffer.from('\r\n'),
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="keystore"; filename="k.jks"\r\n` +
            'Content-Type: application/octet-stream\r\n\r\n',
        ),
        Buffer.from('fake-keystore'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const res = await request(port, {
        method: 'POST',
        path: '/tools/apk-sign',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        body: multipart,
        cookie,
      });
      // apksigner is absent in the test environment -> clear install guidance.
      assert.equal(res.status, 503);
      assert.match(res.body, /apksigner/);
    },
    { configureLogin: true },
  );
});
