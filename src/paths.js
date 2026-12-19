'use strict';

const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function resolveCodexHome(override) {
  const home = override || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.resolve(home);
}

function codexConfigPath(codexHome) {
  return path.join(codexHome, 'config.toml');
}

function findOnPath(command) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = spawnSync(finder, [command], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (res.status !== 0) return null;
    const lines = String(res.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return null;
    if (process.platform === 'win32') {
      const executable = lines.find((line) => /\.(exe|cmd|bat)$/i.test(line));
      if (executable) return executable;
    }
    return lines[0];
  } catch {
    return null;
  }
}

module.exports = { resolveCodexHome, codexConfigPath, findOnPath };
