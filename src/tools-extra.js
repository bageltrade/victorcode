// Additional Termux-safe tools ported from OpenCode v2.5.1 (packages/core/src/tool/plugin/)
// and NousResearch/hermes-agent (tools/).
// Pure Node.js ESM, zero npm dependencies, zero native addons, 32-bit Termux safe.

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { execFileSync, spawn } from "node:child_process";
import { ensureDir, getDataDir } from "./brand.js";
import { loadAuth, setConfigKey } from "./config.js";
import { sendNotification } from "./gateway.js";
import { redactSensitiveText } from "./security.js";
import { getTheme, listThemes } from "./themes.js";
import { exportTrajectoryJsonl, saveTrajectory } from "./trajectory.js";

// ── Background process registry (Hermes process_manage) ──────────────────────
const PROCESSES = new Map();
let procCounter = 1;

function getArtifactsDir() {
  return path.join(getDataDir(), "artifacts");
}

function getKanbanPath() {
  return path.join(getDataDir(), "kanban.json");
}

function readKanban() {
  try {
    const p = getKanbanPath();
    if (!fs.existsSync(p)) return { tasks: [] };
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(parsed.tasks) ? parsed : { tasks: [] };
  } catch {
    return { tasks: [] };
  }
}

function saveKanban(data) {
  const p = getKanbanPath();
  ensureDir(path.dirname(p));
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

function safeId(raw) {
  const s = String(raw || "").trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!s || s === "." || s === ".." || s.includes("..")) {
    throw new Error(`Invalid identifier "${raw}"`);
  }
  return s;
}

function checkTcpPort(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
  });
}

function probeImageMeta(buf, ext) {
  const info = { format: ext.replace(".", "") || "unknown", bytes: buf.length };
  // PNG IHDR dimensions
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    info.format = "png";
    info.width = buf.readUInt32BE(16);
    info.height = buf.readUInt32BE(20);
  } else if (buf.length >= 10 && buf.subarray(0, 3).toString("ascii") === "GIF") {
    info.format = "gif";
    info.width = buf.readUInt16LE(6);
    info.height = buf.readUInt16LE(8);
  } else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    info.format = "jpeg";
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker === 0xc0 || marker === 0xc2) {
        info.height = buf.readUInt16BE(i + 5);
        info.width = buf.readUInt16BE(i + 7);
        break;
      }
      i += 2 + len;
    }
  }
  return info;
}

