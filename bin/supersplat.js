#!/usr/bin/env node

import { runCli } from '../src/cli.js';

runCli(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr
}).catch((error) => {
  const message = error?.message || String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
