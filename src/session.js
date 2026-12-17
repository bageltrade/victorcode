import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ensureDir, getDataDir } from "./brand.js";

function sessionsDir() {
  return ensureDir(path.join(getDataDir(), "sessions"));
}

function sessionFile(id) {
  const safe = String(id).replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(sessionsDir(), `${safe}.json`);
}

export function newSessionId() {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(4).toString("hex");
  return `ses_${ts}_${rand}`;
}

export class SessionStore {
  create({ title = "New session", agent = "build", model = "opencode/big-pickle", cwd = process.cwd(), parentId = null } = {}) {
    const now = new Date().toISOString();
    const session = {
      id: newSessionId(),
      title,
      agent,
      model,
      cwd,
      parentId,
      createdAt: now,
      updatedAt: now,
      messages: [],
      todos: [],
      snapshots: [], // Undo stack: [{ id, timestamp, file, existed, before, after }]
      redoStack: [], // Redo stack popped/pushed with undo/redo
      pinned: false,
      archived: false,
      stats: {
        turns: 0,
        toolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      },
    };
    this.save(session);
    return session;
  }

  save(session) {
    session.updatedAt = new Date().toISOString();
    const file = sessionFile(session.id);
    const tmp = `${file}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(session, null, 2), "utf8");
    fs.renameSync(tmp, file);
    return session;
  }

  get(id) {
    const file = sessionFile(id);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  delete(id) {
    const file = sessionFile(id);
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }

  list({ includeChildren = false } = {}) {
    const dir = sessionsDir();
    const items = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (!includeChildren && s.parentId) continue;
        items.push({
          id: s.id,
          title: s.title,
          agent: s.agent,
          model: s.model,
          cwd: s.cwd,
          parentId: s.parentId || null,
          pinned: Boolean(s.pinned),
          archived: Boolean(s.archived),
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          messageCount: (s.messages || []).length,
          stats: s.stats || {},
        });
      } catch {
        // skip corrupted file
      }
    }
    return items.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
  }

  rename(id, title) {
    const s = this.get(id);
    if (!s) return null;
    s.title = String(title || "").trim() || s.title;
    return this.save(s);
  }

  togglePin(id) {
    const s = this.get(id);
    if (!s) return null;
    s.pinned = !s.pinned;
    return this.save(s);
  }

  toggleArchive(id) {
    const s = this.get(id);
    if (!s) return null;
    s.archived = !s.archived;
    return this.save(s);
  }

  importSession(jsonObj) {
    const now = new Date().toISOString();
    const s = {
      ...jsonObj,
      id: jsonObj.id && !this.get(jsonObj.id) ? jsonObj.id : newSessionId(),
      createdAt: jsonObj.createdAt || now,
      updatedAt: now,
      messages: Array.isArray(jsonObj.messages) ? jsonObj.messages : [],
      todos: Array.isArray(jsonObj.todos) ? jsonObj.todos : [],
      snapshots: Array.isArray(jsonObj.snapshots) ? jsonObj.snapshots : [],
      redoStack: Array.isArray(jsonObj.redoStack) ? jsonObj.redoStack : [],
      stats: jsonObj.stats || { turns: 0, toolCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    };
    return this.save(s);
  }

  fork(id, upToIndex = null) {
    const src = this.get(id);
    if (!src) throw new Error(`Session not found: ${id}`);
    const msgs = upToIndex === null ? structuredClone(src.messages) : structuredClone(src.messages.slice(0, upToIndex + 1));
    const forked = this.create({
      title: `${src.title} (fork)`,
      agent: src.agent,
      model: src.model,
      cwd: src.cwd,
      parentId: src.id,
    });
    forked.messages = msgs;
    forked.todos = structuredClone(src.todos || []);
    return this.save(forked);
  }

  recordSnapshot(session, { file, existed, before, after }) {
    session.snapshots = session.snapshots || [];
    session.redoStack = []; // clear redo branch on new edit
    session.snapshots.push({
      id: `snap_${crypto.randomBytes(4).toString("hex")}`,
      timestamp: new Date().toISOString(),
      file,
      existed: Boolean(existed),
      before: before ?? "",
      after: after ?? "",
    });
    // Keep last 50 snapshots so storage stays lean on phones
    if (session.snapshots.length > 50) {
      session.snapshots = session.snapshots.slice(-50);
    }
    this.save(session);
  }

  undoLast(session) {
    if (!session.snapshots || session.snapshots.length === 0) {
      return { ok: false, message: "No file edits to undo in this session." };
    }
    const snap = session.snapshots.pop();
    session.redoStack = session.redoStack || [];
    session.redoStack.push(snap);
    if (!snap.existed) {
      if (fs.existsSync(snap.file)) fs.unlinkSync(snap.file);
    } else {
      ensureDir(path.dirname(snap.file));
      fs.writeFileSync(snap.file, snap.before, "utf8");
    }
    this.save(session);
    return {
      ok: true,
      file: snap.file,
      action: snap.existed ? "restored" : "removed",
      remaining: session.snapshots.length,
    };
  }

  redoLast(session) {
    if (!session.redoStack || session.redoStack.length === 0) {
      return { ok: false, message: "Nothing to redo in this session." };
    }
    const snap = session.redoStack.pop();
    session.snapshots = session.snapshots || [];
    session.snapshots.push(snap);
    ensureDir(path.dirname(snap.file));
    fs.writeFileSync(snap.file, snap.after, "utf8");
    this.save(session);
    return {
      ok: true,
      file: snap.file,
      action: "reapplied",
      remaining: session.redoStack.length,
    };
  }

  search(query) {
    const q = String(query || "").toLowerCase();
    if (!q) return [];
    const results = [];
    const dir = sessionsDir();
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        const matches = [];
        if ((s.title || "").toLowerCase().includes(q)) {
          matches.push({ where: "title", snippet: s.title });
        }
        for (const m of s.messages || []) {
          const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content || "");
          const idx = text.toLowerCase().indexOf(q);
          if (idx !== -1) {
            const start = Math.max(0, idx - 40);
            matches.push({ where: m.role, snippet: text.slice(start, idx + q.length + 80).replace(/\s+/g, " ") });
            if (matches.length >= 3) break;
          }
        }
        if (matches.length) {
          results.push({ id: s.id, title: s.title, updatedAt: s.updatedAt, matches });
        }
      } catch {
        // ignore
      }
    }
    return results.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  exportMarkdown(id) {
    const s = this.get(id);
    if (!s) return null;
    const lines = [
      `# ${s.title}`,
      "",
      `- **Session:** \`${s.id}\``,
      `- **Agent:** ${s.agent}`,
      `- **Model:** \`${s.model}\``,
      `- **Directory:** \`${s.cwd}\``,
      `- **Updated:** ${s.updatedAt}`,
      `- **Tokens:** ${s.stats?.inputTokens || 0} in / ${s.stats?.outputTokens || 0} out ($${(s.stats?.costUsd || 0).toFixed(4)})`,
      "",
      "---",
      "",
    ];
    for (const m of s.messages || []) {
      if (m.role === "user") {
        lines.push(`## User`, "", String(m.content || ""), "");
      } else if (m.role === "assistant") {
        lines.push(`## Assistant`, "");
        if (m.reasoning) lines.push(`<details><summary>Reasoning</summary>\n\n${m.reasoning}\n\n</details>`, "");
        if (m.content) lines.push(String(m.content), "");
        if (m.toolCalls?.length) {
          for (const tc of m.toolCalls) {
            lines.push(`**Tool:** \`${tc.name}\` \`${JSON.stringify(tc.arguments)}\``, "");
          }
        }
      } else if (m.role === "tool") {
        lines.push(`> **Tool result (\`${m.name || m.toolCallId}\`):**`, ">", ...String(m.content || "").slice(0, 1000).split("\n").map((l) => `> ${l}`), "");
      }
    }
    return lines.join("\n");
  }

  getGlobalStats() {
    const all = this.list({ includeChildren: true });
    const totals = {
      sessions: all.length,
      messages: 0,
      turns: 0,
      toolCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      byModel: {},
      byAgent: {},
    };
    for (const s of all) {
      totals.messages += s.messageCount || 0;
      totals.turns += s.stats?.turns || 0;
      totals.toolCalls += s.stats?.toolCalls || 0;
      totals.inputTokens += s.stats?.inputTokens || 0;
      totals.outputTokens += s.stats?.outputTokens || 0;
      totals.costUsd += s.stats?.costUsd || 0;
      totals.byModel[s.model] = (totals.byModel[s.model] || 0) + (s.stats?.turns || 0);
      totals.byAgent[s.agent] = (totals.byAgent[s.agent] || 0) + (s.stats?.turns || 0);
    }
    return totals;
  }
}
