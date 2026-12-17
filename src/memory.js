// Ported from NousResearch/hermes-agent:
//   - tools/memory_tool.py + tools/memory_tool_store.py
// Bounded, §-delimited persistent curated memory (MEMORY.md + USER.md).
// Enters the system prompt as a FROZEN snapshot at session start so prompt
// prefix caching stays intact; mid-session writes hit disk immediately.
// Pure Node.js ESM, zero dependencies, 32-bit Termux safe.

import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "./brand.js";
import { firstThreatMessage } from "./security.js";

export const ENTRY_DELIMITER = "\n§\n";
export const DEFAULT_MEMORY_CHAR_LIMIT = 2200;
export const DEFAULT_USER_CHAR_LIMIT = 1375;

export const MEMORY_BLOCK_HEADERS = {
  memory: "MEMORY (your personal notes)",
  user: "USER PROFILE (who the user is)",
};

export function getMemoryDir() {
  return path.join(getDataDir(), "memories");
}

function fileForTarget(target) {
  return path.join(getMemoryDir(), target === "user" ? "USER.md" : "MEMORY.md");
}

function normalizeText(s) {
  return String(s || "").trim().replace(/\s+/g, " ");
}

function atomicWrite(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

function splitEntries(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  if (trimmed.includes(ENTRY_DELIMITER)) {
    return trimmed.split(ENTRY_DELIMITER).map((e) => e.trim()).filter(Boolean);
  }
  return trimmed.split(/\n\s*§\s*\n/).map((e) => e.trim()).filter(Boolean);
}

function joinEntries(entries) {
  return entries.map((e) => e.trim()).filter(Boolean).join(ENTRY_DELIMITER);
}

function charTotal(entries) {
  return joinEntries(entries).length;
}

export class MemoryStore {
  constructor({
    memoryCharLimit = DEFAULT_MEMORY_CHAR_LIMIT,
    userCharLimit = DEFAULT_USER_CHAR_LIMIT,
    memoryEnabled = true,
    userEnabled = true,
    dir = null,
  } = {}) {
    this.memoryCharLimit = Math.max(200, Number(memoryCharLimit) || DEFAULT_MEMORY_CHAR_LIMIT);
    this.userCharLimit = Math.max(200, Number(userCharLimit) || DEFAULT_USER_CHAR_LIMIT);
    this.memoryEnabled = memoryEnabled !== false;
    this.userEnabled = userEnabled !== false;
    this.dir = dir;
    this.entries = { memory: [], user: [] };
    this.load();
  }

  pathFor(target) {
    const base = this.dir || getMemoryDir();
    return path.join(base, target === "user" ? "USER.md" : "MEMORY.md");
  }

  limitFor(target) {
    return target === "user" ? this.userCharLimit : this.memoryCharLimit;
  }

  isEnabled(target) {
    return target === "user" ? this.userEnabled : this.memoryEnabled;
  }

  load() {
    for (const target of ["memory", "user"]) {
      const p = this.pathFor(target);
      try {
        if (fs.existsSync(p)) {
          this.entries[target] = splitEntries(fs.readFileSync(p, "utf8"));
        } else {
          this.entries[target] = [];
        }
      } catch {
        this.entries[target] = [];
      }
    }
    return this;
  }

  // Guard against external un-delimited manual edits that exceed the store cap
  checkDrift(target) {
    const p = this.pathFor(target);
    const limit = this.limitFor(target);
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, "utf8");
    const entries = splitEntries(raw);
    const oversized = entries.find((e) => e.length > limit);
    if (oversized) {
      const bak = `${p}.bak-${Date.now()}`;
      try { fs.copyFileSync(p, bak); } catch { /* ignore */ }
      return {
        success: false,
        failureClass: "drift",
        driftBackup: bak,
        error: `Refusing to overwrite ${path.basename(p)}: an entry exceeds ${limit} chars (likely un-delimited text). Saved backup to ${bak}.`,
      };
    }
    return null;
  }

  save(target) {
    const drift = this.checkDrift(target);
    if (drift) return drift;
    const p = this.pathFor(target);
    atomicWrite(p, joinEntries(this.entries[target]) + (this.entries[target].length ? "\n" : ""));
    return { success: true, path: p };
  }

  findUniqueMatch(target, oldText) {
    const needle = normalizeText(oldText);
    if (!needle) return { index: -1, ambiguous: false };
    const list = this.entries[target];
    const matches = [];
    for (let i = 0; i < list.length; i++) {
      if (normalizeText(list[i]).toLowerCase().includes(needle.toLowerCase())) {
        matches.push(i);
      }
    }
    if (matches.length === 1) return { index: matches[0], ambiguous: false };
    if (matches.length > 1) {
      const exact = matches.filter((i) => normalizeText(list[i]) === needle);
      if (exact.length === 1) return { index: exact[0], ambiguous: false };
      return { index: -1, ambiguous: true, matches };
    }
    return { index: -1, ambiguous: false };
  }

  add(target, content) {
    if (!this.isEnabled(target)) return { success: false, error: `Memory target "${target}" is disabled.` };
    const drift = this.checkDrift(target);
    if (drift) return drift;
    const clean = String(content || "").trim();
    if (!clean) return { success: false, error: "Memory content cannot be empty." };
    const threat = firstThreatMessage(clean, { scope: "strict" });
    if (threat) return { success: false, failureClass: "threat", error: threat };

    // Deduplicate identical entries
    if (this.entries[target].some((e) => normalizeText(e) === normalizeText(clean))) {
      return {
        success: true,
        duplicate: true,
        target,
        entries: this.entries[target].length,
        chars: charTotal(this.entries[target]),
        limit: this.limitFor(target),
        message: "Entry already exists.",
      };
    }

    const candidate = [...this.entries[target], clean];
    const limit = this.limitFor(target);
    const total = charTotal(candidate);
    if (total > limit) {
      return {
        success: false,
        failureClass: "limit",
        error: `Memory store "${target}" would reach ${total}/${limit} chars. Remove or shorten existing entries first.`,
        chars: charTotal(this.entries[target]),
        limit,
      };
    }

    const prev = this.entries[target];
    this.entries[target] = candidate;
    const saved = this.save(target);
    if (!saved.success) {
      this.entries[target] = prev;
      return saved;
    }
    return { success: true, target, entries: candidate.length, chars: total, limit };
  }

  patch(target, oldText, newText) {
    if (!this.isEnabled(target)) return { success: false, error: `Memory target "${target}" is disabled.` };
    const replacement = String(newText || "").trim();
    if (!replacement) return { success: false, error: "Replacement text cannot be empty (use remove instead)." };
    const threat = firstThreatMessage(replacement, { scope: "strict" });
    if (threat) return { success: false, failureClass: "threat", error: threat };

    const { index, ambiguous } = this.findUniqueMatch(target, oldText);
    if (ambiguous) return { success: false, error: `Multiple entries match "${oldText}". Provide a more specific snippet.` };
    if (index === -1) return { success: false, error: `No entry matched "${oldText}".` };

    const candidate = [...this.entries[target]];
    const current = candidate[index];
    candidate[index] = current.includes(oldText) ? current.replace(oldText, replacement) : replacement;
    const limit = this.limitFor(target);
    const total = charTotal(candidate);
    if (total > limit) {
      return {
        success: false,
        failureClass: "limit",
        error: `Patching "${target}" would reach ${total}/${limit} chars.`,
        chars: charTotal(this.entries[target]),
        limit,
      };
    }
    const prev = this.entries[target];
    this.entries[target] = candidate;
    const saved = this.save(target);
    if (!saved.success) {
      this.entries[target] = prev;
      return saved;
    }
    return { success: true, target, entries: candidate.length, chars: total, limit };
  }

  remove(target, oldText) {
    if (!this.isEnabled(target)) return { success: false, error: `Memory target "${target}" is disabled.` };
    const { index, ambiguous } = this.findUniqueMatch(target, oldText);
    if (ambiguous) return { success: false, error: `Multiple entries match "${oldText}". Provide a more specific snippet.` };
    if (index === -1) return { success: false, error: `No entry matched "${oldText}".` };
    const prev = this.entries[target];
    const removed = prev[index];
    this.entries[target] = prev.filter((_, i) => i !== index);
    const saved = this.save(target);
    if (!saved.success) {
      this.entries[target] = prev;
      return saved;
    }
    return {
      success: true,
      target,
      removed,
      entries: this.entries[target].length,
      chars: charTotal(this.entries[target]),
      limit: this.limitFor(target),
    };
  }

  applyBatch(target, operations = []) {
    const results = [];
    for (const op of operations) {
      if (op.action === "add") results.push(this.add(target, op.content));
      else if (op.action === "patch" || op.action === "replace") results.push(this.patch(target, op.old_text || op.oldText, op.new_text || op.newText || op.content));
      else if (op.action === "remove" || op.action === "delete") results.push(this.remove(target, op.old_text || op.oldText || op.content));
      else results.push({ success: false, error: `Unknown memory batch action: ${op.action}` });
    }
    return { success: results.every((r) => r.success), target, results };
  }

  list(target = null) {
    if (target) {
      const t = target === "user" ? "user" : "memory";
      return {
        target: t,
        path: this.pathFor(t),
        entries: [...this.entries[t]],
        chars: charTotal(this.entries[t]),
        limit: this.limitFor(t),
      };
    }
    return {
      memory: this.list("memory"),
      user: this.list("user"),
    };
  }

  renderBlock(target) {
    const t = target === "user" ? "user" : "memory";
    if (!this.isEnabled(t) || !this.entries[t].length) return "";
    const chars = charTotal(this.entries[t]);
    const limit = this.limitFor(t);
    const pct = Math.min(100, Math.round((chars / limit) * 100));
    return `--- ${MEMORY_BLOCK_HEADERS[t]} [${pct}% · ${chars}/${limit} chars] ---\n${joinEntries(this.entries[t])}`;
  }

  createFrozenSnapshot() {
    this.load();
    const memory = this.renderBlock("memory");
    const user = this.renderBlock("user");
    return {
      capturedAt: new Date().toISOString(),
      memory,
      user,
      block: [memory, user].filter(Boolean).join("\n\n"),
    };
  }
}

export function loadMemoryStore(config = {}) {
  const memCfg = config.memory || {};
  return new MemoryStore({
    memoryCharLimit: memCfg.memoryCharLimit ?? DEFAULT_MEMORY_CHAR_LIMIT,
    userCharLimit: memCfg.userCharLimit ?? DEFAULT_USER_CHAR_LIMIT,
    memoryEnabled: memCfg.enabled !== false,
    userEnabled: memCfg.userProfileEnabled !== false,
  });
}

export function getMemoryFilePath(target = "memory") {
  return fileForTarget(target);
}
