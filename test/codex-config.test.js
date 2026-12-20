'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildConfig,
  patchCodexConfig,
  readConfiguredModel,
  readWindowsSandboxSetting,
  setWindowsSandbox,
} = require('../src/codex-config');

const OPTIONS = {
  model: 'opencode-go/gpt-6-luna',
  providerId: 'opencode-go',
  providerName: 'OpenCode Go',
  extraProviders: [{ id: 'opencode', name: 'OpenCode' }],
  baseUrl: 'https://opencode.ai/inference/openai/v1',
  envKey: 'OPENCODE_API_KEY',
  catalogUrl: 'https://opencode.ai/console/api/v2/codex/models',
  authCommand: 'C:\\Program Files\\nodejs\\node.exe',
  authArgs: ['C:\\Users\\test\\.codex\\opencode-auth.js'],
};

test('buildConfig creates a valid minimal config from empty input', () => {
  const content = buildConfig({ ...OPTIONS, existingContent: '' });
  assert.match(content, /model = "opencode-go\/gpt-6-luna"/);
  assert.match(content, /model_provider = "opencode-go"/);
  assert.match(content, /\[model_providers\.opencode-go\]/);
  assert.match(content, /\[model_providers\.opencode\]/);
  assert.match(content, /name = "OpenCode Go"/);
  assert.match(content, /name = "OpenCode"/);
  assert.match(content, /base_url = "https:\/\/opencode\.ai\/inference\/openai\/v1"/);
  assert.match(content, /model_catalog_url = "https:\/\/opencode\.ai\/console\/api\/v2\/codex\/models"/);
  assert.doesNotMatch(content, /env_key =/);
  assert.ok(content.includes(`[model_providers.opencode-go.auth]`));
  assert.ok(content.includes(`[model_providers.opencode.auth]`));
  assert.ok(content.includes(`command = ${JSON.stringify(OPTIONS.authCommand)}`));
  assert.ok(content.includes(`args = ${JSON.stringify(OPTIONS.authArgs)}`));
  assert.doesNotMatch(content, /model_catalog_json/);
  assert.equal(readConfiguredModelFromContent(content), 'opencode-go/gpt-6-luna');
});

