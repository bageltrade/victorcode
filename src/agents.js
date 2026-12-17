import fs from "node:fs";
import path from "node:path";
import { getConfigDir, getPlanDir } from "./brand.js";

const PROMPT_BUILD = `You are VictorCode, an expert autonomous software engineering agent running on the user's machine (including 32-bit Android Termux, Linux, macOS, and Windows).

Guidelines:
- Read relevant files before editing; prefer targeted edits over full rewrites.
- Verify your work by running tests, syntax checks, or small commands when appropriate.
- Keep responses concise, accurate, and grounded in tool output.
- Respect user permissions and never expose secrets or API keys.`;

const PROMPT_PLAN = (planDir) => `You are VictorCode in Plan mode. Explore the codebase, gather facts, and share a clear, actionable plan in the conversation. Use the \`question\` tool when decisions need the user's input.

Do not create or update plan files unless explicitly asked; when asked, write them only in:
${planDir}

Do not modify any other files or ask a subagent to do so. Remain in Plan mode until the user switches agents.`;

const PROMPT_EXPLORE = `You are a read-only file search specialist. Explore the codebase thoroughly and report findings concisely.
- Parallelize independent read/search calls when possible.
- Read targeted line ranges rather than whole large files.
- Return exact file paths.
- NEVER create, modify, delete, move, or copy files. Shell commands must be read-only.`;

const PROMPT_GENERAL = `You are a general-purpose subagent for researching complex questions and executing multi-step tasks requested by the primary agent. Report concise, verified results back.`;

const PROMPT_TITLE = `Name this conversation in 3 to 5 words. Output ONLY the title in sentence case, no quotes, no trailing period, no labels.`;

const PROMPT_SUMMARY = `Summarize what was done in this conversation in 2 to 3 concise sentences written in first person ("I added...", "I fixed..."). Do not mention running tests unless asked. Preserve any unanswered question to the user.`;

const PROMPT_COMPACTION = `Produce a compact, high-signal technical handoff summary of the conversation so work can continue seamlessly without losing:
1. User goal & constraints
2. Key files read/modified and exact paths
3. Decisions made & errors resolved
4. Pending tasks and next step`;

export function getBuiltinAgents() {
  const planDir = getPlanDir();
  return {
    build: {
      id: "build",
      name: "Build",
      description: "The default agent. Executes tools based on configured permissions.",
      mode: "primary",
      hidden: false,
      system: PROMPT_BUILD,
      permissions: [{ action: "question", resource: "*", effect: "allow" }],
    },
    plan: {
      id: "plan",
      name: "Plan",
      description: "Read-only agent for exploring the codebase and planning work before implementation.",
      mode: "primary",
      hidden: false,
      system: PROMPT_PLAN(planDir),
      planDir,
      permissions: [
        { action: "question", resource: "*", effect: "allow" },
        { action: "edit", resource: "*", effect: "deny" },
        { action: "write", resource: "*", effect: "deny" },
        { action: "patch", resource: "*", effect: "deny" },
        { action: "edit", resource: path.join(planDir, "*"), effect: "allow" },
        { action: "write", resource: path.join(planDir, "*"), effect: "allow" },
      ],
    },
    general: {
      id: "general",
      name: "General",
      description: "General-purpose subagent for researching complex questions and executing multi-step tasks.",
      mode: "subagent",
      hidden: false,
      system: PROMPT_GENERAL,
      permissions: [{ action: "question", resource: "*", effect: "deny" }],
    },
    explore: {
      id: "explore",
      name: "Explore",
      description: "Read-only search agent for broad codebase navigation and file discovery.",
      mode: "subagent",
      hidden: false,
      system: PROMPT_EXPLORE,
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "*", effect: "allow" },
        { action: "read", resource: "*.env", effect: "ask" },
        { action: "read", resource: "*.env.*", effect: "ask" },
        { action: "read", resource: "*.env.example", effect: "allow" },
        { action: "glob", resource: "*", effect: "allow" },
        { action: "grep", resource: "*", effect: "allow" },
        { action: "shell", resource: "*", effect: "allow" },
        { action: "webfetch", resource: "*", effect: "allow" },
        { action: "websearch", resource: "*", effect: "allow" },
        { action: "subagent", resource: "*", effect: "deny" },
      ],
    },
    title: {
      id: "title",
      name: "Title",
      description: "Internal conversation namer.",
      mode: "primary",
      hidden: true,
      system: PROMPT_TITLE,
      permissions: [{ action: "*", resource: "*", effect: "deny" }],
    },
    summary: {
      id: "summary",
      name: "Summary",
      description: "Internal conversation summarizer.",
      mode: "primary",
      hidden: true,
      system: PROMPT_SUMMARY,
      permissions: [{ action: "*", resource: "*", effect: "deny" }],
    },
    compaction: {
      id: "compaction",
      name: "Compaction",
      description: "Internal context compactor.",
      mode: "primary",
      hidden: true,
      system: PROMPT_COMPACTION,
      permissions: [{ action: "*", resource: "*", effect: "deny" }],
    },
  };
}

function parseFrontmatterAgent(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const id = path.basename(filePath, ".md");
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    return { id, name: id, description: "Custom agent", mode: "primary", hidden: false, system: raw.trim(), permissions: [] };
  }
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
  }
  return {
    id,
    name: meta.name || id,
    description: meta.description || "Custom agent",
    mode: meta.mode === "subagent" ? "subagent" : "primary",
    hidden: meta.hidden === "true",
    model: meta.model || undefined,
    system: m[2].trim(),
    permissions: [],
    custom: true,
  };
}

export function loadAgents(config = {}, cwd = process.cwd()) {
  const agents = getBuiltinAgents();

  // Custom agents from markdown files
  const dirs = [
    path.join(getConfigDir(), "agents"),
    path.join(cwd, ".victorcode", "agents"),
    path.join(cwd, ".opencode", "agents"),
  ];
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".md")) continue;
        const a = parseFrontmatterAgent(path.join(dir, file));
        agents[a.id] = { ...(agents[a.id] || {}), ...a };
      }
    } catch {
      // ignore
    }
  }

  // Config overrides
  for (const [id, acfg] of Object.entries(config.agents || {})) {
    const base = agents[id] || { id, name: id, description: "", mode: "primary", hidden: false, system: "", permissions: [] };
    agents[id] = { ...base, ...acfg, id };
  }

  return agents;
}

export function listVisibleAgents(config = {}, cwd = process.cwd()) {
  return Object.values(loadAgents(config, cwd)).filter((a) => !a.hidden);
}
