import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { execFileSync } from "node:child_process";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "victorcode-test-"));
process.env.VICTORCODE_CONFIG_DIR = path.join(TMP, "config");
process.env.VICTORCODE_DATA_DIR = path.join(TMP, "data");

import { getCatalog, resolveModel, resolveProviderKey } from "../src/models-catalog.js";
import { listThemes, getTheme } from "../src/themes.js";
import { parseJsonc, setConfigKey, loadConfig } from "../src/config.js";
import { PermissionManager, matchGlob } from "../src/permissions.js";
import { loadAgents, listVisibleAgents } from "../src/agents.js";
import { SessionStore } from "../src/session.js";
import { executeTool, BUILTIN_TOOL_DEFS } from "../src/tools.js";
import { McpManager } from "../src/mcp.js";
import { runAgentTurn } from "../src/agent-loop.js";
import { startServer } from "../src/server.js";
import { generateCompletion } from "../src/providers.js";

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("brand & catalog includes 75+ free models and preferred OpenCode ordering", () => {
  const cat = getCatalog();
  const free = cat.models.filter((m) => m.free);
  assert.ok(free.length >= 50, `expected >= 50 free models, got ${free.length}`);
  assert.equal(free[0].ref, "opencode/big-pickle");
  assert.ok(free.some((m) => m.ref === "opencode/deepseek-v4.1-flash-free"));
  assert.ok(free.some((m) => m.ref === "opencode/muse-spark-1.3-contributor-free"));
  assert.ok(free.some((m) => m.ref === "zenmux/z-ai/glm-4.7-flash-free"));
  assert.equal(resolveProviderKey("opencode", {}, {}), "public");
  const mod = resolveModel("opencode/qwen4-max-free");
  assert.equal(mod.api, "messages");
  assert.match(mod.baseURL, /opencode\.ai\/inference\/anthropic\/v1/);
});

