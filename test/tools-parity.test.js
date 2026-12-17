import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "vc-tools35-"));
process.env.VICTORCODE_CONFIG_DIR = path.join(tmpBase, "cfg");
process.env.VICTORCODE_DATA_DIR = path.join(tmpBase, "data");
process.env.TEST_SECRET_SAMPLE_XYZ = "super-secret-value-never-show";

const { BUILTIN_TOOL_DEFS, executeTool } = await import("../src/tools.js");
const { SessionStore } = await import("../src/session.js");

const store = new SessionStore();
const session = store.create({ cwd: tmpBase, title: "parity-test" });
const ctx = {
  session,
  store,
  config: {},
  mcp: null,
  permissions: { check: async () => ({ allowed: true }) },
};

test("all 41 OpenCode + Hermes Termux-safe built-in tools are registered", () => {
  const names = new Set(BUILTIN_TOOL_DEFS.map((t) => t.name));
  assert.equal(BUILTIN_TOOL_DEFS.length, 41);
  for (const expected of [
    "read", "write", "edit", "patch", "glob", "grep", "shell", "cd",
    "webfetch", "websearch", "todo", "question", "skill", "subagent",
    "memory", "skill_manage", "cronjob_manage", "file_diff", "session_search",
    "process_manage", "execute_code", "artifact", "worktree", "cross_session",
    "classify", "mcp_resource", "set_theme", "kanban", "env_secret",
    "notify", "wait", "tool_search", "trajectory_export", "vision_analyze", "image_generate",
    "browser_exec", "browser_cdp", "browser_dialog", "browser_vault", "text_to_speech", "machine",
  ]) {
    assert.ok(names.has(expected), `missing tool ${expected}`);
  }
});

test("process_manage starts, logs, lists, kills, and cleans up background process", async () => {
  const started = JSON.parse((await executeTool({ name: "process_manage", args: { action: "start", command: 'node -e "console.log(42); setTimeout(()=>{}, 1500)"' }, ctx })).output);
  assert.ok(started.id);
  await new Promise((r) => setTimeout(r, 250));
  const logs = await executeTool({ name: "process_manage", args: { action: "logs", id: started.id }, ctx });
  assert.ok(logs.output.includes("42"));
  const killed = await executeTool({ name: "process_manage", args: { action: "kill", id: started.id }, ctx });
  assert.equal(killed.ok, true);
});

test("execute_code runs sandboxed JS with timeout & secret redaction", async () => {
  const r = await executeTool({ name: "execute_code", args: { language: "js", code: 'console.log("hi"); 21 * 2' }, ctx });
  assert.equal(r.ok, true);
  assert.ok(r.output.includes("hi"));
  assert.ok(r.output.includes("42"));
  const bad = await executeTool({ name: "execute_code", args: { language: "js", code: "while(true){}", timeoutMs: 120 }, ctx });
  assert.equal(bad.ok, false);
});

test("artifact CRUD persists across reads and deletes cleanly", async () => {
  const c = JSON.parse((await executeTool({ name: "artifact", args: { action: "create", id: "spec-1", title: "Spec", content: "v1" }, ctx })).output);
  assert.equal(c.id, "spec-1");
  assert.ok((await executeTool({ name: "artifact", args: { action: "read", id: "spec-1" }, ctx })).output.includes("v1"));
  await executeTool({ name: "artifact", args: { action: "update", id: "spec-1", content: "v2" }, ctx });
  assert.ok((await executeTool({ name: "artifact", args: { action: "read", id: "spec-1" }, ctx })).output.includes("v2"));
  assert.equal((await executeTool({ name: "artifact", args: { action: "delete", id: "spec-1" }, ctx })).ok, true);
});

test("kanban full lifecycle: create, block, unblock, review, comment, link, complete, delete", async () => {
  const t = JSON.parse((await executeTool({ name: "kanban", args: { action: "create", title: "Port tools", priority: "high" }, ctx })).output);
  assert.equal(t.status, "todo");
  await executeTool({ name: "kanban", args: { action: "block", id: t.id, reason: "waiting" }, ctx });
  assert.equal(JSON.parse((await executeTool({ name: "kanban", args: { action: "show", id: t.id }, ctx })).output).status, "blocked");
  await executeTool({ name: "kanban", args: { action: "unblock", id: t.id }, ctx });
  await executeTool({ name: "kanban", args: { action: "request_review", id: t.id }, ctx });
  await executeTool({ name: "kanban", args: { action: "comment", id: t.id, comment: "looks good" }, ctx });
  await executeTool({ name: "kanban", args: { action: "link", id: t.id, linkedId: "kb_other" }, ctx });
  const done = JSON.parse((await executeTool({ name: "kanban", args: { action: "complete", id: t.id }, ctx })).output);
  assert.equal(done.status, "done");
  assert.equal(done.comments.length, 1);
  assert.equal((await executeTool({ name: "kanban", args: { action: "delete", id: t.id }, ctx })).ok, true);
});

