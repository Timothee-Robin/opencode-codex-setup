'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  checkWindowsSandbox,
  compareVersions,
  parseAppxPackages,
} = require('../src/windows-sandbox');

const AFFECTED = '26.1215.5372.0';
const UNAFFECTED = '26.1215.2850.0';

function withConfig(content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-sandbox-test-'));
  const configPath = path.join(dir, 'config.toml');
  if (content !== null) fs.writeFileSync(configPath, content, 'utf8');
  try {
    return fn(configPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function check(configPath, packages, platform = 'win32') {
  return checkWindowsSandbox({ platform, configPath, packages });
}

test('parseAppxPackages handles empty, single-object and array JSON', () => {
  assert.deepEqual(parseAppxPackages(''), []);
  assert.deepEqual(parseAppxPackages('not json'), []);
  assert.deepEqual(parseAppxPackages('{"Name":"OpenAI.Codex","Version":"26.1215.5372.0","InstallLocation":"C:\\\\x"}'), [
    { name: 'OpenAI.Codex', version: '26.1215.5372.0', installLocation: 'C:\\x' },
  ]);
  assert.deepEqual(
    parseAppxPackages('[{"Name":"OpenAI.Codex","Version":"26.1215.4371.0"},{"Name":"OpenAI.Codex","Version":"26.1215.5372.0"}]').map(
      (item) => item.version
    ),
    ['26.1215.4371.0', '26.1215.5372.0']
  );
});

test('compareVersions orders MSIX versions numerically', () => {
  assert.ok(compareVersions('26.1215.5372.0', '26.1215.4371.0') > 0);
  assert.ok(compareVersions('26.1215.4371.0', '26.1215.5372.0') < 0);
  assert.ok(compareVersions('26.1215.2850.0', '26.1215.4371.0') < 0);
  assert.equal(compareVersions('26.1215.5372.0', '26.1215.5372.0'), 0);
});

test('checkWindowsSandbox does nothing outside Windows', () => {
  withConfig('[windows]\nsandbox = "elevated"\n', (configPath) => {
    const result = check(configPath, [{ name: 'OpenAI.Codex', version: AFFECTED }], 'darwin');
    assert.equal(result.needsFix, false);
    assert.equal(result.recommendedSandbox, null);
  });
});

test('checkWindowsSandbox flags elevated config on affected MSIX builds', () => {
  for (const version of ['26.1215.4371.0', '26.1215.5372.0']) {
    withConfig('[windows]\nsandbox = "elevated"\n', (configPath) => {
      const result = check(configPath, [{ name: 'OpenAI.Codex', version }]);
      assert.equal(result.needsFix, true);
      assert.equal(result.version, version);
      assert.equal(result.currentSandbox, 'elevated');
      assert.equal(result.recommendedSandbox, 'unelevated');
    });
  }
});

test('checkWindowsSandbox also fixes a missing config or unset sandbox on affected builds', () => {
  withConfig(null, (configPath) => {
    const result = check(configPath, [{ name: 'OpenAI.Codex', version: AFFECTED }]);
    assert.equal(result.needsFix, true);
    assert.equal(result.currentSandbox, null);
    assert.equal(result.recommendedSandbox, 'unelevated');
  });
  withConfig('model = "opencode-go/hy4-flash"\n', (configPath) => {
    const result = check(configPath, [{ name: 'OpenAI.Codex', version: AFFECTED }]);
    assert.equal(result.needsFix, true);
    assert.equal(result.recommendedSandbox, 'unelevated');
  });
});

test('checkWindowsSandbox leaves unaffected builds and safe sandbox modes alone', () => {
  withConfig('[windows]\nsandbox = "elevated"\n', (configPath) => {
    const result = check(configPath, [{ name: 'OpenAI.Codex', version: UNAFFECTED }]);
    assert.equal(result.needsFix, false);
    assert.equal(result.version, UNAFFECTED);
    assert.equal(result.recommendedSandbox, null);
  });
  for (const sandbox of ['unelevated', 'mxc', 'disabled']) {
    withConfig(`[windows]\nsandbox = "${sandbox}"\n`, (configPath) => {
      const result = check(configPath, [{ name: 'OpenAI.Codex', version: AFFECTED }]);
      assert.equal(result.needsFix, false);
      assert.equal(result.currentSandbox, sandbox);
      assert.equal(result.recommendedSandbox, null);
    });
  }
  withConfig('[windows]\nsandbox = "elevated"\n', (configPath) => {
    assert.equal(check(configPath, []).needsFix, false);
  });
});

test('checkWindowsSandbox only considers the newest installed Codex MSIX package', () => {
  withConfig('[windows]\nsandbox = "elevated"\n', (configPath) => {
    const result = check(configPath, [
      { name: 'OpenAI.Codex', version: '26.1215.5372.0' },
      { name: 'OpenAI.Codex', version: '26.1218.1000.0' },
    ]);
    assert.equal(result.needsFix, false);
    assert.equal(result.version, '26.1218.1000.0');
  });
});