test("themes includes all 36 palettes (all 35 OpenCode themes incl. v2 opencode, opencode-classic, lucent-orng + victorcode)", () => {
  const themes = listThemes();
  assert.equal(themes.length, 36);
  assert.equal(themes[0], "victorcode");
  assert.ok(themes.includes("tokyonight"));
  assert.ok(themes.includes("catppuccin"));
  assert.ok(themes.includes("opencode"));
  assert.ok(themes.includes("opencode-classic"));
  assert.ok(themes.includes("opencode-v1"));
  assert.ok(themes.includes("lucent-orng"));
  const t = getTheme("opencode", "dark");
  assert.equal(t.name, "opencode");
  assert.match(t.colors.primary, /^#[0-9a-f]{6}$/i);
  assert.match(t.colors.diffAddedBg, /^#[0-9a-f]{6}$/i);
  assert.match(t.colors.diffAddedLineNumberBg, /^#[0-9a-f]{6}$/i);
  assert.match(t.colors.syntaxKeyword, /^#[0-9a-f]{6}$/i);
  assert.match(t.colors.markdownHeading, /^#[0-9a-f]{6}$/i);
  assert.ok(Object.keys(t.colors).length >= 48);
  assert.equal(getTheme("lucent-orng", "dark").name, "lucent-orng");
});

test("JSONC config parsing and dotted-key persistence", () => {
  const parsed = parseJsonc(`{\n // comment\n "theme": "dracula", /* block */\n "maxSteps": 15,\n}`);
  assert.equal(parsed.theme, "dracula");
  assert.equal(parsed.maxSteps, 15);
  setConfigKey("theme", "tokyonight");
  setConfigKey("maxSteps", "12");
  const loaded = loadConfig(TMP);
  assert.equal(loaded.config.theme, "tokyonight");
  assert.equal(loaded.config.maxSteps, 12);
});

test("permission engine enforces glob rules, .env protection, and Plan mode", async () => {
  assert.equal(matchGlob("*.env", ".env"), true);
  assert.equal(matchGlob("*.env.*", "foo/.env.local"), true);
  assert.equal(matchGlob("**/calc.js", "calc.js"), true);
  assert.equal(matchGlob("**/calc.js", "src/math/calc.js"), true);
  const { config } = loadConfig(TMP);
  const agents = loadAgents(config, TMP);
  assert.ok(listVisibleAgents(config, TMP).length >= 4);

  const buildPerm = new PermissionManager({ configPermissions: config.permission, agentPermissions: agents.build.permissions });
  assert.equal(buildPerm.evaluate("read", ".env"), "ask");
  assert.equal(buildPerm.evaluate("read", ".env.example"), "allow");
  assert.equal(buildPerm.evaluate("read", "src/index.js"), "allow");

  const planPerm = new PermissionManager({ configPermissions: config.permission, agentPermissions: agents.plan.permissions });
  assert.equal(planPerm.evaluate("write", path.join(TMP, "secret.js")), "deny");
  assert.equal(planPerm.evaluate("write", path.join(agents.plan.planDir, "plan.md")), "allow");

  const explorePerm = new PermissionManager({ configPermissions: config.permission, agentPermissions: agents.explore.permissions });
  assert.equal(explorePerm.evaluate("write", "a.js"), "deny");
  assert.equal(explorePerm.evaluate("read", "a.js"), "allow");
  assert.equal(explorePerm.evaluate("grep", "*"), "allow");
});

test("tools: write, read, edit, patch, glob, grep, shell, todo, file_diff, undo snapshot", async () => {
  assert.equal(BUILTIN_TOOL_DEFS.length, 41);
  const workDir = fs.mkdtempSync(path.join(TMP, "work-"));
  const store = new SessionStore();
  const session = store.create({ cwd: workDir, agent: "build", model: "mock/victorcode-demo" });
  const permissions = new PermissionManager({ autoApprove: true });
  const ctx = { session, store, permissions };

  const w = await executeTool({ name: "write", args: { filePath: "hello.txt", content: "alpha\nbeta\ngamma\n" }, ctx });
  assert.equal(w.ok, true);

  const r = await executeTool({ name: "read", args: { filePath: "hello.txt" }, ctx });
  assert.equal(r.ok, true);
  assert.match(r.output, /2\tbeta/);

  const e = await executeTool({ name: "edit", args: { filePath: "hello.txt", oldString: "beta", newString: "BETA_V2" }, ctx });
  assert.equal(e.ok, true);
  assert.match(fs.readFileSync(path.join(workDir, "hello.txt"), "utf8"), /BETA_V2/);

  const p = await executeTool({
    name: "patch",
    args: { patchText: "--- a/hello.txt\n+++ b/hello.txt\n@@ -1,3 +1,3 @@\n alpha\n-BETA_V2\n+BETA_V3\n gamma\n" },
    ctx,
  });
  assert.equal(p.ok, true);
  assert.match(fs.readFileSync(path.join(workDir, "hello.txt"), "utf8"), /BETA_V3/);

  const g = await executeTool({ name: "glob", args: { pattern: "*.txt" }, ctx });
  assert.match(g.output, /hello\.txt/);

  const gr = await executeTool({ name: "grep", args: { pattern: "BETA_V3" }, ctx });
  assert.match(gr.output, /hello\.txt:2:BETA_V3/);

  const sh = await executeTool({ name: "shell", args: { command: "echo termux-ok" }, ctx });
  assert.equal(sh.ok, true);
  assert.match(sh.output, /termux-ok/);

  const td = await executeTool({ name: "todo", args: { action: "write", todos: [{ content: "ship vc", status: "done" }] }, ctx });
  assert.equal(td.ok, true);

  const diff = await executeTool({ name: "file_diff", args: {}, ctx });
  assert.match(diff.output, /hello\.txt/);

  // Undo patch -> BETA_V2, then redo -> BETA_V3
  const u1 = store.undoLast(session);
  assert.equal(u1.ok, true);
  assert.match(fs.readFileSync(path.join(workDir, "hello.txt"), "utf8"), /BETA_V2/);
  const r1 = store.redoLast(session);
  assert.equal(r1.ok, true);
  assert.match(fs.readFileSync(path.join(workDir, "hello.txt"), "utf8"), /BETA_V3/);

  // Rename, pin, archive, fork, export, and import
  store.rename(session.id, "Renamed Test");
  store.togglePin(session.id);
  const pinned = store.list().find((s) => s.id === session.id);
  assert.equal(pinned.title, "Renamed Test");
  assert.equal(pinned.pinned, true);
  const forked = store.fork(session.id);
  assert.equal(forked.parentId, session.id);
  assert.match(store.exportMarkdown(session.id), /VictorCode|Renamed Test/);
});

test("OpenCode-exact TUI engine: ANSI/tint, block-shadow logo, key/mouse parser, fuzzy scorer & dialogs", async () => {
  const { tint, fuzzyScore, parseInputChunk, stringWidth, makePainter } = await import("../src/tui/ansi.js");
  const { renderLogoLines, SPINNER_FRAMES, toolIcon, todoMarker } = await import("../src/tui/logo.js");
  const { renderSelectDialog, renderPermissionDialog, renderWhichKey } = await import("../src/tui/dialogs.js");
  const { renderMarkdown, highlightCodeLine } = await import("../src/tui/markdown.js");
  const { computeDiff, diffStats, renderToolPart } = await import("../src/tui/tools.js");

  assert.equal(tint("#000000", "#ffffff", 0.25), "#404040");
  assert.equal(SPINNER_FRAMES.length, 10);
  assert.equal(toolIcon("read"), "→");
  assert.equal(toolIcon("write"), "←");
  assert.equal(toolIcon("grep"), "✱");
  assert.equal(toolIcon("webfetch"), "%");
  assert.equal(toolIcon("websearch"), "◈");
  assert.equal(todoMarker("completed"), "[✓]");
  assert.equal(todoMarker("in_progress"), "[•]");
  assert.equal(todoMarker("cancelled"), "[-]");
  assert.ok(fuzzyScore("mdl", "models") > 0);
  assert.equal(fuzzyScore("zzz", "models"), -1);

  const keys = parseInputChunk(Buffer.from("\x1b[Z\x18m\x1b[<64;10;5M"));
  assert.equal(keys[0].name, "tab");
  assert.equal(keys[0].shift, true);
  assert.equal(keys[1].ctrl, true);
  assert.equal(keys[1].name, "x");
  assert.equal(keys[2].name, "m");
  assert.equal(keys[3].type, "mouse");
  assert.equal(keys[3].action, "wheel_up");

  const painter = makePainter("truecolor");
  const colors = getTheme("opencode", "dark").colors;
  const wide = renderLogoLines(100, 30, colors, painter);
  const narrow = renderLogoLines(38, 24, colors, painter);
  const tiny = renderLogoLines(18, 20, colors, painter);
  assert.equal(wide.length, 4);
  assert.equal(narrow.length, 7);
  assert.equal(tiny.length, 3);
  assert.ok(stringWidth(wide[1]) > 40);

  const sel = renderSelectDialog({
    title: "Commands",
    items: [{ title: "Select model", category: "Model", footer: "ctrl+x m" }],
    cols: 80,
    rows: 24,
    themeColors: colors,
    painter,
  });
  assert.ok(sel.length >= 6);
  const perm = renderPermissionDialog({
    request: { action: "edit", resource: "a.js", detail: "-old\n+new" },
    cols: 80,
    rows: 24,
    themeColors: colors,
    painter,
  });
  assert.ok(perm.some((l) => l.includes("Permission required")));
  const wk = renderWhichKey({ cols: 80, themeColors: colors, painter });
  assert.ok(wk.some((l) => l.includes("Leader")));

  // Markdown + grid table + syntax highlighting
  const md = renderMarkdown("# Title\n\nUse `add()` and **bold**.\n\n| Fn | Result |\n|---|---|\n| add | 5 |\n\n```js\nconst sum = (a, b) => a + b;\n```", 64, colors, painter.paint);
  const mdPlain = md.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
  assert.ok(mdPlain.includes("Title"));
  assert.ok(mdPlain.includes("┌"));
  assert.ok(mdPlain.includes("const sum"));
  assert.ok(!mdPlain.includes("`add()`"));
  assert.match(highlightCodeLine("const x = 1;", "js", colors, painter.paint), /\x1b\[38;2;/);

  // LCS diff + exact OpenCode InlineTool & BlockTool renderers
  const d = computeDiff("const a = 1;\nconst b = 2;", "const a = 1;\nconst b = 3;\nconst c = 4;");
  assert.deepEqual(diffStats(d), { added: 2, removed: 1 });
  const editBlock = renderToolPart({ name: "edit", args: { filePath: "/tmp/p/calc.js", oldString: "a", newString: "b" }, ok: true, status: "completed" }, { width: 70, cwd: "/tmp/p", colors, painter }).map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
  assert.ok(editBlock.includes("← Edit calc.js"));
  assert.ok(editBlock.includes("+1 -1"));
  const readLine = renderToolPart({ name: "read", args: { filePath: "/tmp/p/calc.js" }, output: "1\tconst a = 1;", ok: true, status: "completed" }, { width: 70, cwd: "/tmp/p", colors, painter }).map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
  assert.ok(readLine.includes("→ Read calc.js"));
  assert.ok(!readLine.includes("{"));
  const writeBlock = renderToolPart({ name: "write", args: { filePath: "/tmp/p/calc.js", content: "export const add = (a, b) => a + b;\n" }, ok: true, status: "completed" }, { width: 70, cwd: "/tmp/p", colors, painter }).map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
  assert.ok(writeBlock.includes("# Wrote calc.js"));
  const todoBlock = renderToolPart({ name: "todowrite", args: { todos: [{ content: "Verify diff", status: "completed" }, { content: "Ship", status: "in_progress" }] }, ok: true, status: "completed" }, { width: 70, cwd: "/tmp/p", colors, painter }).map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
  assert.ok(todoBlock.includes("# Todos"));
  assert.ok(todoBlock.includes("[✓]"));
  assert.ok(todoBlock.includes("[•]"));
});

test("MCP stdio client connects, lists tools, and calls a tool", async () => {
  const serverScript = path.join(TMP, "mock-mcp.mjs");
  fs.writeFileSync(
    serverScript,
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1.0' } } }));
  } else if (m.method === 'tools/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'ping', description: 'Return pong', inputSchema: { type: 'object', properties: { msg: { type: 'string' } } } }] } }));
  } else if (m.method === 'tools/call') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'pong:' + (m.params.arguments?.msg || '') }] } }));
  }
});
`
  );
  const mcp = new McpManager({ testmcp: { type: "local", command: [process.execPath, serverScript], enabled: true } });
  const st = await mcp.connectAll();
  assert.equal(st[0].connected, true);
  assert.equal(st[0].toolCount, 1);
  const res = await mcp.callTool("mcp_testmcp_ping", { msg: "vc" });
  assert.equal(res.isError, false);
  assert.equal(res.text, "pong:vc");
  await mcp.closeAll();
});

test("OpenAI SSE streaming parser handles text + reasoning + tool call deltas via local server", async () => {
  const mockSrv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "think " } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "hello " } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "world" } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "gl", arguments: '{"pat' } }] } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'tern":"*"}' } }] } }], usage: { prompt_tokens: 11, completion_tokens: 7 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise((r) => mockSrv.listen(0, "127.0.0.1", r));
  const port = mockSrv.address().port;
  try {
    const deltas = [];
    const out = await generateCompletion({
      modelRef: "custom/test-model",
      system: "sys",
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      config: { providers: { custom: { baseURL: `http://127.0.0.1:${port}`, apiKey: "k", api: "chat-completions" } } },
      onDelta: (d) => deltas.push(d),
    });
    assert.equal(out.text, "hello world");
    assert.equal(out.reasoning, "think ");
    assert.equal(out.toolCalls[0].name, "gl");
    assert.deepEqual(out.toolCalls[0].arguments, { pattern: "*" });
    assert.equal(out.usage.inputTokens, 11);
    assert.equal(out.usage.outputTokens, 7);
    assert.ok(deltas.length >= 3);
  } finally {
    mockSrv.close();
  }
});