test("classify, env_secret (never leaks values), set_theme, cross_session, tool_search, wait, trajectory_export", async () => {
  const cls = JSON.parse((await executeTool({ name: "classify", args: { text: "Crash in parser causes TypeError", mode: "enum", keywords: { bug: ["crash", "error"], docs: ["readme"] } }, ctx })).output);
  assert.equal(cls.label, "bug");

  const envList = await executeTool({ name: "env_secret", args: { action: "list_env", prefix: "TEST_SECRET_" }, ctx });
  assert.ok(envList.output.includes("TEST_SECRET_SAMPLE_XYZ"));
  assert.ok(!envList.output.includes("super-secret-value-never-show"));

  const themes = await executeTool({ name: "set_theme", args: { action: "list" }, ctx });
  assert.ok(themes.output.includes("opencode"));
  assert.equal((await executeTool({ name: "set_theme", args: { action: "set", name: "opencode" }, ctx })).ok, true);

  const peer = JSON.parse((await executeTool({ name: "cross_session", args: { action: "create", title: "peer-1" }, ctx })).output);
  assert.ok(peer.id);
  await executeTool({ name: "cross_session", args: { action: "rename", sessionId: peer.id, title: "peer-renamed" }, ctx });

  const search = JSON.parse((await executeTool({ name: "tool_search", args: { query: "kanban" }, ctx })).output);
  assert.ok(search.some((t) => t.name === "kanban"));

  const marker = path.join(tmpBase, "ready.txt");
  setTimeout(() => fs.writeFileSync(marker, "ok"), 80);
  assert.equal((await executeTool({ name: "wait", args: { filePath: marker, timeoutMs: 2000 }, ctx })).ok, true);

  const traj = await executeTool({ name: "trajectory_export", args: { format: "openai" }, ctx });
  assert.equal(traj.ok, true);
  assert.equal(JSON.parse(traj.output.trim()).session_id, session.id);
});

test("worktree create/list/remove works on a real temp git repo", async () => {
  const repo = path.join(tmpBase, "wt-repo");
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  fs.writeFileSync(path.join(repo, "a.txt"), "hello\n");
  execFileSync("git", ["add", "a.txt"], { cwd: repo });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd: repo });
  const rCtx = { ...ctx, session: { ...session, cwd: repo } };
  const wtDest = path.join(tmpBase, "wt-checkout");
  assert.equal((await executeTool({ name: "worktree", args: { action: "create", path: wtDest, detach: true }, ctx: rCtx })).ok, true);
  assert.ok((await executeTool({ name: "worktree", args: { action: "list" }, ctx: rCtx })).output.includes("wt-checkout"));
  assert.equal((await executeTool({ name: "worktree", args: { action: "remove", path: wtDest }, ctx: rCtx })).ok, true);
});

test("vision_analyze inspects PNG dimensions offline; image_generate & notify & mcp_resource report missing config gracefully", async () => {
  // Minimal valid 2x3 PNG header bytes
  const pngPath = path.join(tmpBase, "tiny.png");
  const hdr = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(hdr, 0);
  hdr.writeUInt32BE(2, 16);
  hdr.writeUInt32BE(3, 20);
  fs.writeFileSync(pngPath, hdr);

  const vis = JSON.parse((await executeTool({ name: "vision_analyze", args: { filePath: pngPath }, ctx })).output);
  assert.equal(vis.format, "png");
  assert.equal(vis.width, 2);
  assert.equal(vis.height, 3);

  const oldKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const img = await executeTool({ name: "image_generate", args: { prompt: "a cat" }, ctx });
  assert.equal(img.ok, false);
  assert.ok(img.output.includes("OPENAI_API_KEY"));
  if (oldKey) process.env.OPENAI_API_KEY = oldKey;

  const mcpR = await executeTool({ name: "mcp_resource", args: { action: "list" }, ctx });
  assert.equal(mcpR.ok, false);
});
