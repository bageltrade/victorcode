import { runFullScreenTui, runMiniTui } from "./tui/app.js";

export async function startTui(opts = {}) {
  const useMini = Boolean(opts.mini) || !process.stdin.isTTY || !process.stdout.isTTY;
  if (useMini) {
    return runMiniTui(opts);
  }
  return runFullScreenTui(opts);
}
