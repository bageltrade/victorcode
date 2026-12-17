import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDir, getDataDir, MODELS_CATALOG_URL, USER_AGENT } from "./brand.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_PATH = path.resolve(__dirname, "../data/models.json");
const CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24h

export const PROVIDER_META = {
  opencode: {
    id: "opencode",
    name: "OpenCode Free / Zen",
    env: ["OPENCODE_API_KEY", "VICTORCODE_API_KEY"],
    baseURL: "https://opencode.ai/inference/openai/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Supports signed-out public key ('public') on free models subject to OpenCode gateway limits, or OPENCODE_API_KEY.",
  },
  zenmux: {
    id: "zenmux",
    name: "ZenMux",
    env: ["ZENMUX_API_KEY"],
    baseURL: "https://zenmux.ai/api/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Free-tier GLM models listed in catalog.",
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    baseURL: "https://openrouter.ai/api/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Free API key gives access to ':free' models (add OPENROUTER_API_KEY).",
  },
  google: {
    id: "google",
    name: "Google Gemini",
    env: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
    baseURL: "https://generativelanguage.googleapis.com/v1beta",
    api: "google",
    freeTier: true,
    note: "Generous free tier via Google AI Studio (GEMINI_API_KEY).",
  },
  groq: {
    id: "groq",
    name: "Groq",
    env: ["GROQ_API_KEY"],
    baseURL: "https://api.groq.com/openai/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Fast free tier (GROQ_API_KEY).",
  },
  cerebras: {
    id: "cerebras",
    name: "Cerebras",
    env: ["CEREBRAS_API_KEY"],
    baseURL: "https://api.cerebras.ai/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Fast free tier (CEREBRAS_API_KEY).",
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    env: ["DEEPSEEK_API_KEY"],
    baseURL: "https://api.deepseek.com/v1",
    api: "chat-completions",
    freeTier: false,
  },
  nvidia: {
    id: "nvidia",
    name: "NVIDIA NIM",
    env: ["NVIDIA_API_KEY"],
    baseURL: "https://integrate.api.nvidia.com/v1",
    api: "chat-completions",
    freeTier: true,
    note: "Free credits via build.nvidia.com (NVIDIA_API_KEY).",
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    baseURL: "https://api.anthropic.com/v1",
    api: "messages",
    freeTier: false,
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    env: ["OPENAI_API_KEY"],
    baseURL: "https://api.openai.com/v1",
    api: "chat-completions",
    freeTier: false,
  },
  xai: {
    id: "xai",
    name: "xAI (Grok)",
    env: ["XAI_API_KEY"],
    baseURL: "https://api.x.ai/v1",
    api: "chat-completions",
    freeTier: false,
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    env: ["MISTRAL_API_KEY"],
    baseURL: "https://api.mistral.ai/v1",
    api: "chat-completions",
    freeTier: false,
  },
  ollama: {
    id: "ollama",
    name: "Ollama (Local)",
    env: ["OLLAMA_API_KEY"],
    baseURL: process.env.OLLAMA_HOST ? `${process.env.OLLAMA_HOST.replace(/\/$/, "")}/v1` : "http://127.0.0.1:11434/v1",
    api: "chat-completions",
    local: true,
    freeTier: true,
    note: "Local models via Ollama (no API key needed).",
  },
  llamacpp: {
    id: "llamacpp",
    name: "llama.cpp Server (Local)",
    env: ["LLAMACPP_API_KEY"],
    baseURL: process.env.LLAMACPP_BASE_URL || "http://127.0.0.1:8080/v1",
    api: "chat-completions",
    local: true,
    freeTier: true,
    note: "Great for 32-bit Termux connecting to llama-server locally or on LAN.",
  },
  lmstudio: {
    id: "lmstudio",
    name: "LM Studio (Local)",
    env: ["LMSTUDIO_API_KEY"],
    baseURL: "http://127.0.0.1:1234/v1",
    api: "chat-completions",
    local: true,
    freeTier: true,
  },
  mock: {
    id: "mock",
    name: "Offline Demo (Mock)",
    env: [],
    baseURL: "mock://local",
    api: "mock",
    local: true,
    freeTier: true,
    note: "Deterministic offline demo backend for testing tool loops and UI without network/keys.",
  },
};

