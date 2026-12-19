'use strict';

const fs = require('node:fs');
const readline = require('node:readline');

function useColor() {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout && process.stdout.isTTY);
}

const COLORS = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m' };

function paint(code, text) {
  return useColor() ? `${COLORS[code]}${text}${COLORS.reset}` : String(text);
}

function maskKey(key) {
  if (!key) return '****';
  if (key.length <= 10) return `${key.slice(0, 2)}…${key.slice(-2)}`;
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

class UI {
  constructor(t) {
    this.t = t;
    this.rl = null;
    this.pipedLines = null;
    this.pipedIndex = 0;
  }

  readPipedAnswer(question) {
    process.stdout.write(question);
    if (this.pipedLines === null) {
      let data = '';
      try {
        data = fs.readFileSync(0, 'utf8');
      } catch {
        data = '';
      }
      const normalized = data.replace(/\r\n/g, '\n');
      const lines = normalized.split('\n');
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      this.pipedLines = lines;
      this.pipedIndex = 0;
    }
    process.stdout.write('\n');
    if (this.pipedIndex >= this.pipedLines.length) {
      const error = new Error(this.t('inputEnded'));
      error.code = 'INPUT_ENDED';
      return Promise.reject(error);
    }
    const line = this.pipedLines[this.pipedIndex];
    this.pipedIndex += 1;
    return Promise.resolve(line);
  }

  info(msg) {
    process.stdout.write(`${msg}\n`);
  }

  success(msg) {
    process.stdout.write(`${paint('green', '✓')} ${msg}\n`);
  }

  warn(msg) {
    process.stdout.write(`${paint('yellow', '!')} ${msg}\n`);
  }

  error(msg) {
    process.stderr.write(`${paint('red', '✗')} ${msg}\n`);
  }

  title(msg) {
    process.stdout.write(`\n${paint('bold', paint('cyan', msg))}\n`);
  }

  ensureReadline() {
    if (!this.rl) {
      this.rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
      });
      this.rl.on('close', () => {
        this.rl = null;
      });
    }
    return this.rl;
  }

  ask(question) {
    if (!process.stdin.isTTY) return this.readPipedAnswer(question);
    const rl = this.ensureReadline();
    return new Promise((resolve) => {
      let settled = false;
      const onClose = () => {
        if (!settled) {
          settled = true;
          resolve('');
        }
      };
      rl.once('close', onClose);
      try {
        rl.question(question, (answer) => {
          if (!settled) {
            settled = true;
            rl.removeListener('close', onClose);
            resolve(answer);
          }
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          rl.removeListener('close', onClose);
          resolve('');
        }
      }
    });
  }

  askSecret(question) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      return this.readPipedAnswer(question);
    }
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
    return new Promise((resolve) => {
      process.stdout.write(question);
      readline.emitKeypressEvents(process.stdin);
      process.stdin.setRawMode(true);
      process.stdin.resume();
      let value = '';
      const cleanup = () => {
        process.stdin.removeListener('keypress', onKeypress);
        try {
          process.stdin.setRawMode(false);
        } catch {
          // ignore
        }
        process.stdin.pause();
      };
      const append = (str) => {
        for (const ch of str) {
          if (ch >= ' ' && ch !== '\x7f') {
            value += ch;
            process.stdout.write('*');
          }
        }
      };
      const finish = () => {
        cleanup();
        process.stdout.write('\n');
        resolve(value);
      };
      const onKeypress = (str, key) => {
        const k = key || {};
        if (k.name === 'return' || k.name === 'enter') {
          finish();
          return;
        }
        if (k.ctrl && k.name === 'c') {
          cleanup();
          process.stdout.write('\n');
          process.exit(130);
        }
        if (k.name === 'backspace') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
          return;
        }
        if (k.name === 'escape') return;
        if (str) {
          if (/[\r\n]/.test(str)) {
            const before = str.split(/[\r\n]/)[0];
            append(before);
            finish();
            return;
          }
          if (!k.ctrl || k.name === 'v') append(str);
        }
      };
      process.stdin.on('keypress', onKeypress);
    });
  }

  async askYesNo(question, defaultYes = false) {
    while (true) {
      const answer = (await this.ask(question)).trim().toLowerCase();
      if (answer === '') return defaultYes;
      if (['y', 'yes', 'o', 'oui'].includes(answer)) return true;
      if (['n', 'no', 'non'].includes(answer)) return false;
    }
  }

  close() {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
  }
}

module.exports = { UI, maskKey, paint, useColor };
