#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function printApiKey(filePath) {
  const envKey = (process.env.OPENCODE_API_KEY || '').trim();
  if (envKey) {
    process.stdout.write(envKey);
    return;
  }
  const candidates = [filePath, path.join(path.dirname(process.execPath), 'opencode-api-key.txt')].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const key = fs.readFileSync(candidate, 'utf8').trim();
      if (key) {
        process.stdout.write(key);
        return;
      }
    } catch {
      // try next candidate
    }
  }
  process.stderr.write('OpenCode API key not found. Run the OpenCode Codex setup again.\n');
  process.exit(1);
}

const rawArgs = process.argv.slice(2);
if (rawArgs[0] === '--print-api-key') {
  printApiKey(rawArgs[1]);
} else {
  const { main } = require('./src/cli');
  main(rawArgs).catch((err) => {
    const message = err && err.message ? err.message : String(err);
    process.stderr.write(`\nError: ${message}\n`);
    process.exitCode = 1;
  });
}
