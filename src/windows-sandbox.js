'use strict';

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { readWindowsSandboxSetting } = require('./codex-config');

// Codex Desktop MSIX builds affected by the elevated Windows sandbox regression:
// the sandbox command runner is launched from WindowsApps, which the
// CodexSandboxOffline/CodexSandboxOnline accounts cannot access, so every
// sandboxed command fails with "CreateProcessWithLogonW failed: 3" or "1920".
// See https://github.com/openai/codex/issues/69384 and
// https://github.com/openai/codex/issues/65658.
const AFFECTED_CODEX_MSIX_VERSIONS = new Set(['26.1215.4371.0', '26.1215.5372.0']);
const WINDOWS_SANDBOX_WORKAROUND = 'unelevated';

function parseAppxPackages(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((item) => item && typeof item === 'object' && item.Version)
      .map((item) => ({
        name: item.Name || 'OpenAI.Codex',
        version: String(item.Version),
        installLocation: item.InstallLocation || null,
      }));
  } catch {
    return [];
  }
}

function compareVersions(left, right) {
  const a = String(left || '')
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const b = String(right || '')
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function findCodexMsixPackages(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return [];
  if (Array.isArray(options.packages)) return options.packages;
  try {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object Name,Version,InstallLocation | ConvertTo-Json -Compress",
      ],
      { encoding: 'utf8', timeout: 15000, windowsHide: true }
    );
    if (!res || res.status !== 0) return [];
    return parseAppxPackages(res.stdout);
  } catch {
    return [];
  }
}

function checkWindowsSandbox(options = {}) {
  const platform = options.platform || process.platform;
  let currentSandbox = null;
  if (options.configPath) {
    try {
      currentSandbox = readWindowsSandboxSetting(fs.readFileSync(options.configPath, 'utf8'));
    } catch {
      currentSandbox = null;
    }
  }

  const base = { needsFix: false, version: null, currentSandbox, recommendedSandbox: null };
  if (platform !== 'win32') return base;

  const packages = findCodexMsixPackages({ platform, packages: options.packages });
  const latest = packages
    .filter((item) => item && item.version)
    .sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!latest) return base;

  const version = String(latest.version);
  const result = { ...base, version };
  if (!AFFECTED_CODEX_MSIX_VERSIONS.has(version)) return result;

  const normalizedSandbox = currentSandbox ? String(currentSandbox).trim().toLowerCase() : '';
  if (normalizedSandbox && normalizedSandbox !== 'elevated') return result;

  return { ...result, needsFix: true, recommendedSandbox: WINDOWS_SANDBOX_WORKAROUND };
}

module.exports = {
  AFFECTED_CODEX_MSIX_VERSIONS,
  WINDOWS_SANDBOX_WORKAROUND,
  parseAppxPackages,
  compareVersions,
  findCodexMsixPackages,
  checkWindowsSandbox,
};