export const EXTRA_TOOL_DEFS = [
  {
    name: "process_manage",
    description: "Manage long-running background shell processes (Hermes process_manage): start, list, logs, write stdin, kill, or cleanup exited.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "list", "logs", "write", "kill", "cleanup"] },
        id: { type: "string" },
        command: { type: "string" },
        input: { type: "string" },
        tail: { type: "number" },
      },
      required: ["action"],
    },
  },
  {
    name: "execute_code",
    description: "Execute JavaScript in a timeout-bounded Node vm sandbox (or optional python3 when installed). Captures logs and redacts secrets.",
    parameters: {
      type: "object",
      properties: {
        language: { type: "string", enum: ["js", "javascript", "python", "py"] },
        code: { type: "string" },
        timeoutMs: { type: "number" },
      },
      required: ["code"],
    },
  },
  {
    name: "artifact",
    description: "Create, read, update, delete, or list persistent deliverable artifacts (OpenCode artifact_*).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "read", "update", "delete"] },
        id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        kind: { type: "string", description: "markdown | code | json | text" },
      },
      required: ["action"],
    },
  },
  {
    name: "worktree",
    description: "Manage git worktrees (OpenCode worktree_create / worktree_list / worktree_remove).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "remove"] },
        path: { type: "string" },
        branch: { type: "string" },
        detach: { type: "boolean" },
      },
      required: ["action"],
    },
  },
  {
    name: "cross_session",
    description: "Inspect, create, rename, pin, archive, or prompt peer VictorCode sessions (OpenCode cross-session + opencode rename).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "read", "rename", "pin", "archive", "prompt"] },
        sessionId: { type: "string" },
        title: { type: "string" },
        prompt: { type: "string" },
        agent: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "classify",
    description: "Classify text using deterministic predicate, enum-keyword, or regex rules (OpenCode classify).",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        mode: { type: "string", enum: ["predicate", "enum", "regex"] },
        labels: { type: "array", items: { type: "string" } },
        keywords: { type: "object", description: "Map label -> array of keywords" },
        pattern: { type: "string" },
      },
      required: ["text"],
    },
  },
  {
    name: "mcp_resource",
    description: "List or read resources exposed by connected MCP servers (OpenCode list_mcp_resources / read_mcp_resource).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "read"] },
        server: { type: "string" },
        uri: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "set_theme",
    description: "List or switch VictorCode's 36 OpenCode v2.5.1 color themes (Hermes set_theme).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "set"] },
        name: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "kanban",
    description: "Full Hermes Kanban task board persisted in data/kanban.json: list, create, show, update, complete, block, unblock, comment, link, request_review, request_changes, delete.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "create", "show", "update", "complete", "block", "unblock", "comment", "link", "request_review", "request_changes", "delete"],
        },
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress", "review", "blocked", "done"] },
        assignee: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        reason: { type: "string" },
        comment: { type: "string" },
        linkedId: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "env_secret",
    description: "Safely inspect which environment variable names or provider keys are configured (NEVER reveals secret values; OpenCode env-secret).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list_env", "has_env", "list_providers"] },
        name: { type: "string" },
        prefix: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "notify",
    description: "Send a redacted notification via configured ntfy.sh, Discord webhook, or Slack webhook (Hermes gateway/discord bridge).",
    parameters: {
      type: "object",
      properties: {
        message: { type: "string" },
        title: { type: "string" },
        target: { type: "string", enum: ["all", "ntfy", "discord", "slack"] },
      },
      required: ["message"],
    },
  },
  {
    name: "wait",
    description: "Pause briefly (<=30s) or wait until a file exists or a TCP port starts listening (OpenCode wait).",
    parameters: {
      type: "object",
      properties: {
        seconds: { type: "number" },
        filePath: { type: "string" },
        host: { type: "string" },
        port: { type: "number" },
        timeoutMs: { type: "number" },
      },
    },
  },
  {
    name: "tool_search",
    description: "Search all built-in and connected MCP tool definitions by keyword (Hermes tool_search).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
    },
  },
  {
    name: "trajectory_export",
    description: "Export a redacted OpenAI or ShareGPT JSONL trajectory for debugging or training (Hermes agent/trajectory.py).",
    parameters: {
      type: "object",
      properties: {
        sessionId: { type: "string" },
        format: { type: "string", enum: ["openai", "sharegpt"] },
        outPath: { type: "string" },
      },
    },
  },
  {
    name: "vision_analyze",
    description: "Inspect a local image (dimensions/format/size) and optionally send it to a configured BYOK OpenAI-compatible vision model.",
    parameters: {
      type: "object",
      properties: {
        filePath: { type: "string" },
        prompt: { type: "string" },
        model: { type: "string" },
      },
      required: ["filePath"],
    },
  },
  {
    name: "image_generate",
    description: "Generate an image via BYOK OpenAI-compatible /images/generations endpoint (requires OPENAI_API_KEY or configured provider key).",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        outPath: { type: "string" },
        size: { type: "string" },
        model: { type: "string" },
      },
      required: ["prompt"],
    },
  },
];

export function hasExtraTool(name) {
  return EXTRA_TOOL_DEFS.some((t) => t.name === name);
}