const LOCAL_DEFAULT_MODELS = [
  { id: "qwen2.5-coder:7b", providerID: "ollama", name: "Qwen2.5 Coder 7B (Ollama)", api: "chat-completions", baseURL: "http://127.0.0.1:11434/v1", context: 32768, outputLimit: 8192, costInput: 0, costOutput: 0, free: true, tools: true, reasoning: false },
  { id: "local-model", providerID: "llamacpp", name: "Active llama.cpp Model", api: "chat-completions", baseURL: "http://127.0.0.1:8080/v1", context: 32768, outputLimit: 4096, costInput: 0, costOutput: 0, free: true, tools: true, reasoning: false },
  { id: "nemotron-3.5-super-vl-120b-a12b", providerID: "nvidia", requestModel: "nvidia/nemotron-3.5-super-vl-120b-a12b", name: "Nemotron 3.5 Super VL 120B (NVIDIA NIM)", api: "chat-completions", baseURL: "https://integrate.api.nvidia.com/v1", context: 262144, outputLimit: 16384, costInput: 0, costOutput: 0, free: true, tools: true, reasoning: true },
  { id: "victorcode-demo", providerID: "mock", name: "Offline Demo Agent (Mock)", api: "mock", baseURL: "mock://local", context: 128000, outputLimit: 4096, costInput: 0, costOutput: 0, free: true, tools: true, reasoning: true },
];

export function getCachePath() {
  return path.join(getDataDir(), "models-cache.json");
}

function loadBundledCatalog() {
  try {
    return JSON.parse(fs.readFileSync(BUNDLED_PATH, "utf8"));
  } catch {
    return { preferredFree: ["big-pickle"], freeModels: [], byokModels: [] };
  }
}

export function loadCachedCatalog() {
  const cachePath = getCachePath();
  try {
    if (!fs.existsSync(cachePath)) return null;
    const raw = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    return raw;
  } catch {
    return null;
  }
}

