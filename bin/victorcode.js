#!/usr/bin/env node
import { main } from "../src/cli.js";

main(process.argv.slice(2)).catch((err) => {
  const msg = err && err.stack ? err.message : String(err);
  process.stderr.write(`\x1b[31merror:\x1b[0m ${msg}\n`);
  if (process.env.VICTORCODE_DEBUG) {
    process.stderr.write(`${err?.stack || ""}\n`);
  }
  process.exit(1);
});