export async function executeExtraTool({ name, args = {}, ctx, allToolDefs = [], truncate }) {
  const { session, store, mcp, runSubagent, config = {} } = ctx;
  const cwd = session.cwd || process.cwd();
  const trunc = truncate || ((s) => String(s ?? ""));

  switch (name) {
    case "process_manage": {
      if (args.action === "list") {
        const list = Array.from(PROCESSES.values()).map((p) => ({
          id: p.id,
          command: p.command,
          pid: p.proc.pid,
          alive: p.exitCode === null,
          exitCode: p.exitCode,
          startedAt: p.startedAt,
        }));
        return { ok: true, output: JSON.stringify(list, null, 2) };
      }
      if (args.action === "cleanup") {
        let removed = 0;
        for (const [id, p] of PROCESSES) {
          if (p.exitCode !== null) { PROCESSES.delete(id); removed++; }
        }
        return { ok: true, output: `Cleaned up ${removed} exited process(es).` };
      }
      if (args.action === "start") {
        if (!args.command) return { ok: false, output: "command is required." };
        const id = `proc_${procCounter++}`;
        const proc = spawn(args.command, { shell: true, cwd, stdio: ["pipe", "pipe", "pipe"] });
        const rec = { id, command: args.command, proc, log: "", exitCode: null, startedAt: new Date().toISOString() };
        const append = (chunk) => {
          rec.log += chunk.toString("utf8");
          if (rec.log.length > 100_000) rec.log = rec.log.slice(-80_000);
        };
        proc.stdout.on("data", append);
        proc.stderr.on("data", append);
        proc.on("close", (code) => { rec.exitCode = code ?? -1; });
        PROCESSES.set(id, rec);
        return { ok: true, output: JSON.stringify({ id, pid: proc.pid, status: "running" }, null, 2) };
      }
      const rec = PROCESSES.get(String(args.id || ""));
      if (!rec) return { ok: false, output: `Process not found: ${args.id}` };
      if (args.action === "logs") {
        const n = Math.max(10, Math.min(2000, Number(args.tail || 120)));
        const lines = rec.log.split(/\r?\n/).slice(-n).join("\n");
        const safe = config.redactToolOutput === false ? lines : redactSensitiveText(lines);
        return { ok: true, output: trunc(`[${rec.id} alive=${rec.exitCode === null} exit=${rec.exitCode}]\n${safe || "(no output yet)"}`) };
      }
      if (args.action === "write") {
        if (rec.exitCode !== null || !rec.proc.stdin.writable) return { ok: false, output: `Process ${rec.id} is not writable.` };
        rec.proc.stdin.write(String(args.input ?? "") + "\n");
        return { ok: true, output: `Wrote ${String(args.input ?? "").length + 1} byte(s) to ${rec.id}.` };
      }
      if (args.action === "kill") {
        try { rec.proc.kill("SIGTERM"); } catch { /* ignore */ }
        return { ok: true, output: `Sent SIGTERM to ${rec.id} (pid ${rec.proc.pid}).` };
      }
      return { ok: false, output: `Unknown process_manage action: ${args.action}` };
    }

    case "execute_code": {
      const lang = String(args.language || "js").toLowerCase();
      const timeoutMs = Math.max(100, Math.min(15_000, Number(args.timeoutMs || 5000)));
      if (lang === "python" || lang === "py") {
        try {
          const out = execFileSync("python3", ["-c", String(args.code || "")], { cwd, encoding: "utf8", timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] });
          return { ok: true, output: trunc(redactSensitiveText(out || "(no output)")) };
        } catch (err) {
          return { ok: false, output: trunc(redactSensitiveText(`${err.stdout || ""}${err.stderr || err.message}`)) };
        }
      }
      const logs = [];
      const sandbox = {
        console: {
          log: (...a) => logs.push(a.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")),
          error: (...a) => logs.push("[err] " + a.map(String).join(" ")),
          warn: (...a) => logs.push("[warn] " + a.map(String).join(" ")),
        },
        Math, Date, JSON, Array, Object, String, Number, Boolean, RegExp, Map, Set,
      };
      try {
        const result = vm.runInNewContext(String(args.code || ""), sandbox, { timeout: timeoutMs });
        const body = [...logs, result !== undefined ? `=> ${typeof result === "object" ? JSON.stringify(result, null, 2) : String(result)}` : ""].filter(Boolean).join("\n");
        return { ok: true, output: trunc(redactSensitiveText(body || "(no output)")) };
      } catch (err) {
        return { ok: false, output: trunc(redactSensitiveText(`Sandbox error: ${err.message}`)) };
      }
    }

    case "artifact": {
      const dir = getArtifactsDir();
      ensureDir(dir);
      if (args.action === "list") {
        const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
        const items = files.map((f) => {
          try {
            const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
            return { id: d.id, title: d.title, kind: d.kind, updatedAt: d.updatedAt, bytes: String(d.content || "").length };
          } catch { return null; }
        }).filter(Boolean);
        return { ok: true, output: JSON.stringify(items, null, 2) };
      }
      if (args.action === "create") {
        const id = safeId(args.id || `art_${crypto.randomBytes(4).toString("hex")}`);
        const rec = { id, title: String(args.title || id), kind: String(args.kind || "markdown"), content: String(args.content || ""), updatedAt: new Date().toISOString() };
        fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(rec, null, 2), "utf8");
        return { ok: true, output: JSON.stringify({ id: rec.id, title: rec.title, bytes: rec.content.length }, null, 2) };
      }
      const id = safeId(args.id || "");
      const p = path.join(dir, `${id}.json`);
      if (!fs.existsSync(p)) return { ok: false, output: `Artifact not found: ${id}` };
      if (args.action === "read") {
        const rec = JSON.parse(fs.readFileSync(p, "utf8"));
        return { ok: true, output: trunc(`# ${rec.title} (${rec.kind})\n\n${rec.content}`) };
      }
      if (args.action === "update") {
        const rec = JSON.parse(fs.readFileSync(p, "utf8"));
        if (args.title !== undefined) rec.title = String(args.title);
        if (args.content !== undefined) rec.content = String(args.content);
        if (args.kind !== undefined) rec.kind = String(args.kind);
        rec.updatedAt = new Date().toISOString();
        fs.writeFileSync(p, JSON.stringify(rec, null, 2), "utf8");
        return { ok: true, output: JSON.stringify({ id: rec.id, updatedAt: rec.updatedAt, bytes: rec.content.length }, null, 2) };
      }
      if (args.action === "delete") {
        fs.rmSync(p, { force: true });
        return { ok: true, output: `Deleted artifact ${id}.` };
      }
      return { ok: false, output: `Unknown artifact action: ${args.action}` };
    }

    case "worktree": {
      if (args.action === "list") {
        const out = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd, encoding: "utf8", timeout: 8000 });
        return { ok: true, output: trunc(out || "(no worktrees)") };
      }
      if (args.action === "create") {
        if (!args.path) return { ok: false, output: "path is required." };
        const dest = path.resolve(cwd, args.path);
        const gitArgs = ["worktree", "add"];
        if (args.detach) gitArgs.push("--detach", dest);
        else if (args.branch) gitArgs.push("-b", String(args.branch), dest);
        else gitArgs.push("--detach", dest);
        execFileSync("git", gitArgs, { cwd, encoding: "utf8", timeout: 15_000 });
        return { ok: true, output: `Created worktree at ${dest}` };
      }
      if (args.action === "remove") {
        if (!args.path) return { ok: false, output: "path is required." };
        const dest = path.resolve(cwd, args.path);
        execFileSync("git", ["worktree", "remove", "--force", dest], { cwd, encoding: "utf8", timeout: 15_000 });
        return { ok: true, output: `Removed worktree ${dest}` };
      }
      return { ok: false, output: `Unknown worktree action: ${args.action}` };
    }

    case "cross_session": {
      if (args.action === "list") return { ok: true, output: JSON.stringify(store.list().slice(0, 30), null, 2) };
      if (args.action === "create") {
        const s = store.create({ title: args.title || "Peer session", agent: args.agent || "build", model: session.model, cwd });
        return { ok: true, output: JSON.stringify({ id: s.id, title: s.title, agent: s.agent }, null, 2) };
      }
      const targetId = String(args.sessionId || session.id);
      const target = store.get(targetId);
      if (!target) return { ok: false, output: `Session not found: ${targetId}` };
      if (args.action === "read") return { ok: true, output: trunc(JSON.stringify({ id: target.id, title: target.title, messages: target.messages.slice(-16) }, null, 2)) };
      if (args.action === "rename") return { ok: true, output: JSON.stringify(store.rename(targetId, String(args.title || "")), null, 2) };
      if (args.action === "pin") return { ok: true, output: JSON.stringify(store.togglePin(targetId), null, 2) };
      if (args.action === "archive") return { ok: true, output: JSON.stringify(store.toggleArchive(targetId), null, 2) };
      if (args.action === "prompt") {
        if (typeof runSubagent !== "function") return { ok: false, output: "No runner available to prompt peer session." };
        const reply = await runSubagent({ agent: args.agent || target.agent || "general", prompt: String(args.prompt || "") });
        return { ok: true, output: trunc(reply) };
      }
      return { ok: false, output: `Unknown cross_session action: ${args.action}` };
    }

    case "classify": {
      const text = String(args.text || "");
      const mode = args.mode || (args.pattern ? "regex" : "enum");
      if (mode === "regex") {
        const re = new RegExp(String(args.pattern || ""), "i");
        const m = re.exec(text);
        return { ok: true, output: JSON.stringify({ match: Boolean(m), matched: m ? m[0] : null }, null, 2) };
      }
      const kwMap = args.keywords && typeof args.keywords === "object" ? args.keywords : {};
      const scores = {};
      const lower = text.toLowerCase();
      for (const [label, words] of Object.entries(kwMap)) {
        let hit = 0;
        for (const w of Array.isArray(words) ? words : [words]) {
          if (lower.includes(String(w).toLowerCase())) hit++;
        }
        scores[label] = hit;
      }
      const labels = Array.isArray(args.labels) ? args.labels : Object.keys(scores);
      if (mode === "predicate") {
        const bestScore = Math.max(0, ...Object.values(scores));
        return { ok: true, output: JSON.stringify({ value: bestScore > 0, scores }, null, 2) };
      }
      let best = labels[0] || "unknown";
      let max = -1;
      for (const l of labels) {
        const sc = scores[l] ?? (lower.includes(String(l).toLowerCase()) ? 1 : 0);
        if (sc > max) { max = sc; best = l; }
      }
      return { ok: true, output: JSON.stringify({ label: best, score: Math.max(0, max), scores }, null, 2) };
    }

    case "mcp_resource": {
      if (!mcp || !mcp.connections || !mcp.connections.size) {
        return { ok: false, output: "No MCP servers connected." };
      }
      if (args.action === "list") {
        const results = {};
        for (const [srv, conn] of mcp.connections) {
          if (args.server && args.server !== srv) continue;
          try {
            const res = await conn.request("resources/list", {});
            results[srv] = res?.resources || [];
          } catch (e) {
            results[srv] = { error: e.message };
          }
        }
        return { ok: true, output: JSON.stringify(results, null, 2) };
      }
      if (args.action === "read") {
        const conn = args.server ? mcp.connections.get(args.server) : mcp.connections.values().next().value;
        if (!conn) return { ok: false, output: `MCP server not connected: ${args.server}` };
        const res = await conn.request("resources/read", { uri: String(args.uri || "") });
        return { ok: true, output: trunc(JSON.stringify(res, null, 2)) };
      }
      return { ok: false, output: `Unknown mcp_resource action: ${args.action}` };
    }

    case "set_theme": {
      const names = listThemes();
      if (args.action === "list") {
        return { ok: true, output: names.join(", ") };
      }
      const t = getTheme(String(args.name || ""));
      if (!t || !names.includes(args.name)) return { ok: false, output: `Theme not found: ${args.name}. Available: ${names.join(", ")}` };
      setConfigKey("theme", t.name);
      return { ok: true, output: `Theme set to "${t.name}".` };
    }

    case "kanban": {
      const board = readKanban();
      if (args.action === "list") {
        const filtered = args.status ? board.tasks.filter((t) => t.status === args.status) : board.tasks;
        return { ok: true, output: JSON.stringify(filtered, null, 2) };
      }
      if (args.action === "create") {
        const id = `kb_${crypto.randomBytes(3).toString("hex")}`;
        const task = {
          id,
          title: String(args.title || "Untitled task"),
          description: String(args.description || ""),
          status: args.status || "todo",
          priority: args.priority || "medium",
          assignee: args.assignee || null,
          blockReason: null,
          comments: [],
          links: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        board.tasks.push(task);
        saveKanban(board);
        return { ok: true, output: JSON.stringify(task, null, 2) };
      }
      const task = board.tasks.find((t) => t.id === args.id || t.title === args.id);
      if (!task) return { ok: false, output: `Kanban task not found: ${args.id}` };
      if (args.action === "show") return { ok: true, output: JSON.stringify(task, null, 2) };
      if (args.action === "delete") {
        board.tasks = board.tasks.filter((t) => t.id !== task.id);
        saveKanban(board);
        return { ok: true, output: `Deleted task ${task.id}.` };
      }
      if (args.action === "update") {
        if (args.title) task.title = String(args.title);
        if (args.description !== undefined) task.description = String(args.description);
        if (args.status) task.status = args.status;
        if (args.assignee !== undefined) task.assignee = args.assignee;
        if (args.priority) task.priority = args.priority;
      } else if (args.action === "complete") {
        task.status = "done";
        task.blockReason = null;
      } else if (args.action === "block") {
        task.status = "blocked";
        task.blockReason = String(args.reason || "blocked");
      } else if (args.action === "unblock") {
        task.status = "todo";
        task.blockReason = null;
      } else if (args.action === "request_review") {
        task.status = "review";
      } else if (args.action === "request_changes") {
        task.status = "in_progress";
        if (args.comment || args.reason) task.comments.push({ text: `[changes] ${args.comment || args.reason}`, at: new Date().toISOString() });
      } else if (args.action === "comment") {
        task.comments.push({ text: String(args.comment || ""), at: new Date().toISOString() });
      } else if (args.action === "link") {
        if (args.linkedId && !task.links.includes(args.linkedId)) task.links.push(String(args.linkedId));
      }
      task.updatedAt = new Date().toISOString();
      saveKanban(board);
      return { ok: true, output: JSON.stringify(task, null, 2) };
    }

    case "env_secret": {
      if (args.action === "has_env") {
        const key = String(args.name || "");
        return { ok: true, output: JSON.stringify({ name: key, present: Boolean(process.env[key]) }) };
      }
      if (args.action === "list_providers") {
        const auth = loadAuth();
        return { ok: true, output: JSON.stringify({ configuredProviders: Object.keys(auth) }, null, 2) };
      }
      const pfx = String(args.prefix || "").toUpperCase();
      const names = Object.keys(process.env).filter((k) => !pfx || k.toUpperCase().startsWith(pfx)).sort();
      return { ok: true, output: JSON.stringify({ count: names.length, names: names.slice(0, 120) }, null, 2) };
    }

    case "notify": {
      const res = await sendNotification(String(args.message || ""), { target: args.target || "all", title: args.title || "VictorCode", config });
      return { ok: Object.keys(res).length > 0, output: Object.keys(res).length ? JSON.stringify(res, null, 2) : "No notification targets configured (set NTFY_TOPIC, DISCORD_WEBHOOK_URL, or SLACK_WEBHOOK_URL)." };
    }

    case "wait": {
      const timeoutMs = Math.max(100, Math.min(30_000, Number(args.timeoutMs || (args.seconds ? Number(args.seconds) * 1000 : 1000))));
      if (args.filePath) {
        const abs = path.resolve(cwd, args.filePath);
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (fs.existsSync(abs)) return { ok: true, output: `File appeared: ${abs}` };
          await new Promise((r) => setTimeout(r, 200));
        }
        return { ok: false, output: `Timed out waiting for file: ${abs}` };
      }
      if (args.port) {
        const host = String(args.host || "127.0.0.1");
        const port = Number(args.port);
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (await checkTcpPort(host, port)) return { ok: true, output: `Port ${host}:${port} is listening.` };
          await new Promise((r) => setTimeout(r, 250));
        }
        return { ok: false, output: `Timed out waiting for ${host}:${port}.` };
      }
      await new Promise((r) => setTimeout(r, timeoutMs));
      return { ok: true, output: `Waited ${timeoutMs}ms.` };
    }

    case "tool_search": {
      const q = String(args.query || "").toLowerCase().trim();
      const hits = allToolDefs.filter((t) => !q || `${t.name} ${t.description}`.toLowerCase().includes(q));
      return { ok: true, output: JSON.stringify(hits.map((t) => ({ name: t.name, description: t.description })), null, 2) };
    }

    case "trajectory_export": {
      const target = args.sessionId ? store.get(args.sessionId) : session;
      if (!target) return { ok: false, output: `Session not found: ${args.sessionId}` };
      const fmt = args.format === "sharegpt" ? "sharegpt" : "openai";
      if (args.outPath) {
        const r = saveTrajectory(target, path.resolve(cwd, args.outPath), { format: fmt });
        return { ok: true, output: JSON.stringify(r, null, 2) };
      }
      return { ok: true, output: trunc(exportTrajectoryJsonl(target, { format: fmt })) };
    }

    case "vision_analyze": {
      const abs = path.resolve(cwd, String(args.filePath || ""));
      if (!fs.existsSync(abs)) return { ok: false, output: `Image not found: ${abs}` };
      const buf = fs.readFileSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const meta = probeImageMeta(buf, ext);
      const auth = loadAuth();
      const apiKey = process.env.OPENAI_API_KEY || auth.openai?.apiKey || process.env.OPENROUTER_API_KEY || auth.openrouter?.apiKey;
      const base = process.env.OPENAI_API_KEY || auth.openai?.apiKey ? "https://api.openai.com/v1" : "https://openrouter.ai/api/v1";
      if (!apiKey || !args.prompt) {
        return { ok: true, output: JSON.stringify({ ...meta, note: apiKey ? "Pass prompt to analyze with vision model." : "Set OPENAI_API_KEY or OPENROUTER_API_KEY (or victorcode login openai) for remote vision analysis." }, null, 2) };
      }
      const mime = meta.format === "png" ? "image/png" : meta.format === "gif" ? "image/gif" : "image/jpeg";
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: args.model || (base.includes("openrouter") ? "openai/gpt-4o-mini" : "gpt-4o-mini"),
          messages: [{ role: "user", content: [{ type: "text", text: args.prompt }, { type: "image_url", image_url: { url: `data:${mime};base64,${buf.toString("base64")}` } }] }],
        }),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, output: `Vision request failed (${res.status}): ${JSON.stringify(data.error || data)}` };
      return { ok: true, output: trunc(data.choices?.[0]?.message?.content || JSON.stringify(data)) };
    }

    case "image_generate": {
      const auth = loadAuth();
      const apiKey = process.env.OPENAI_API_KEY || auth.openai?.apiKey;
      if (!apiKey) {
        return { ok: false, output: "OPENAI_API_KEY not configured. Run `victorcode login openai` or set OPENAI_API_KEY to use image_generate." };
      }
      const res = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: args.model || "gpt-image-1",
          prompt: String(args.prompt || ""),
          size: args.size || "1024x1024",
          response_format: "b64_json",
        }),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, output: `Image generation failed (${res.status}): ${JSON.stringify(data.error || data)}` };
      const b64 = data.data?.[0]?.b64_json;
      if (!b64) return { ok: true, output: JSON.stringify(data.data?.[0] || data, null, 2) };
      const outFile = path.resolve(cwd, args.outPath || `generated-${Date.now()}.png`);
      ensureDir(path.dirname(outFile));
      fs.writeFileSync(outFile, Buffer.from(b64, "base64"));
      return { ok: true, output: `Saved generated image to ${outFile}` };
    }

    default:
      return { ok: false, output: `Unknown extra tool: ${name}` };
  }
}
