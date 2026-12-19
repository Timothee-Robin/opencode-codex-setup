'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TOP_START = '# >>> opencode-codex-setup >>>';
const TOP_END = '# <<< opencode-codex-setup <<<';
const PROVIDER_START = '# >>> opencode-codex-setup provider >>>';
const PROVIDER_END = '# <<< opencode-codex-setup provider <<<';

function isTableHeader(line) {
  return /^\s*\[\[?[^\[\]]+\]\]?\s*(?:#.*)?$/.test(line);
}

function headerPath(line) {
  const match = line.match(/^\s*\[\[?([^\[\]]+)\]\]?/);
  if (!match) return null;
  return match[1]
    .replace(/["']/g, '')
    .split('.')
    .map((part) => part.trim())
    .join('.');
}

function stripManagedBlocks(lines) {
  const result = [];
  let skipping = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (skipping === TOP_START) {
      if (trimmed === TOP_END) skipping = null;
      continue;
    }
    if (skipping === PROVIDER_START) {
      if (trimmed === PROVIDER_END) skipping = null;
      continue;
    }
    if (trimmed === TOP_START) {
      skipping = TOP_START;
      continue;
    }
    if (trimmed === PROVIDER_START) {
      skipping = PROVIDER_START;
      continue;
    }
    result.push(line);
  }
  return result;
}

function splitSections(lines) {
  const preamble = [];
  const sections = [];
  let current = null;
  for (const line of lines) {
    if (isTableHeader(line)) {
      if (current) sections.push(current);
      current = { path: headerPath(line), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (current) sections.push(current);
  return { preamble, sections };
}

function trimBlankEdges(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start += 1;
  while (end > start && lines[end - 1].trim() === '') end -= 1;
  return lines.slice(start, end);
}

function isTopLevelOverride(line) {
  return /^\s*["']?(?:model|model_provider|model_catalog_json)["']?\s*=/.test(line);
}

function isManagedProviderSection(section, providerIds) {
  if (!section.path) return false;
  return providerIds.some((providerId) => {
    const base = `model_providers.${providerId}`;
    return section.path === base || section.path.startsWith(`${base}.`);
  });
}

function buildConfig(options) {
  const {
    existingContent = '',
    model,
    providerId = 'opencode-go',
    providerName = 'OpenCode Go',
    extraProviders = [{ id: 'opencode', name: 'OpenCode' }],
    baseUrl,
    envKey = 'OPENCODE_API_KEY',
    catalogUrl,
    authCommand,
    authArgs = [],
    authRefreshIntervalMs = 240000,
    authTimeoutMs = 15000,
  } = options;

  const providers = [{ id: providerId, name: providerName }];
  for (const provider of extraProviders || []) {
    if (!provider || !provider.id) continue;
    if (providers.some((item) => item.id === provider.id)) continue;
    providers.push({ id: provider.id, name: provider.name || provider.id });
  }
  const providerIds = providers.map((provider) => provider.id);

  const normalized = String(existingContent).replace(/\r\n/g, '\n');
  const rawLines = normalized.length > 0 ? normalized.split('\n') : [];
  const withoutManaged = stripManagedBlocks(rawLines);
  const { preamble, sections } = splitSections(withoutManaged);

  const cleanedPreamble = trimBlankEdges(preamble.filter((line) => !isTopLevelOverride(line)));
  const keptSections = sections
    .filter((section) => !isManagedProviderSection(section, providerIds))
    .map((section) => trimBlankEdges(section.lines))
    .filter((lines) => lines.length > 0);

  const topBlock = [
    TOP_START,
    `model = ${JSON.stringify(model)}`,
    `model_provider = ${JSON.stringify(providerId)}`,
    TOP_END,
  ];

  // Remote `model_catalog_url` is only refreshed by Codex Desktop when the provider uses
  // command-backed auth; `env_key` auth hits the Desktop `api_key_model_discovery` gate.
  const providerBlock = [PROVIDER_START];
  providers.forEach((provider, index) => {
    if (index > 0) providerBlock.push('');
    providerBlock.push(
      `[model_providers.${provider.id}]`,
      `name = ${JSON.stringify(provider.name)}`,
      `base_url = ${JSON.stringify(baseUrl)}`,
      'wire_api = "responses"',
      `model_catalog_url = ${JSON.stringify(catalogUrl)}`
    );
    if (authCommand) {
      providerBlock.push(
        '',
        `[model_providers.${provider.id}.auth]`,
        `command = ${JSON.stringify(authCommand)}`,
        `args = ${JSON.stringify(authArgs)}`,
        `refresh_interval_ms = ${JSON.stringify(authRefreshIntervalMs)}`,
        `timeout_ms = ${JSON.stringify(authTimeoutMs)}`
      );
    } else {
      providerBlock.push(`env_key = ${JSON.stringify(envKey)}`);
    }
  });
  providerBlock.push(PROVIDER_END);

  const parts = [topBlock.join('\n')];
  if (cleanedPreamble.length > 0) parts.push(cleanedPreamble.join('\n'));
  for (const lines of keptSections) parts.push(lines.join('\n'));
  parts.push(providerBlock.join('\n'));

  return `${parts.join('\n\n')}\n`;
}

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function nextBackupPath(configPath) {
  const base = `${configPath}.bak-${timestamp()}`;
  if (!fs.existsSync(base)) return base;
  for (let i = 1; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

function patchCodexConfig(options) {
  const { configPath } = options;
  fs.mkdirSync(path.dirname(configPath), { recursive: true });

  const existed = fs.existsSync(configPath);
  const original = existed ? fs.readFileSync(configPath, 'utf8') : '';
  const content = buildConfig({ ...options, existingContent: original });

  let backupPath = null;
  const changed = !existed || content !== original;
  if (changed) {
    if (existed) {
      backupPath = nextBackupPath(configPath);
      fs.copyFileSync(configPath, backupPath);
    }
    fs.writeFileSync(configPath, content, 'utf8');
  }
  return { changed, backupPath, content };
}

function readConfiguredModel(configPath) {
  if (!fs.existsSync(configPath)) return null;
  const content = fs.readFileSync(configPath, 'utf8').replace(/\r\n/g, '\n');
  for (const line of content.split('\n')) {
    if (isTableHeader(line)) break;
    const match = line.match(/^\s*["']?model["']?\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s#]+))/);
    if (match) return match[1] ?? match[2] ?? match[3] ?? null;
  }
  return null;
}

module.exports = {
  TOP_START,
  TOP_END,
  PROVIDER_START,
  PROVIDER_END,
  buildConfig,
  patchCodexConfig,
  readConfiguredModel,
};
