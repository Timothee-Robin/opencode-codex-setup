#!/usr/bin/env node
'use strict';

const { main } = require('./src/cli');

main(process.argv.slice(2)).catch((err) => {
  const message = err && err.message ? err.message : String(err);
  process.stderr.write(`\nError: ${message}\n`);
  process.exitCode = 1;
});
