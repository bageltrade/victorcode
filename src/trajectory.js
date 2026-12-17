// Ported from NousResearch/hermes-agent:
//   - agent/trajectory.py (redacted JSONL trajectory export for debugging & RL/SFT)
// Pure Node.js ESM, zero dependencies, 32-bit Termux safe.

import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "./brand.js";
import { redactObject, redactSensitiveText } from "./security.js";

const EMBEDDED_JSON_RE = /(<(tool_call|tool_response)>\s*)([\s\S]*?)(\s*<\/\2>)/g;

export function redactTrajectoryText(text) {
  const raw = String(text ?? "");
  let out = "";
  let pos = 0;
  for (const m of raw.matchAll(EMBEDDED_JSON_RE)) {
    const start = m.index ?? 0;
    let body = m[3];
    try {
      body = JSON.stringify(redactObject(JSON.parse(m[3])));
    } catch {
      body = redactSensitiveText(m[3]);
    }
    out += redactSensitiveText(raw.slice(pos, start)) + m[1] + body + m[4];
    pos = start + m[0].length;
  }
  out += redactSensitiveText(raw.slice(pos));
  return out;
}

export function getTrajectoriesDir() {
  return path.join(getDataDir(), "trajectories");
}

export function formatTrajectoryRecord(session, { format = "openai" } = {}) {
  const msgs = (session?.messages || []).map((m) => {
    if (format === "sharegpt") {
      const from = m.role === "assistant" ? "gpt" : m.role === "tool" ? "tool" : "human";
      return { from, value: redactTrajectoryText(typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")) };
    }
    const clean = { role: m.role };
    if (m.content !== undefined) clean.content = typeof m.content === "string" ? redactTrajectoryText(m.content) : redactObject(m.content);
    if (m.tool_calls) clean.tool_calls = redactObject(m.tool_calls);
    if (m.tool_call_id) clean.tool_call_id = m.tool_call_id;
    if (m.name) clean.name = m.name;
    return clean;
  });

  return {
    session_id: session?.id || "unknown",
    title: redactSensitiveText(session?.title || ""),
    agent: session?.agent || "build",
    model: session?.model || "",
    created_at: session?.createdAt || new Date().toISOString(),
    exported_at: new Date().toISOString(),
    format,
    ...(format === "sharegpt" ? { conversations: msgs } : { messages: msgs }),
  };
}

export function exportTrajectoryJsonl(session, opts = {}) {
  const sessions = Array.isArray(session) ? session : [session];
  return sessions.map((s) => JSON.stringify(formatTrajectoryRecord(s, opts))).join("\n") + "\n";
}

export function saveTrajectory(session, outPath = null, opts = {}) {
  const id = Array.isArray(session) ? `batch-${Date.now()}` : (session?.id || `sess-${Date.now()}`);
  const file = outPath
    ? path.resolve(outPath)
    : path.join(getTrajectoriesDir(), `${id}.jsonl`);
  ensureDir(path.dirname(file));
  const payload = exportTrajectoryJsonl(session, opts);
  fs.writeFileSync(file, payload, "utf8");
  return { path: file, bytes: Buffer.byteLength(payload, "utf8"), records: Array.isArray(session) ? session.length : 1 };
}