export async function refreshCatalogFromRemote(timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(MODELS_CATALOG_URL, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${MODELS_CATALOG_URL}`);
    const snap = await res.json();
    const freeModels = [];
    for (const pid of ["opencode", "zenmux", "openrouter"]) {
      const provider = snap[pid];
      if (!provider?.models) continue;
      for (const [mid, m] of Object.entries(provider.models)) {
        if ((m.type || "chat") !== "chat") continue;
        const rec = m.recommended_api || Object.keys(m.api || {})[0] || "chat-completions";
        if (!["chat-completions", "responses", "messages", "google"].includes(rec)) continue;
        const apiInfo = m.api?.[rec] || {};
        const inp = m.cost?.text?.input?.price ?? m.cost?.input;
        const out = m.cost?.text?.output?.price ?? m.cost?.output;
        const isFree = inp === 0 || (pid === "opencode" && mid.endsWith("-free")) || (pid === "openrouter" && mid.includes(":free"));
        if (!isFree) continue;
        freeModels.push({
          id: mid,
          providerID: pid,
          name: m.name || mid,
          family: m.family || "",
          releaseDate: m.release_date || "",
          api: rec,
          baseURL: apiInfo.base_url || PROVIDER_META[pid]?.baseURL || "",
          reasoning: Boolean(m.capabilities?.reasoning?.supported ?? m.reasoning),
          tools: m.capabilities?.tools?.supported !== false && m.tool_call !== false,
          context: m.limit?.context || 128000,
          outputLimit: m.limit?.output || 8192,
          costInput: 0,
          costOutput: out ?? 0,
          free: true,
        });
      }
    }
    const bundled = loadBundledCatalog();
    // Merge live models on top of bundled snapshot so users never lose OpenCode/ZenMux free models
    const mergedMap = new Map();
    for (const bm of bundled.freeModels || []) mergedMap.set(`${bm.providerID}/${bm.id}`, bm);
    for (const lm of freeModels) mergedMap.set(`${lm.providerID}/${lm.id}`, lm);
    const mergedFree = Array.from(mergedMap.values());
    const pref = bundled.preferredFree || ["big-pickle", "deepseek-v4.1-flash-free", "muse-spark-1.3-contributor-free"];
    mergedFree.sort((a, b) => {
      const ai = a.providerID === "opencode" ? pref.indexOf(a.id) : -1;
      const bi = b.providerID === "opencode" ? pref.indexOf(b.id) : -1;
      if (ai !== -1 || bi !== -1) {
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
      }
      if (a.providerID !== b.providerID) return a.providerID.localeCompare(b.providerID);
      return (b.releaseDate || "").localeCompare(a.releaseDate || "") || a.id.localeCompare(b.id);
    });
    const out = {
      source: `${MODELS_CATALOG_URL} + bundled snapshot`,
      fetchedAt: new Date().toISOString(),
      totalUpstreamProviders: Object.keys(snap).length,
      liveFreeCount: freeModels.length,
      preferredFree: pref,
      freeModels: mergedFree,
      byokModels: bundled.byokModels || [],
    };
    const cachePath = getCachePath();
    ensureDir(path.dirname(cachePath));
    fs.writeFileSync(cachePath, JSON.stringify(out, null, 2));
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export function getCatalog({ includeDisabledFree = false, config = {}, auth = {} } = {}) {
  const cached = loadCachedCatalog();
  const bundled = loadBundledCatalog();
  const useCache = cached && cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < CACHE_TTL_MS * 7 && cached.freeModels?.length;
  const base = useCache ? cached : bundled;

  const freeDisabled = Boolean(config.disableFreeModels) && !includeDisabledFree;
  const all = [];

  if (!freeDisabled) {
    for (const m of base.freeModels || []) {
      all.push({ ...m, ref: `${m.providerID}/${m.id}`, free: true });
    }
  }
  for (const m of base.byokModels || []) {
    all.push({ ...m, ref: `${m.providerID}/${m.id}`, free: false });
  }
  for (const m of LOCAL_DEFAULT_MODELS) {
    all.push({ ...m, ref: `${m.providerID}/${m.id}` });
  }

  // Merge custom user-configured providers & models from config
  for (const [pid, pcfg] of Object.entries(config.providers || {})) {
    const models = pcfg.models || {};
    for (const [mid, mcfg] of Object.entries(models)) {
      all.push({
        id: mid,
        providerID: pid,
        ref: `${pid}/${mid}`,
        name: mcfg.name || mid,
        api: mcfg.api || pcfg.api || "chat-completions",
        baseURL: mcfg.baseURL || pcfg.baseURL || PROVIDER_META[pid]?.baseURL || "",
        reasoning: Boolean(mcfg.reasoning),
        tools: mcfg.tools !== false,
        context: mcfg.context || 128000,
        outputLimit: mcfg.outputLimit || 8192,
        costInput: mcfg.costInput ?? 0,
        costOutput: mcfg.costOutput ?? 0,
        free: Boolean(mcfg.free || mcfg.costInput === 0),
        custom: true,
      });
    }
  }

  // Deduplicate by ref (custom wins last)
  const map = new Map();
  for (const m of all) map.set(m.ref, m);
  const models = Array.from(map.values());

  return {
    source: base.source || "bundled",
    fetchedAt: base.fetchedAt || null,
    totalUpstreamProviders: base.totalUpstreamProviders || 0,
    preferredFree: base.preferredFree || ["big-pickle", "deepseek-v4.1-flash-free", "muse-spark-1.3-contributor-free"],
    models,
    providers: PROVIDER_META,
    configuredProviders: Object.keys(PROVIDER_META).filter((pid) => hasProviderAuth(pid, config, auth)),
  };
}

export function resolveProviderKey(providerID, config = {}, auth = {}) {
  const cfgKey = config.providers?.[providerID]?.apiKey;
  if (cfgKey) return cfgKey;
  const authEntry = auth[providerID];
  if (authEntry?.apiKey) return authEntry.apiKey;
  if (authEntry?.key) return authEntry.key;
  const meta = PROVIDER_META[providerID];
  if (meta?.env) {
    for (const envName of meta.env) {
      if (process.env[envName]) return process.env[envName];
    }
  }
  if (providerID === "opencode" && !config.disableFreeModels) return "public";
  return null;
}

export function hasProviderAuth(providerID, config = {}, auth = {}) {
  if (PROVIDER_META[providerID]?.local) return true;
  const key = resolveProviderKey(providerID, config, auth);
  if (!key) return false;
  if (providerID === "opencode" && key === "public") return true;
  return true;
}

export function resolveModel(ref, { config = {}, auth = {} } = {}) {
  const raw = ref || config.defaultModel || "opencode/big-pickle";
  const slash = raw.indexOf("/");
  const providerID = slash === -1 ? "opencode" : raw.slice(0, slash);
  const modelID = slash === -1 ? raw : raw.slice(slash + 1);
  const fullRef = `${providerID}/${modelID}`;
  const cat = getCatalog({ includeDisabledFree: true, config, auth });
  const found = cat.models.find((m) => m.ref === fullRef);
  const meta = PROVIDER_META[providerID] || {};
  const pcfg = config.providers?.[providerID] || {};

  if (found) {
    return {
      ...found,
      baseURL: pcfg.baseURL || found.baseURL || meta.baseURL || "",
      headers: pcfg.headers || {},
    };
  }
  return {
    id: modelID,
    requestModel: providerID === "nvidia" && !modelID.includes("/") ? `nvidia/${modelID}` : modelID,
    providerID,
    ref: fullRef,
    name: modelID,
    api: pcfg.api || meta.api || "chat-completions",
    baseURL: pcfg.baseURL || meta.baseURL || "",
    reasoning: false,
    tools: true,
    context: 128000,
    outputLimit: 8192,
    costInput: 0,
    costOutput: 0,
    free: providerID === "opencode" && modelID.includes("free"),
    headers: pcfg.headers || {},
  };
}
