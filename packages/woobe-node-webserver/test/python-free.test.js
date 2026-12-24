import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The webserver is deliberately detached from Python: this test enforces
 * that no Python code, interpreter reference or Python-based tooling exists
 * anywhere inside the package.
 */

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.state' || entry.name === 'keys') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

test('package contains no Python files', () => {
  for (const file of walk(PACKAGE_ROOT)) {
    assert.ok(!file.endsWith('.py'), `Python file found: ${file}`);
    assert.ok(!file.endsWith('.pyc'), `Python artifact found: ${file}`);
  }
});

test('package.json has no Python interpreter or Python tooling in scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
  assert.ok(!pkg.dependencies, 'no runtime dependencies allowed');
  for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
    assert.ok(!/\bpython\b/i.test(command), `script "${name}" references python: ${command}`);
    assert.ok(!/\bpip\b/i.test(command), `script "${name}" references pip: ${command}`);
  }
});

test('no Python shebang or interpreter invocation in sources', () => {
  for (const file of walk(path.join(PACKAGE_ROOT, 'src'))) {
    const content = fs.readFileSync(file, 'utf8');
    // No python shebang (sources must not be executable by a Python interpreter).
    assert.ok(!/^#!.*python/i.test(content), `Python shebang in ${file}`);
    // No python/pip invocation embedded in source strings or commands.
    assert.ok(!/(^|[\s;|&])(python3?|pip3?)(\s|$)/.test(content), `python invocation in ${file}`);
  }
});
