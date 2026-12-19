'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ENV_START = '# >>> opencode-codex-setup env >>>';
const ENV_END = '# <<< opencode-codex-setup env <<<';

function runPowerShell(script, extraEnv = {}) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
  });
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function fishQuote(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function unquoteShell(raw) {
  let value = raw.trim();
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    value = value.slice(1, -1).replace(/'\\''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  } else if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return value;
}

function shellRcFile() {
  const home = os.homedir();
  const shellName = path.basename(process.env.SHELL || '').toLowerCase();
  if (shellName === 'fish') {
    return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'fish', 'config.fish');
  }
  if (shellName === 'zsh') return path.join(home, '.zshrc');
  if (shellName === 'bash') {
    const bashrc = path.join(home, '.bashrc');
    if (fs.existsSync(bashrc)) return bashrc;
    const bashProfile = path.join(home, '.bash_profile');
    if (fs.existsSync(bashProfile)) return bashProfile;
    return process.platform === 'linux' ? bashrc : path.join(home, '.profile');
  }
  const zshrc = path.join(home, '.zshrc');
  if (fs.existsSync(zshrc)) return zshrc;
  const bashrc = path.join(home, '.bashrc');
  if (fs.existsSync(bashrc)) return bashrc;
  return path.join(home, '.profile');
}

function rcCandidates() {
  const home = os.homedir();
  const list = [
    shellRcFile(),
    path.join(home, '.zshrc'),
    path.join(home, '.bashrc'),
    path.join(home, '.bash_profile'),
    path.join(home, '.profile'),
    path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'fish', 'config.fish'),
  ];
  return [...new Set(list)];
}

function stripManagedBlock(lines) {
  const result = [];
  let inside = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === ENV_START) {
      inside = true;
      continue;
    }
    if (inside && trimmed === ENV_END) {
      inside = false;
      continue;
    }
    if (!inside) result.push(line);
  }
  return result;
}

function parseManagedValue(content, name) {
  const lines = String(content).replace(/\r\n/g, '\n').split('\n');
  let inside = false;
  let found = null;
  const exportRe = new RegExp(`^\\s*export\\s+${escapeRegExp(name)}=(.*)$`);
  const fishRe = new RegExp(`^\\s*set\\s+-gx\\s+${escapeRegExp(name)}\\s+(.*?);?\\s*$`);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === ENV_START) {
      inside = true;
      continue;
    }
    if (inside && trimmed === ENV_END) {
      inside = false;
      continue;
    }
    if (!inside) continue;
    const exportMatch = line.match(exportRe);
    if (exportMatch) {
      found = unquoteShell(exportMatch[1]);
      continue;
    }
    const fishMatch = line.match(fishRe);
    if (fishMatch) found = unquoteShell(fishMatch[1]);
  }
  return found;
}

function getPersistedApiKey(name = 'OPENCODE_API_KEY') {
  if (process.platform === 'win32') {
    const reg = spawnSync('reg.exe', ['query', 'HKCU\\Environment', '/v', name], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
    });
    if (reg.status === 0) {
      const match = String(reg.stdout || '').match(new RegExp(`^\\s*${escapeRegExp(name)}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'mi'));
      if (match) {
        const value = match[1].trim();
        if (value) return value;
      }
    }
    const ps = runPowerShell("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable($env:OC_VAR_NAME,'User')", {
      OC_VAR_NAME: name,
    });
    if (ps.status !== 0) {
      const detail = (ps.stderr || ps.error && ps.error.message || `exit ${ps.status}`).toString().trim();
      throw new Error(`could not read user environment variable: ${detail}`);
    }
    const value = String(ps.stdout || '').trim();
    return value || null;
  }

  for (const rcPath of rcCandidates()) {
    if (!fs.existsSync(rcPath)) continue;
    try {
      const value = parseManagedValue(fs.readFileSync(rcPath, 'utf8'), name);
      if (value) return value;
    } catch {
      // ignore unreadable rc files
    }
  }
  return null;
}

function setPersistedApiKey(value, name = 'OPENCODE_API_KEY') {
  if (!value) throw new Error('API key cannot be empty');
  if (process.platform === 'win32') {
    const ps = runPowerShell("[Environment]::SetEnvironmentVariable($env:OC_VAR_NAME, $env:OC_VAR_VALUE, 'User')", {
      OC_VAR_NAME: name,
      OC_VAR_VALUE: value,
    });
    if (ps.status !== 0) {
      const detail = (ps.stderr || ps.error && ps.error.message || `exit ${ps.status}`).toString().trim();
      throw new Error(`PowerShell failed: ${detail}`);
    }
    const check = getPersistedApiKey(name);
    if (check !== value) throw new Error('the user environment variable could not be verified after writing');
    return { name, target: 'HKCU\\Environment (user environment variable)' };
  }

  const rcPath = shellRcFile();
  fs.mkdirSync(path.dirname(rcPath), { recursive: true });
  const existing = fs.existsSync(rcPath) ? fs.readFileSync(rcPath, 'utf8') : '';
  const cleaned = stripManagedBlock(existing.replace(/\r\n/g, '\n').split('\n'));
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].trim() === '') cleaned.pop();
  const isFish = /config\.fish$/i.test(rcPath);
  const exportLine = isFish ? `set -gx ${name} ${fishQuote(value)};` : `export ${name}=${shellQuote(value)}`;
  const block = [ENV_START, exportLine, ENV_END];
  const output = `${[...cleaned, ...(cleaned.length > 0 ? [''] : []), ...block].join('\n')}\n`;
  fs.writeFileSync(rcPath, output, 'utf8');
  return { name, target: rcPath };
}

function removePersistedApiKey(name = 'OPENCODE_API_KEY') {
  if (process.platform === 'win32') {
    runPowerShell("[Environment]::SetEnvironmentVariable($env:OC_VAR_NAME, $null, 'User')", { OC_VAR_NAME: name });
    return;
  }
  for (const rcPath of rcCandidates()) {
    if (!fs.existsSync(rcPath)) continue;
    let content;
    try {
      content = fs.readFileSync(rcPath, 'utf8');
    } catch {
      continue;
    }
    if (!content.includes(ENV_START)) continue;
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const cleaned = stripManagedBlock(lines);
    while (cleaned.length > 0 && cleaned[cleaned.length - 1].trim() === '') cleaned.pop();
    fs.writeFileSync(rcPath, cleaned.length > 0 ? `${cleaned.join('\n')}\n` : '', 'utf8');
  }
}

module.exports = {
  ENV_START,
  ENV_END,
  getPersistedApiKey,
  setPersistedApiKey,
  removePersistedApiKey,
  shellRcFile,
};
