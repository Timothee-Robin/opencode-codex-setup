#!/usr/bin/env node
// Command-backed auth helper for Codex's OpenCode provider.
// Codex runs this script to obtain the OpenCode API key as a bearer token.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const fromEnv = (process.env.OPENCODE_API_KEY || '').trim();
if (fromEnv) {
  process.stdout.write(fromEnv);
  process.exit(0);
}

try {
  const key = fs.readFileSync(path.join(__dirname, 'opencode-api-key.txt'), 'utf8').trim();
  if (key) {
    process.stdout.write(key);
    process.exit(0);
  }
} catch {
  // fall through to error
}

process.stderr.write('OpenCode API key not found. Run the OpenCode Codex setup again.\n');
process.exit(1);
