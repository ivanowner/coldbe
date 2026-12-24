import test from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig, ConfigError, LOOPBACK_HOSTS } from '../src/config.js';

test('default config is locked to localhost:7070', () => {
  const config = loadConfig({});
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 7070);
  assert.equal(config.rateLimitPerMinute, 120);
  assert.equal(config.bodyLimitBytes, 16384);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.allowNonLocal, false);
});

test('accepts every loopback host', () => {
  for (const host of LOOPBACK_HOSTS) {
    const config = loadConfig({ WOOBE_NODE_HOST: host });
    assert.equal(config.host, host);
  }
});

test('rejects non-loopback host by default', () => {
  assert.throws(() => loadConfig({ WOOBE_NODE_HOST: '0.0.0.0' }), ConfigError);
  assert.throws(() => loadConfig({ WOOBE_NODE_HOST: '192.168.1.10' }), ConfigError);
  assert.throws(() => loadConfig({ WOOBE_NODE_HOST: 'example.com' }), ConfigError);
});

test('allows non-loopback host only with explicit opt-in', () => {
  const config = loadConfig({
    WOOBE_NODE_HOST: '0.0.0.0',
    WOOBE_NODE_ALLOW_NON_LOCAL: 'true',
  });
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.allowNonLocal, true);
});

test('rejects invalid port', () => {
  assert.throws(() => loadConfig({ WOOBE_NODE_PORT: '70700' }), ConfigError);
  assert.throws(() => loadConfig({ WOOBE_NODE_PORT: '-1' }), ConfigError);
  assert.throws(() => loadConfig({ WOOBE_NODE_PORT: 'abc' }), ConfigError);
});

test('rejects invalid numeric limits', () => {
  assert.throws(() => loadConfig({ WOOBE_NODE_RATE_LIMIT_PER_MINUTE: '0' }), ConfigError);
  assert.throws(() => loadConfig({ WOOBE_NODE_BODY_LIMIT_BYTES: '0' }), ConfigError);
});

test('rejects unknown log level', () => {
  assert.throws(() => loadConfig({ WOOBE_NODE_LOG_LEVEL: 'trace' }), ConfigError);
});

test('config object is frozen', () => {
  const config = loadConfig({});
  assert.ok(Object.isFrozen(config));
});
