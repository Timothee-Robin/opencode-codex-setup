'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { findOnPath } = require('./paths');

const CODEX_CLI_NPM_PACKAGE = '@openai/codex';
const CODEX_WINGET_ID = 'OpenAI.Codex';
const CODEX_GUI_MSSTORE_ID = '9PLM9XGG6VKS';
const CODEX_DOWNLOAD_URL = 'https://chatgpt.com/download';

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function readVersion(execPath) {
  try {
    let res;
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(execPath)) {
      res = spawnSync(`"${execPath}" --version`, [], { shell: true, encoding: 'utf8', timeout: 15000, windowsHide: true });
    } else {
      res = spawnSync(execPath, ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    }
    if (res && res.status === 0) {
      const firstLine = String(res.stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      if (!firstLine) return null;
      const match = firstLine.match(/v?\d+\.\d+\.\d+[^\s]*/);
      return match ? match[0] : firstLine.slice(0, 40);
    }
  } catch {
    // ignore
  }
  return null;
}

function npmGlobalPrefix() {
  const npmPath = findOnPath('npm');
  if (!npmPath) return null;
  try {
    const res =
      process.platform === 'win32'
        ? spawnSync(`"${npmPath}" prefix -g`, [], { shell: true, encoding: 'utf8', timeout: 10000, windowsHide: true })
        : spawnSync(npmPath, ['prefix', '-g'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (res.status !== 0) return null;
    const prefix = String(res.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return prefix || null;
  } catch {
    return null;
  }
}

function findCodexCli() {
  const onPath = findOnPath('codex');
  if (onPath) {
    return { installed: true, path: onPath, source: 'PATH', version: readVersion(onPath) };
  }

  const home = os.homedir();
  const candidates = [];
  const prefix = npmGlobalPrefix();
  if (prefix) {
    if (process.platform === 'win32') {
      candidates.push(path.join(prefix, 'codex.cmd'), path.join(prefix, 'codex.exe'), path.join(prefix, 'codex'));
    } else {
      candidates.push(path.join(prefix, 'bin', 'codex'), path.join(prefix, 'codex'));
    }
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'codex.exe'),
      path.join(localAppData, 'Programs', 'codex', 'codex.exe')
    );
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'codex'),
      path.join(home, '.codex', 'bin', 'codex'),
      path.join(home, '.npm-global', 'bin', 'codex')
    );
  }

  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return { installed: true, path: candidate, source: 'install location', version: readVersion(candidate) };
    }
  }
  return { installed: false, path: null, source: null, version: null };
}

function findAppxLocation() {
  if (process.platform !== 'win32') return null;
  try {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-AppxPackage -Name 'OpenAI.*' | Where-Object { $_.Name -match 'Codex|ChatGPT' } | Select-Object -First 1 -ExpandProperty InstallLocation",
      ],
      { encoding: 'utf8', timeout: 15000, windowsHide: true }
    );
    if (res.status !== 0) return null;
    const location = String(res.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return location && isDirectory(location) ? location : null;
  } catch {
    return null;
  }
}

function detectCodexDesktop() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appx = findAppxLocation();
    if (appx) return { installed: true, evidence: appx };

    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programs = path.join(localAppData, 'Programs');
    if (isDirectory(programs)) {
      try {
        const entries = fs
          .readdirSync(programs, { withFileTypes: true })
          .filter((entry) => /codex|chatgpt/i.test(entry.name) && !entry.name.startsWith('.') && !/\.lock$/i.test(entry.name));
        const chosen = entries.find((entry) => entry.isDirectory()) || entries[0];
        if (chosen) return { installed: true, evidence: path.join(programs, chosen.name) };
      } catch {
        // ignore
      }
    }

    const startMenu = path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    if (isDirectory(startMenu)) {
      try {
        const entries = fs.readdirSync(startMenu, { withFileTypes: true });
        const match = entries.find((entry) => /codex|chatgpt/i.test(entry.name));
        if (match) return { installed: true, evidence: path.join(startMenu, match.name) };
      } catch {
        // ignore
      }
    }
    return { installed: false, evidence: null };
  }

  if (process.platform === 'darwin') {
    for (const candidate of ['/Applications/Codex.app', '/Applications/ChatGPT.app', path.join(home, 'Applications', 'Codex.app')]) {
      if (isDirectory(candidate)) return { installed: true, evidence: candidate };
    }
    return { installed: false, evidence: null };
  }

  for (const candidate of [
    path.join(home, '.local', 'bin', 'codex-desktop'),
    path.join(home, '.local', 'share', 'applications', 'codex.desktop'),
    '/usr/share/applications/codex.desktop',
  ]) {
    if (isFile(candidate)) return { installed: true, evidence: candidate };
  }
  const desktopOnPath = findOnPath('codex-desktop');
  if (desktopOnPath) return { installed: true, evidence: desktopOnPath };
  return { installed: false, evidence: null };
}

