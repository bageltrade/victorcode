import fs from "node:fs";
import path from "node:path";
import { ensureDir, getConfigDir, getDataDir } from "./brand.js";

export const DEFAULT_CONFIG = {
  theme: "victorcode",
  themeMode: "dark",
  defaultAgent: "build",
  defaultModel: "opencode/big-pickle",
  autoApprove: false,
  disableFreeModels: false,
  maxSteps: 30,
  compactionThreshold: 24,
  permission: {
    read: { "*": "allow", "*.env": "ask", "*.env.*": "ask", "*.env.example": "allow" },
    write: { "*": "ask" },
    edit: { "*": "ask" },
    patch: { "*": "ask" },
    shell: { "*": "ask" },
    webfetch: { "*": "allow" },
    websearch: { "*": "allow" },
    glob: { "*": "allow" },
    grep: { "*": "allow" },
    cd: { "*": "allow" },
    todo: { "*": "allow" },
    question: { "*": "allow" },
    skill: { "*": "allow" },
    subagent: { "*": "allow" },
    file_diff: { "*": "allow" },
    session_search: { "*": "allow" },
    memory: { "*": "allow" },
    skill_manage: { "*": "allow" },
    cronjob_manage: { "*": "allow" },
    process_manage: { "*": "ask" },
    execute_code: { "*": "ask" },
    artifact: { "*": "allow" },
    worktree: { "*": "ask" },
    cross_session: { "*": "allow" },
    classify: { "*": "allow" },
    mcp_resource: { "*": "allow" },
    set_theme: { "*": "allow" },
    kanban: { "*": "allow" },
    env_secret: { "*": "allow" },
    notify: { "*": "ask" },
    wait: { "*": "allow" },
    tool_search: { "*": "allow" },
    trajectory_export: { "*": "allow" },
    vision_analyze: { "*": "allow" },
    image_generate: { "*": "ask" },
    browser_exec: { "*": "ask" },
    browser_cdp: { "*": "ask" },
    browser_dialog: { "*": "ask" },
    browser_vault: { "*": "ask" },
    text_to_speech: { "*": "allow" },
    machine: { "*": "ask" },
  },
  providers: {},
  mcp: {},
  agents: {},
  commands: {},
  instructions: [],
};

// Strip // and /* */ comments and trailing commas (lightweight JSONC parser, zero deps)
export function parseJsonc(text) {
  let out = "";
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
      continue;
    }
    out += ch;
  }
  // Remove trailing commas before } or ]
  const cleaned = out.replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(cleaned);
}

function readJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return parseJsonc(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    process.stderr.write(`warning: failed to read config ${filePath}: ${err.message}\n`);
    return null;
  }
}

function deepMerge(base, override) {
  if (!override || typeof override !== "object" || Array.isArray(override)) {
    return override === undefined ? base : override;
  }
  const result = { ...(base && typeof base === "object" && !Array.isArray(base) ? base : {}) };
  for (const [k, v] of Object.entries(override)) {
    if (v && typeof v === "object" && !Array.isArray(v) && result[k] && typeof result[k] === "object" && !Array.isArray(result[k])) {
      result[k] = deepMerge(result[k], v);
    } else if (v !== undefined) {
      result[k] = v;
    }
  }
  return result;
}

export function getGlobalConfigPath() {
  return path.join(getConfigDir(), "victorcode.json");
}

export function getAuthPath() {
  return path.join(getDataDir(), "auth.json");
}

export function getProjectConfigPaths(cwd = process.cwd()) {
  return [
    path.join(cwd, "opencode.json"),
    path.join(cwd, "opencode.jsonc"),
    path.join(cwd, "victorcode.json"),
    path.join(cwd, "victorcode.jsonc"),
    path.join(cwd, ".victorcode", "victorcode.json"),
  ];
}