function readConfiguredModelFromContent(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-config-read-'));
  const file = path.join(dir, 'config.toml');
  fs.writeFileSync(file, content, 'utf8');
  try {
    return readConfiguredModel(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('buildConfig preserves unrelated settings and removes top-level duplicates', () => {
  const existing = [
    'model = "gpt-old"',
    'model_provider = "openai"',
    'model_catalog_json = "C:\\\\old-catalog.json"',
    'notify = ["echo", "done"]',
    '',
    '[model_providers.other]',
    'name = "Other"',
    'base_url = "https://example.test/v1"',
    '',
    '[plugins."browser"]',
    'enabled = true',
    '',
  ].join('\n');

  const content = buildConfig({ ...OPTIONS, existingContent: existing });
  assert.equal((content.match(/^model = /gm) || []).length, 1);
  assert.equal((content.match(/^model_provider = /gm) || []).length, 1);
  assert.equal((content.match(/^model_catalog_json = /gm) || []).length, 0);
  assert.doesNotMatch(content, /old-catalog/);
  assert.match(content, /model = "opencode-go\/gpt-6-luna"/);
  assert.match(content, /notify = \["echo", "done"\]/);
  assert.match(content, /\[model_providers\.other\]/);
  assert.match(content, /\[plugins\."browser"\]/);
  assert.match(content, /enabled = true/);
});

test('buildConfig replaces existing opencode provider sections and is idempotent', () => {
  const existing = [
    'model = "old"',
    'model_provider = "opencode-go"',
    '',
    '[model_providers.opencode-go]',
    'name = "Old OpenCode Go"',
    'base_url = "https://old.example/v1"',
    '',
    '[model_providers.opencode-go.auth]',
    'command = "node"',
    'args = ["old.js"]',
    '',
    '[model_providers.opencode.http_headers]',
    'x-test = "1"',
    '',
    '[windows]',
    'sandbox = "elevated"',
    '',
  ].join('\n');

  const once = buildConfig({ ...OPTIONS, existingContent: existing });
  assert.equal((once.match(/\[model_providers\.opencode-go\]/g) || []).length, 1);
  assert.equal((once.match(/\[model_providers\.opencode\]/g) || []).length, 1);
  assert.equal((once.match(/\[model_providers\.opencode-go\.auth\]/g) || []).length, 1);
  assert.equal((once.match(/\[model_providers\.opencode\.auth\]/g) || []).length, 1);
  assert.doesNotMatch(once, /old\.js/);
  assert.doesNotMatch(once, /model_providers\.opencode\.http_headers/);
  assert.doesNotMatch(once, /https:\/\/old\.example/);
  assert.match(once, /\[windows\]/);
  assert.match(once, /sandbox = "elevated"/);

  const twice = buildConfig({ ...OPTIONS, existingContent: once });
  assert.equal(twice, once);
});

test('buildConfig preserves Codex-owned settings inserted inside managed marker blocks', () => {
  const existing = [
    '# >>> opencode-codex-setup >>>',
    'notify = ["C:\\\\Codex\\\\codex-computer-use.exe", "turn-ended"]',
    'model = "opencode-go/old"',
    'model_provider = "opencode-go"',
    'model_reasoning_effort = "high"',
    '# <<< opencode-codex-setup <<<',
    '',
    '# >>> opencode-codex-setup provider >>>',
    '[model_providers.opencode-go]',
    'name = "Old OpenCode Go"',
    'base_url = "https://old.example/v1"',
    '',
    '[marketplaces.openai-bundled]',
    'source_type = "local"',
    "source = 'C:\\\\Users\\\\test\\\\.codex\\\\.tmp\\\\bundled'",
    '',
    '[plugins."browser@openai-bundled"]',
    'enabled = true',
    '',
    '[mcp_servers.node_repl]',
    'command = "C:\\\\Program Files\\\\WindowsApps\\\\node_repl.exe"',
    'args = []',
    '',
    '[windows]',
    'sandbox = "elevated"',
    '',
    '[desktop]',
    'conversationDetailMode = "STEPS_COMMANDS"',
    '# <<< opencode-codex-setup provider <<<',
    '',
  ].join('\n');

  const content = buildConfig({ ...OPTIONS, existingContent: existing });
  assert.equal((content.match(/^model = /gm) || []).length, 1);
  assert.equal((content.match(/^model_provider = /gm) || []).length, 1);
  assert.match(content, /^model = "opencode-go\/gpt-6-luna"$/m);
  assert.match(content, /^notify = \["C:\\\\Codex\\\\codex-computer-use\.exe", "turn-ended"\]$/m);
  assert.match(content, /^model_reasoning_effort = "high"$/m);
  assert.match(content, /\[marketplaces\.openai-bundled\]/);
  assert.match(content, /source_type = "local"/);
  assert.match(content, /\[plugins\."browser@openai-bundled"\]/);
  assert.match(content, /\[mcp_servers\.node_repl\]/);
  assert.match(content, /\[windows\]\nsandbox = "elevated"/);
  assert.match(content, /\[desktop\]\nconversationDetailMode = "STEPS_COMMANDS"/);
  assert.doesNotMatch(content, /old\.example/);
  assert.equal((content.match(/# >>> opencode-codex-setup >>>/g) || []).length, 1);
  assert.equal((content.match(/# >>> opencode-codex-setup provider >>>/g) || []).length, 1);

  const firstTable = content.search(/^\[/m);
  const notifyIndex = content.indexOf('notify = ');
  const effortIndex = content.indexOf('model_reasoning_effort');
  assert.ok(notifyIndex !== -1 && notifyIndex < firstTable);
  assert.ok(effortIndex !== -1 && effortIndex < firstTable);
  assert.equal(buildConfig({ ...OPTIONS, existingContent: content }), content);
});

test('buildConfig applies the windowsSandbox workaround and keeps other windows/desktop settings', () => {
  const existing = [
    '[windows]',
    'sandbox = "elevated"',
    '',
    '[desktop]',
    'conversationDetailMode = "STEPS_COMMANDS"',
    '',
  ].join('\n');

  const content = buildConfig({ ...OPTIONS, existingContent: existing, windowsSandbox: 'unelevated' });
  assert.match(content, /\[windows\]\nsandbox = "unelevated"/);
  assert.match(content, /\[desktop\]\nconversationDetailMode = "STEPS_COMMANDS"/);
  assert.equal(readWindowsSandboxSetting(content), 'unelevated');
  assert.equal(buildConfig({ ...OPTIONS, existingContent: content, windowsSandbox: 'unelevated' }), content);
});

test('setWindowsSandbox updates, inserts and appends the windows sandbox setting', () => {
  assert.equal(
    setWindowsSandbox('[windows]\nsandbox = "elevated"\n\n[desktop]\nmode = "x"\n', 'unelevated'),
    '[windows]\nsandbox = "unelevated"\n\n[desktop]\nmode = "x"\n'
  );
  assert.equal(
    setWindowsSandbox('[windows]\nfoo = 1\n', 'unelevated'),
    '[windows]\nsandbox = "unelevated"\nfoo = 1\n'
  );
  assert.equal(
    setWindowsSandbox('[desktop]\nmode = "x"\n', 'unelevated'),
    '[desktop]\nmode = "x"\n\n[windows]\nsandbox = "unelevated"\n'
  );
  assert.equal(setWindowsSandbox('', 'unelevated'), '[windows]\nsandbox = "unelevated"\n');
  assert.equal(readWindowsSandboxSetting('[windows]\nsandbox = "elevated"\n'), 'elevated');
  assert.equal(readWindowsSandboxSetting('[windows.sub]\nsandbox = "elevated"\n'), null);
  assert.equal(readWindowsSandboxSetting('[desktop]\nsandbox = "elevated"\n'), null);
});

test('patchCodexConfig writes file, creates backup only when file existed, and reports changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-config-test-'));
  try {
    const configPath = path.join(dir, '.codex', 'config.toml');
    const first = patchCodexConfig({ ...OPTIONS, configPath });
    assert.equal(first.changed, true);
    assert.equal(first.backupPath, null);
    assert.ok(fs.existsSync(configPath));

    const second = patchCodexConfig({ ...OPTIONS, configPath });
    assert.equal(second.changed, false);
    assert.equal(second.backupPath, null);

    const third = patchCodexConfig({ ...OPTIONS, model: 'opencode-go/kimi-k3', configPath });
    assert.equal(third.changed, true);
    assert.ok(third.backupPath && fs.existsSync(third.backupPath));
    assert.equal(readConfiguredModel(configPath), 'opencode-go/kimi-k3');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