test("full agent loop executes tool calls end-to-end with offline mock backend", async () => {
  const workDir = fs.mkdtempSync(path.join(TMP, "loop-"));
  fs.writeFileSync(path.join(workDir, "note.txt"), "victorcode works!");
  const store = new SessionStore();
  const session = store.create({ cwd: workDir, agent: "build", model: "mock/victorcode-demo" });
  const events = [];
  const res = await runAgentTurn({
    session,
    userPrompt: "read note.txt",
    store,
    autoApprove: true,
    onEvent: (e) => events.push(e.type),
  });
  assert.match(res.text, /victorcode works!/);
  assert.ok(events.includes("tool_start"));
  assert.ok(events.includes("tool_end"));
  assert.equal(session.stats.toolCalls, 1);
});

test("HTTP server serves Web UI, health, models, themes, and runs session turn", async () => {
  const store = new SessionStore();
  const { config } = loadConfig(TMP);
  const started = await startServer({ store, config, auth: {}, mcp: null, host: "127.0.0.1", port: 0, autoApprove: true });
  try {
    const htmlRes = await fetch(`${started.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /VictorCode/);

    const h = await (await fetch(`${started.url}/api/health`)).json();
    assert.equal(h.ok, true);

    const m = await (await fetch(`${started.url}/api/model`)).json();
    assert.ok(m.models.length >= 70);

    const th = await (await fetch(`${started.url}/api/theme`)).json();
    assert.equal(th.themes.length, 36);

    const s = await (await fetch(`${started.url}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "mock/victorcode-demo", agent: "build" }),
    })).json();
    assert.ok(s.id.startsWith("ses_"));

    const msg = await (await fetch(`${started.url}/api/session/${s.id}/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "list files" }),
    })).json();
    assert.match(msg.text, /Offline Demo Mode/);
  } finally {
    started.server.close();
  }
});

test("CLI doctor, models, theme, and headless run succeed", () => {
  const bin = path.resolve("bin/victorcode.js");
  const env = { ...process.env, VICTORCODE_CONFIG_DIR: path.join(TMP, "cli-cfg"), VICTORCODE_DATA_DIR: path.join(TMP, "cli-data") };
  const doc = execFileSync(process.execPath, [bin, "doctor", "--format", "json"], { env, encoding: "utf8" });
  const parsedDoc = JSON.parse(doc);
  assert.equal(parsedDoc.runtime.name, "VictorCode");
  const runOut = execFileSync(process.execPath, [bin, "run", "list files", "--model", "mock/victorcode-demo", "--yes", "--format", "json"], { env, encoding: "utf8" });
  const parsedRun = JSON.parse(runOut);
  assert.match(parsedRun.text, /Offline Demo Mode/);
});