export function loadConfig(cwd = process.cwd()) {
  let cfg = structuredClone(DEFAULT_CONFIG);
  const sources = [];

  const globalPath = getGlobalConfigPath();
  const gData = readJsonFile(globalPath);
  if (gData) {
    cfg = deepMerge(cfg, gData);
    sources.push(globalPath);
  }

  for (const p of getProjectConfigPaths(cwd)) {
    const pData = readJsonFile(p);
    if (pData) {
      cfg = deepMerge(cfg, pData);
      sources.push(p);
    }
  }

  if (process.env.VICTORCODE_MODEL) cfg.defaultModel = process.env.VICTORCODE_MODEL;
  if (process.env.VICTORCODE_THEME) cfg.theme = process.env.VICTORCODE_THEME;
  if (["1", "true"].includes((process.env.VICTORCODE_DISABLE_FREE_MODELS || process.env.OPENCODE_DISABLE_FREE_MODELS || "").toLowerCase())) {
    cfg.disableFreeModels = true;
  }

  return { config: cfg, sources, globalPath };
}

export function saveGlobalConfig(patch) {
  const globalPath = getGlobalConfigPath();
  ensureDir(path.dirname(globalPath));
  const current = readJsonFile(globalPath) || {};
  const next = deepMerge(current, patch);
  fs.writeFileSync(globalPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  return { path: globalPath, config: next };
}

export function setConfigKey(dottedKey, rawValue) {
  const globalPath = getGlobalConfigPath();
  ensureDir(path.dirname(globalPath));
  const current = readJsonFile(globalPath) || {};
  const parts = dottedKey.split(".").filter(Boolean);
  if (!parts.length) throw new Error("Empty config key");
  let value = rawValue;
  if (typeof rawValue === "string") {
    if (rawValue === "true") value = true;
    else if (rawValue === "false") value = false;
    else if (rawValue === "null") value = null;
    else if (/^-?\d+(\.\d+)?$/.test(rawValue)) value = Number(rawValue);
    else if ((rawValue.startsWith("{") && rawValue.endsWith("}")) || (rawValue.startsWith("[") && rawValue.endsWith("]"))) {
      try { value = JSON.parse(rawValue); } catch { value = rawValue; }
    }
  }
  let cur = current;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object" || Array.isArray(cur[parts[i]])) {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
  fs.writeFileSync(globalPath, JSON.stringify(current, null, 2) + "\n", "utf8");
  return { path: globalPath, key: dottedKey, value };
}

export function loadAuth() {
  const authPath = getAuthPath();
  try {
    if (!fs.existsSync(authPath)) return {};
    return JSON.parse(fs.readFileSync(authPath, "utf8"));
  } catch {
    return {};
  }
}

export function saveAuthEntry(providerID, entry) {
  const authPath = getAuthPath();
  ensureDir(path.dirname(authPath));
  const auth = loadAuth();
  auth[providerID] = { ...entry, updatedAt: new Date().toISOString() };
  fs.writeFileSync(authPath, JSON.stringify(auth, null, 2) + "\n", { mode: 0o600 });
  try { fs.chmodSync(authPath, 0o600); } catch { /* ignore on FAT/Android storage */ }
  return authPath;
}

export function removeAuthEntry(providerID) {
  const authPath = getAuthPath();
  const auth = loadAuth();
  if (!(providerID in auth)) return false;
  delete auth[providerID];
  ensureDir(path.dirname(authPath));
  fs.writeFileSync(authPath, JSON.stringify(auth, null, 2) + "\n", { mode: 0o600 });
  return true;
}

export function discoverInstructions(cwd = process.cwd()) {
  const candidates = [
    path.join(cwd, "VICTORCODE.md"),
    path.join(cwd, "AGENTS.md"),
    path.join(cwd, "CLAUDE.md"),
    path.join(getConfigDir(), "VICTORCODE.md"),
    path.join(getConfigDir(), "AGENTS.md"),
  ];
  const found = [];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        const content = fs.readFileSync(file, "utf8").slice(0, 12000);
        found.push({ path: file, content });
      }
    } catch {
      // ignore
    }
  }
  return found;
}