function detectCodex() {
  return { cli: findCodexCli(), gui: detectCodexDesktop() };
}

function runVisible(command, args, options = {}) {
  try {
    return spawnSync(command, args, {
      stdio: 'inherit',
      shell: Boolean(options.shell),
      timeout: options.timeoutMs || 15 * 60 * 1000,
      windowsHide: false,
    });
  } catch (err) {
    return { error: err, status: null };
  }
}

async function installCli() {
  const npmPath = findOnPath('npm');
  if (npmPath) {
    const res = runVisible('npm', ['install', '-g', CODEX_CLI_NPM_PACKAGE], { shell: true });
    if (res && res.status === 0) return { success: true, method: 'npm' };
  }

  if (process.platform === 'win32' && findOnPath('winget')) {
    const res = runVisible('winget.exe', [
      'install',
      '--id',
      CODEX_WINGET_ID,
      '--exact',
      '--accept-package-agreements',
      '--accept-source-agreements',
    ]);
    if (res && res.status === 0) return { success: true, method: 'winget' };
  } else if (process.platform !== 'win32') {
    const res = runVisible('bash', ['-lc', 'curl -fsSL https://chatgpt.com/codex/install.sh | sh']);
    if (res && res.status === 0) return { success: true, method: 'installer' };
  }
  return { success: false, error: 'all Codex CLI installation methods failed' };
}

function openUrl(url) {
  try {
    if (process.platform === 'win32') {
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process '${url}'`], {
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      spawnSync('open', [url], { encoding: 'utf8', timeout: 15000 });
    } else {
      spawnSync('xdg-open', [url], { encoding: 'utf8', timeout: 15000 });
    }
  } catch {
    // ignore
  }
}

async function installGui({ log, t }) {
  if (process.platform === 'win32') {
    if (findOnPath('winget')) {
      const res = runVisible('winget.exe', [
        'install',
        '--id',
        CODEX_GUI_MSSTORE_ID,
        '--source',
        'msstore',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ]);
      if (res && res.status === 0) return { success: true, method: 'msstore' };
      if (detectCodexDesktop().installed) return { success: true, method: 'msstore' };
    }
    if (log && t) log(t('runningInstaller', { path: CODEX_DOWNLOAD_URL }));
    openUrl(CODEX_DOWNLOAD_URL);
    return {
      success: false,
      method: 'browser',
      manualUrl: CODEX_DOWNLOAD_URL,
      error: 'winget msstore installation was unavailable or failed; the download page was opened',
    };
  }

  if (log && t) log(t('runningInstaller', { path: CODEX_DOWNLOAD_URL }));
  openUrl(CODEX_DOWNLOAD_URL);
  return {
    success: false,
    method: 'browser',
    manualUrl: CODEX_DOWNLOAD_URL,
    error: 'the download page was opened in your browser',
  };
}

async function installCodex(kind, options = {}) {
  if (kind === 'gui') return installGui(options);
  return installCli(options);
}

module.exports = {
  detectCodex,
  findCodexCli,
  detectCodexDesktop,
  installCodex,
  readVersion,
};
