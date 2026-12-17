import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export const APP_NAME = "VictorCode";
export const APP_ID = "victorcode";
export const APP_VERSION = "1.0.0";
export const USER_AGENT = `${APP_NAME}/${APP_VERSION} (${process.platform}; ${process.arch})`;
export const MODELS_CATALOG_URL = "https://models.opencode.ai/api.json";

export function isTermux() {
  return Boolean(
    process.env.TERMUX_VERSION ||
      (process.env.PREFIX && process.env.PREFIX.includes("com.termux")) ||
      fs.existsSync("/data/data/com.termux/files/usr")
  );
}

export function is32Bit() {
  return process.arch === "arm" || process.arch === "ia32" || process.arch === "mips" || process.arch === "mipsel";
}

function safeDir(candidate, fallback) {
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  } catch {
    // ignore and use fallback
  }
  return fallback;
}

export function getConfigDir() {
  if (process.env.VICTORCODE_CONFIG_DIR) return process.env.VICTORCODE_CONFIG_DIR;
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg) {
    const p = path.join(xdg, APP_ID);
    return safeDir(xdg, path.join(os.homedir(), `.${APP_ID}`)) === xdg ? p : path.join(os.homedir(), `.${APP_ID}`);
  }
  const homeCfg = path.join(os.homedir(), ".config");
  // Handle environments where ~/.config is not a directory (e.g., sandboxed containers)
  if (safeDir(homeCfg, "") === homeCfg) {
    return path.join(homeCfg, APP_ID);
  }
  return path.join(os.homedir(), `.${APP_ID}`);
}

export function getDataDir() {
  if (process.env.VICTORCODE_DATA_DIR) return process.env.VICTORCODE_DATA_DIR;
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg) {
    const p = path.join(xdg, APP_ID);
    if (safeDir(xdg, "") === xdg) return p;
  }
  const homeData = path.join(os.homedir(), ".local", "share");
  if (safeDir(homeData, "") === homeData) {
    return path.join(homeData, APP_ID);
  }
  return path.join(os.homedir(), `.${APP_ID}`, "data");
}

export function getPlanDir() {
  return path.join(os.homedir(), `.${APP_ID}`, "plan");
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRuntimeSummary() {
  return {
    name: APP_NAME,
    version: APP_VERSION,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    is32Bit: is32Bit(),
    isTermux: isTermux(),
    configDir: getConfigDir(),
    dataDir: getDataDir(),
    planDir: getPlanDir(),
  };
}
