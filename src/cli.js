import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync } from "node:child_process";
import { APP_NAME, APP_VERSION, getRuntimeSummary, is32Bit, isTermux } from "./brand.js";
import { getGlobalConfigPath, loadAuth, loadConfig, removeAuthEntry, saveAuthEntry, setConfigKey } from "./config.js";
import { getCatalog, PROVIDER_META, refreshCatalogFromRemote, resolveModel } from "./models-catalog.js";
import { listVisibleAgents, loadAgents } from "./agents.js";
import { listThemes, makeStyler } from "./themes.js";
import { SessionStore } from "./session.js";
import { McpManager } from "./mcp.js";
import { runAgentTurn } from "./agent-loop.js";
import { startTui } from "./tui.js";
import { startServer } from "./server.js";
import { getMemoryFilePath, loadMemoryStore } from "./memory.js";
import { buildLearningGraph, createSkill, listSkillsDetailed, scanAllSkills } from "./skills-manager.js";
import { createJob, listExecutions, listJobs, pauseJob, removeJob, resumeJob, runJobNow } from "./cron.js";
import { exportTrajectoryJsonl, saveTrajectory } from "./trajectory.js";
import { getGatewayConfig, getGatewayStatus, sendNotification, startTelegramGateway } from "./gateway.js";
import { cdpSession } from "./browser-cdp.js";
import { formatSkillScanReport } from "./security.js";

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a.startsWith("-") && a.length === 2) {
      const map = { m: "model", a: "agent", f: "format", s: "session", p: "port", h: "help", v: "version", y: "yes" };
      const key = map[a[1]] || a[1];
      const next = argv[i + 1];
      if ((key === "help" || key === "version" || key === "yes") || !next || next.startsWith("-")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function printHelp() {
  console.log(`${APP_NAME} v${APP_VERSION} — AI coding agent built for 32-bit Termux, Linux, macOS & Windows

Usage:
  victorcode                       Launch full-screen OpenCode-exact TUI
  victorcode mini                  Launch inline scrollback mini TUI
  victorcode run "<prompt>"        Run a headless coding turn
  victorcode serve                 Start HTTP API + responsive Web UI server
  victorcode pair                  Show phone/LAN Web UI pairing info
  victorcode api <METHOD> <path>   Call a running VictorCode server endpoint
  victorcode models [options]      List free, local, and BYOK models
  victorcode auth <cmd>            list | login | logout | export | import | env
  victorcode login [provider]      Shortcut for auth login
  victorcode mcp <cmd>             list | add <name> <cmd...> | remove <name> | test
  victorcode session <cmd>         list | show | delete | fork | rename | pin | export | import | search
  victorcode agent <cmd>           list | show <id>
  victorcode theme <cmd>           list | set <name> | preview <name>
  victorcode memory <cmd>          list | add <memory|user> <text> | remove <memory|user> <match> | path
  victorcode skills <cmd>          list | scan | graph | create <name> <desc> <body>
  victorcode cron <cmd>            list | add <schedule> <prompt> | pause | resume | remove | run | logs
  victorcode trajectory <cmd>      export [sessionId] [--out file] [--sharegpt]
  victorcode gateway <cmd>         status | start | notify <message>
  victorcode browser <cmd>         status | connect <cdpUrl> | launch [--port] | tabs | close
  victorcode config <cmd>          show | path | set <key> <value>
  victorcode debug <cmd>           agents | config | paths
  victorcode service <cmd>         status | start | stop info
  victorcode stats                 Show usage & token statistics
  victorcode acp                   Run Agent Client Protocol stdio server
  victorcode doctor                Check runtime, 32-bit Termux status, tools & providers
  victorcode reload                Verify and print active config sources
  victorcode upgrade               Show update instructions
  victorcode uninstall [--dry-run] Show or remove installed binaries (keeps data)
  victorcode version               Print version

Common flags:
  -m, --model <provider/id>        Select model (default: opencode/big-pickle)
  -a, --agent <id>                 Select agent (build | plan | explore | general)
  -s, --session <id>               Continue an existing session
  -c, --continue                   Continue the most recent session
  -y, --yes, --auto                Auto-approve permission prompts
  -f, --format <text|json>         Output format
  -p, --port <number>              Port for serve (default: 4096)
      --host <addr>                Host for serve (default: 0.0.0.0)
      --free                       Show only free/local models
      --refresh                    Refresh live catalog from models.opencode.ai`);
}

function checkCmd(bin, args = ["--version"]) {
  try {
    const out = execFileSync(bin, args, { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "pipe"] });
    return out.split("\n")[0].trim();
  } catch {
    return null;
  }
}

async function runAcp({ store, config, auth, mcp }) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n");
    const err = (code, message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code, message } }) + "\n");

    try {
      if (msg.method === "initialize") {
        reply({ protocolVersion: 1, agentInfo: { name: APP_NAME, version: APP_VERSION }, capabilities: { loadSession: true } });
      } else if (msg.method === "session/new") {
        const s = store.create({ agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: msg.params?.cwd || process.cwd() });
        reply({ sessionId: s.id });
      } else if (msg.method === "session/prompt") {
        const s = store.get(msg.params?.sessionId) || store.create({ agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle" });
        const text = (msg.params?.prompt || []).map((p) => p.text || "").join("\n") || String(msg.params?.text || "");
        const out = await runAgentTurn({ session: s, userPrompt: text, store, config, auth, mcp, autoApprove: false });
        reply({ stopReason: "end_turn", text: out.text });
      } else {
        err(-32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      err(-32000, e.message);
    }
  });
}

export async function main(argv = []) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0] || "";
  const rest = positionals.slice(1);

  if (flags.help || cmd === "help") return printHelp();
  if (flags.version || cmd === "version") {
    console.log(`${APP_NAME} v${APP_VERSION}`);
    return;
  }

  const { config, sources, globalPath } = loadConfig(process.cwd());
  const auth = loadAuth();
  const store = new SessionStore();
  const styler = makeStyler(config.theme || "victorcode", config.themeMode || "dark");

  // Default: launch interactive TUI (full-screen OpenCode-exact on TTY, mini on pipes)
  if (!cmd || cmd === "mini") {
    const mcp = new McpManager(config.mcp);
    if (Object.keys(config.mcp || {}).length) await mcp.connectAll();
    let initialSession = flags.session ? store.get(flags.session) : null;
    if (!initialSession && flags.continue) {
      const latest = store.list()[0];
      if (latest) initialSession = store.get(latest.id);
    }
    if (initialSession && flags.model) initialSession.model = flags.model;
    if (initialSession && flags.agent) initialSession.agent = flags.agent;
    if (!initialSession && (flags.model || flags.agent)) {
      initialSession = store.create({
        agent: flags.agent || config.defaultAgent || "build",
        model: flags.model || config.defaultModel || "opencode/big-pickle",
        cwd: process.cwd(),
      });
    }
    try {
      await startTui({
        store,
        config,
        auth,
        mcp,
        initialSession,
        autoApprove: Boolean(flags.yes || flags.auto),
        mini: cmd === "mini" || Boolean(flags.mini),
      });
    } finally {
      await mcp.closeAll();
    }
    return;
  }

  switch (cmd) {
    case "login": {
      const pid = rest[0] || "openrouter";
      let key = flags.key ? String(flags.key) : "";
      if (!key) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        key = await new Promise((resolve) => rl.question(`Enter API key for ${pid}: `, (a) => { rl.close(); resolve(a.trim()); }));
      }
      if (!key) throw new Error("Empty API key");
      const p = saveAuthEntry(pid, { apiKey: key });
      console.log(styler.success(`Saved credentials for ${pid} in ${p}`));
      return;
    }

    case "debug": {
      const sub = rest[0] || "paths";
      const rt = getRuntimeSummary();
      if (sub === "agents") console.log(JSON.stringify(loadAgents(config, process.cwd()), null, 2));
      else if (sub === "config") console.log(JSON.stringify({ sources, globalPath, config }, null, 2));
      else console.log(JSON.stringify({ home: process.env.HOME, config: rt.configDir, data: rt.dataDir, globalConfig: globalPath, arch: rt.arch, is32Bit: rt.is32Bit, isTermux: rt.isTermux }, null, 2));
      return;
    }

    case "api": {
      const base = String(flags.server || "http://127.0.0.1:4096").replace(/\/$/, "");
      const method = (rest.length >= 2 ? rest[0] : "GET").toUpperCase();
      const apiPath = rest.length >= 2 ? rest[1] : rest[0] || "/api/health";
      const url = `${base}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", ...(flags.password ? { Authorization: `Bearer ${flags.password}` } : {}) },
        body: flags.data ? String(flags.data) : undefined,
      });
      console.log(await res.text());
      return;
    }

    case "pair": {
      console.log(styler.bold(`${APP_NAME} Device Pairing (Phone / LAN)`));
      console.log("  1. Start server: VICTORCODE_PASSWORD=<secret> victorcode serve --host 0.0.0.0 --port 4096");
      console.log("  2. Open on another device on the same Wi-Fi: http://<device-ip>:4096");
      console.log("  3. Sign in using Basic/Bearer password <secret>.");
      return;
    }

    case "service": {
      const sub = rest[0] || "status";
      console.log(`${APP_NAME} service (${sub}): run in foreground with 'victorcode serve' (or in Termux with 'termux-wake-lock && victorcode serve &').`);
      return;
    }

    case "reload": {
      console.log(styler.success("Reloaded configuration:"));
      console.log(JSON.stringify({ sources, theme: config.theme, model: config.defaultModel, agent: config.defaultAgent }, null, 2));
      return;
    }

    case "uninstall": {
      const dry = Boolean(flags["dry-run"] || !flags.force);
      const binDir = isTermux() ? path.join(process.env.PREFIX || "/data/data/com.termux/files/usr", "bin") : path.join(process.env.HOME || "", ".local/bin");
      console.log(dry ? "[dry-run] Would remove symlinks (keeps sessions & config):" : "Removing symlinks (keeps sessions & config):");
      for (const b of ["victorcode", "vc"]) {
        const target = path.join(binDir, b);
        console.log(`  - ${target}`);
        if (!dry && fs.existsSync(target)) fs.unlinkSync(target);
      }
      return;
    }
    case "run": {
      const prompt = rest.join(" ").trim();
      if (!prompt) throw new Error('Usage: victorcode run "<prompt>"');
      const mcp = new McpManager(config.mcp);
      if (Object.keys(config.mcp || {}).length) await mcp.connectAll();
      const session =
        (flags.session && store.get(flags.session)) ||
        store.create({
          agent: flags.agent || config.defaultAgent || "build",
          model: flags.model || config.defaultModel || "opencode/big-pickle",
          cwd: process.cwd(),
        });
      if (flags.model) session.model = flags.model;
      if (flags.agent) session.agent = flags.agent;
      const asJson = flags.format === "json";
      const events = [];
      try {
        const out = await runAgentTurn({
          session,
          userPrompt: prompt,
          store,
          config,
          auth,
          mcp,
          autoApprove: Boolean(flags.yes),
          onEvent: (evt) => {
            if (asJson) {
              events.push(evt);
              return;
            }
            if (evt.type === "delta" && evt.kind === "text" && evt.text) process.stdout.write(evt.text);
            else if (evt.type === "tool_start") process.stderr.write(styler.info(`\n⚙ ${evt.name}`) + styler.muted(` ${JSON.stringify(evt.arguments)}\n`));
            else if (evt.type === "tool_end") process.stderr.write(`  ${evt.ok ? styler.success("✓") : styler.error("✗")} ${String(evt.output || "").split("\n")[0].slice(0, 120)}\n`);
          },
        });
        if (asJson) {
          console.log(JSON.stringify({ sessionId: session.id, model: session.model, agent: session.agent, text: out.text, stats: session.stats, events }, null, 2));
        } else {
          process.stdout.write("\n");
        }
      } finally {
        await mcp.closeAll();
      }
      return;
    }

    case "serve": {
      const mcp = new McpManager(config.mcp);
      if (Object.keys(config.mcp || {}).length) await mcp.connectAll();
      const host = String(flags.host || "0.0.0.0");
      const port = Number(flags.port || 4096);
      const started = await startServer({
        store,
        config,
        auth,
        mcp,
        host,
        port,
        password: flags.password ? String(flags.password) : process.env.VICTORCODE_PASSWORD || "",
        autoApprove: Boolean(flags.yes),
      });
      console.log(styler.bold(styler.primary(`${APP_NAME} v${APP_VERSION} server listening`)));
      console.log(`  Web UI:  ${styler.success(started.url)}`);
      console.log(`  API:     ${started.url}/api/health`);
      console.log(`  Host:    ${host}:${port} (${process.platform}/${process.arch}${is32Bit() ? " 32-bit" : ""})`);
      await new Promise(() => {}); // keep alive
      return;
    }

    case "models": {
      if (flags.refresh) {
        const refreshed = await refreshCatalogFromRemote();
        if (flags.format !== "json") {
          console.log(styler.success(`Refreshed catalog: ${refreshed.freeModels.length} free models from ${refreshed.source}`));
        }
      }
      const cat = getCatalog({ config, auth });
      let list = cat.models;
      if (flags.free) list = list.filter((m) => m.free);
      if (flags.provider) list = list.filter((m) => m.providerID === flags.provider);
      if (flags.format === "json" || flags.json) {
        console.log(JSON.stringify({ source: cat.source, fetchedAt: cat.fetchedAt, count: list.length, models: list }, null, 2));
      } else {
        console.log(styler.bold(`${APP_NAME} Models (${list.length})`) + styler.muted(`  source: ${cat.source}`));
        for (const m of list) {
          const badge = m.free ? styler.success("[FREE]") : styler.muted("[BYOK]");
          console.log(`  ${badge} ${styler.primary(m.ref.padEnd(44))} ${styler.muted(`${m.api.padEnd(16)} ctx:${Math.round((m.context || 0) / 1000)}k`)}`);
        }
      }
      return;
    }

    case "auth": {
      const sub = rest[0] || "list";
      if (sub === "list" || sub === "env") {
        console.log(styler.bold("Provider Authentication:"));
        for (const [pid, meta] of Object.entries(PROVIDER_META)) {
          const saved = Boolean(auth[pid]?.apiKey);
          const envSet = (meta.env || []).find((e) => process.env[e]);
          const status = saved ? styler.success("saved") : envSet ? styler.success(`env:${envSet}`) : meta.local ? styler.info("local (no key)") : pid === "opencode" ? styler.warning("public free key (rate-limited)") : styler.muted("not set");
          console.log(`  ${styler.primary(pid.padEnd(12))} ${status}`);
        }
      } else if (sub === "login") {
        const pid = rest[1];
        if (!pid) throw new Error("Usage: victorcode auth login <provider> [--key <key>]");
        let key = flags.key ? String(flags.key) : "";
        if (!key) {
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          key = await new Promise((resolve) => rl.question(`Enter API key for ${pid}: `, (a) => { rl.close(); resolve(a.trim()); }));
        }
        if (!key) throw new Error("Empty API key");
        const p = saveAuthEntry(pid, { apiKey: key });
        console.log(styler.success(`Saved credentials for ${pid} in ${p}`));
      } else if (sub === "logout") {
        const pid = rest[1];
        if (!pid) throw new Error("Usage: victorcode auth logout <provider>");
        const ok = removeAuthEntry(pid);
        console.log(ok ? styler.success(`Removed credentials for ${pid}`) : styler.muted(`No credentials saved for ${pid}`));
      } else {
        throw new Error(`Unknown auth subcommand: ${sub}`);
      }
      return;
    }

    case "mcp": {
      const sub = rest[0] || "list";
      if (sub === "list") {
        const mcp = new McpManager(config.mcp);
        if (Object.keys(config.mcp || {}).length) await mcp.connectAll();
        const st = mcp.status();
        await mcp.closeAll();
        if (flags.format === "json") console.log(JSON.stringify(st, null, 2));
        else if (!st.length) console.log(styler.muted("No MCP servers configured. Add one with: victorcode mcp add <name> <command...>"));
        else for (const s of st) console.log(`  ${s.connected ? styler.success("●") : styler.error("○")} ${s.name} (${s.type}, ${s.toolCount} tools) ${s.error || ""}`);
      } else if (sub === "add") {
        const [name, ...cmdParts] = rest.slice(1);
        if (!name || !cmdParts.length) throw new Error("Usage: victorcode mcp add <name> <command or https://url>");
        const spec = /^https?:\/\//i.test(cmdParts[0]) ? { type: "remote", url: cmdParts[0], enabled: true } : { type: "local", command: cmdParts, enabled: true };
        setConfigKey(`mcp.${name}`, spec);
        console.log(styler.success(`Added MCP server "${name}" -> ${globalPath}`));
      } else if (sub === "remove") {
        const name = rest[1];
        if (!name) throw new Error("Usage: victorcode mcp remove <name>");
        setConfigKey(`mcp.${name}`, { enabled: false });
        console.log(styler.success(`Disabled MCP server "${name}"`));
      } else if (sub === "test") {
        const mcp = new McpManager(config.mcp);
        const st = await mcp.connectAll();
        console.log(JSON.stringify({ status: st, tools: mcp.getToolDefs().map((t) => t.name) }, null, 2));
        await mcp.closeAll();
      }
      return;
    }

    case "session": {
      const sub = rest[0] || "list";
      if (sub === "list") {
        const list = store.list();
        if (flags.format === "json") console.log(JSON.stringify(list, null, 2));
        else if (!list.length) console.log(styler.muted("No sessions yet."));
        else for (const s of list) console.log(`  ${styler.primary(s.id)}  ${s.title.padEnd(32)} ${styler.muted(`${s.agent} · ${s.model} · ${s.messageCount} msgs`)}`);
      } else if (sub === "show") {
        const s = store.get(rest[1]);
        if (!s) throw new Error(`Session not found: ${rest[1]}`);
        console.log(JSON.stringify(s, null, 2));
      } else if (sub === "delete") {
        console.log(store.delete(rest[1]) ? styler.success(`Deleted ${rest[1]}`) : styler.muted("Not found"));
      } else if (sub === "fork") {
        const f = store.fork(rest[1]);
        console.log(styler.success(`Forked -> ${f.id}`));
      } else if (sub === "rename") {
        const r = store.rename(rest[1], rest.slice(2).join(" "));
        if (!r) throw new Error(`Session not found: ${rest[1]}`);
        console.log(styler.success(`Renamed ${r.id} -> ${r.title}`));
      } else if (sub === "pin") {
        const r = store.togglePin(rest[1]);
        if (!r) throw new Error(`Session not found: ${rest[1]}`);
        console.log(styler.success(`${r.pinned ? "Pinned" : "Unpinned"} ${r.id}`));
      } else if (sub === "archive") {
        const r = store.toggleArchive(rest[1]);
        if (!r) throw new Error(`Session not found: ${rest[1]}`);
        console.log(styler.success(`${r.archived ? "Archived" : "Unarchived"} ${r.id}`));
      } else if (sub === "import") {
        const file = rest[1];
        if (!file || !fs.existsSync(file)) throw new Error("Usage: victorcode session import <session.json>");
        const s = store.importSession(JSON.parse(fs.readFileSync(file, "utf8")));
        console.log(styler.success(`Imported session -> ${s.id}`));
      } else if (sub === "export") {
        const md = store.exportMarkdown(rest[1]);
        if (!md) throw new Error(`Session not found: ${rest[1]}`);
        console.log(md);
      } else if (sub === "search") {
        console.log(JSON.stringify(store.search(rest.slice(1).join(" ")), null, 2));
      }
      return;
    }

    case "agent": {
      const sub = rest[0] || "list";
      if (sub === "list") {
        const list = listVisibleAgents(config, process.cwd());
        if (flags.format === "json") console.log(JSON.stringify(list, null, 2));
        else for (const a of list) console.log(`  ${styler.primary(a.id.padEnd(10))} ${styler.secondary(a.mode.padEnd(9))} ${a.description}`);
      } else if (sub === "show") {
        const a = loadAgents(config, process.cwd())[rest[1]];
        if (!a) throw new Error(`Agent not found: ${rest[1]}`);
        console.log(JSON.stringify(a, null, 2));
      }
      return;
    }

    case "theme": {
      const sub = rest[0] || "list";
      if (sub === "list") {
        console.log(listThemes().join("\n"));
      } else if (sub === "set") {
        const name = rest[1];
        if (!name || !listThemes().includes(name)) throw new Error(`Unknown theme: ${name}. Run: victorcode theme list`);
        setConfigKey("theme", name);
        console.log(styler.success(`Set theme -> ${name}`));
      } else if (sub === "preview") {
        const st = makeStyler(rest[1] || config.theme, config.themeMode);
        console.log(st.bold(st.primary(`Theme: ${st.theme.name} (${st.theme.mode})`)));
        console.log(`${st.primary("primary")} ${st.secondary("secondary")} ${st.accent("accent")} ${st.success("success")} ${st.warning("warning")} ${st.error("error")} ${st.info("info")} ${st.muted("muted")}`);
      }
      return;
    }

    case "config": {
      const sub = rest[0] || "show";
      if (sub === "path") console.log(getGlobalConfigPath());
      else if (sub === "set") {
        const res = setConfigKey(rest[1], rest.slice(2).join(" "));
        console.log(styler.success(`Set ${res.key} in ${res.path}`));
      } else {
        console.log(JSON.stringify({ sources, globalPath, config }, null, 2));
      }
      return;
    }

    case "stats": {
      const s = store.getGlobalStats();
      if (flags.format === "json") console.log(JSON.stringify(s, null, 2));
      else {
        console.log(styler.bold(`${APP_NAME} Usage Statistics:`));
        console.log(`  Sessions:  ${s.sessions}`);
        console.log(`  Messages:  ${s.messages}`);
        console.log(`  Turns:     ${s.turns}`);
        console.log(`  ToolCalls: ${s.toolCalls}`);
        console.log(`  Tokens:    ${s.inputTokens} in / ${s.outputTokens} out`);
        console.log(`  Cost:      $${s.costUsd.toFixed(4)}`);
      }
      return;
    }

    case "acp": {
      const mcp = new McpManager(config.mcp);
      if (Object.keys(config.mcp || {}).length) await mcp.connectAll();
      await runAcp({ store, config, auth, mcp });
      return;
    }

    case "doctor": {
      const rt = getRuntimeSummary();
      const cat = getCatalog({ config, auth });
      const freeCount = cat.models.filter((m) => m.free).length;
      const gitVer = checkCmd("git");
      const rgVer = checkCmd("rg");
      const nodeMajor = Number(process.versions.node.split(".")[0]);
      const checks = [
        ["ok", "runtime", `Node.js ${rt.node} on ${rt.platform}/${rt.arch}${rt.is32Bit ? " (32-bit native!)" : ""}`],
        [nodeMajor >= 18 ? "ok" : "err", "node-version", nodeMajor >= 18 ? "Node >= 18 (global fetch + ESM supported)" : "Upgrade Node to >= 18"],
        ["ok", "zero-native-deps", "0 npm dependencies, 0 native .node addons (32-bit ARMv7 Termux safe)"],
        [isTermux() ? "ok" : "info", "termux", isTermux() ? `Termux detected (PREFIX=${process.env.PREFIX || "unknown"})` : "Not running in Termux right now (fully portable when copied to Termux)"],
        ["ok", "config-dir", rt.configDir],
        ["ok", "data-dir", rt.dataDir],
        ["ok", "models", `${cat.models.length} models loaded (${freeCount} free/local), default=${config.defaultModel}`],
        ["ok", "themes", `${listThemes().length} themes loaded (default=${config.theme})`],
        [gitVer ? "ok" : "info", "git", gitVer || "not found (optional; install via pkg install git)"],
        [rgVer ? "ok" : "info", "ripgrep", rgVer || "not found (optional; built-in pure-JS grep fallback active)"],
      ];
      if (flags.format === "json") {
        console.log(JSON.stringify({ runtime: rt, checks, defaultModel: resolveModel(config.defaultModel, { config, auth }) }, null, 2));
      } else {
        for (const [lvl, id, msg] of checks) {
          const tag = lvl === "ok" ? styler.success("[ok]") : lvl === "err" ? styler.error("[err]") : styler.info("[info]");
          console.log(`${tag} ${id}: ${msg}`);
        }
        console.log(styler.success("healthy"));
      }
      return;
    }

    case "memory": {
      const mem = loadMemoryStore(config);
      const sub = rest[0] || "list";
      if (sub === "path") {
        console.log(`memory: ${getMemoryFilePath("memory")}\nuser:   ${getMemoryFilePath("user")}`);
      } else if (sub === "add") {
        const target = rest[1] === "user" ? "user" : "memory";
        const content = rest[1] === "user" || rest[1] === "memory" ? rest.slice(2).join(" ") : rest.slice(1).join(" ");
        const r = mem.add(target, content);
        if (!r.success) throw new Error(r.error);
        console.log(styler.success(`Saved to ${target} (${r.chars}/${r.limit} chars, ${r.entries} entries)`));
      } else if (sub === "remove" || sub === "rm") {
        const target = rest[1] === "user" ? "user" : "memory";
        const needle = rest[1] === "user" || rest[1] === "memory" ? rest.slice(2).join(" ") : rest.slice(1).join(" ");
        const r = mem.remove(target, needle);
        if (!r.success) throw new Error(r.error);
        console.log(styler.success(`Removed from ${target} (${r.chars}/${r.limit} chars)`));
      } else {
        const data = mem.list();
        if (flags.format === "json") console.log(JSON.stringify(data, null, 2));
        else {
          for (const t of ["memory", "user"]) {
            console.log(styler.bold(`${t.toUpperCase()} (${data[t].chars}/${data[t].limit} chars) — ${data[t].path}`));
            console.log(data[t].entries.length ? data[t].entries.map((e, i) => `  ${i + 1}. ${e}`).join("\n") : "  (empty)");
          }
        }
      }
      return;
    }

    case "skills": {
      const sub = rest[0] || "list";
      if (sub === "scan") {
        const results = scanAllSkills(process.cwd());
        if (flags.format === "json") console.log(JSON.stringify(results, null, 2));
        else if (!results.length) console.log("No skills found to scan.");
        else results.forEach((r) => console.log(formatSkillScanReport(r)));
      } else if (sub === "graph") {
        console.log(JSON.stringify(buildLearningGraph(process.cwd(), config), null, 2));
      } else if (sub === "create") {
        const [name, description, ...bodyParts] = rest.slice(1);
        const r = createSkill({ name, description, content: bodyParts.join(" "), scope: flags.project ? "project" : "user", cwd: process.cwd() });
        if (!r.ok) throw new Error(r.error);
        console.log(styler.success(`Created skill "${r.name}" -> ${r.path} (scan=${r.scan.verdict})`));
      } else {
        const list = listSkillsDetailed(process.cwd());
        if (flags.format === "json") console.log(JSON.stringify(list, null, 2));
        else if (!list.length) console.log("No skills found. Create one with: victorcode skills create <name> <desc> <body>");
        else list.forEach((s) => console.log(`  ${s.name} [${s.source}, uses=${s.useCount}] — ${s.description}`));
      }
      return;
    }

    case "cron": {
      const sub = rest[0] || "list";
      if (sub === "add" || sub === "create") {
        const schedule = rest[1];
        const prompt = rest.slice(2).join(" ");
        const job = createJob({ name: flags.name || "", schedule, prompt, deliver: flags.deliver || "local", cwd: process.cwd() });
        console.log(styler.success(`Created cron job ${job.id} (${job.parsed.display}) — next run: ${job.nextRunAt}`));
      } else if (sub === "pause") {
        const j = pauseJob(rest[1]);
        if (!j) throw new Error(`Job not found: ${rest[1]}`);
        console.log(styler.success(`Paused ${j.id}`));
      } else if (sub === "resume") {
        const j = resumeJob(rest[1]);
        if (!j) throw new Error(`Job not found: ${rest[1]}`);
        console.log(styler.success(`Resumed ${j.id} — next run: ${j.nextRunAt}`));
      } else if (sub === "remove" || sub === "rm") {
        if (!removeJob(rest[1])) throw new Error(`Job not found: ${rest[1]}`);
        console.log(styler.success(`Removed ${rest[1]}`));
      } else if (sub === "logs") {
        console.log(JSON.stringify(listExecutions(40), null, 2));
      } else if (sub === "run") {
        const r = await runJobNow(rest[1], async (job) => {
          const s = store.create({ title: `[cron] ${job.name}`, agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: job.cwd || process.cwd() });
          const out = await runAgentTurn({ session: s, userPrompt: job.prompt, store, config, auth, autoApprove: Boolean(flags.yes || flags.auto) });
          if (job.deliver && job.deliver !== "local") await sendNotification(out.text, { target: job.deliver, title: `Cron: ${job.name}`, config });
          return out;
        });
        console.log(JSON.stringify(r, null, 2));
      } else {
        const jobs = listJobs();
        if (flags.format === "json") console.log(JSON.stringify(jobs, null, 2));
        else if (!jobs.length) console.log("No cron jobs scheduled. Add one with: victorcode cron add \"daily at 9am\" \"Summarize git status\"");
        else jobs.forEach((j) => console.log(`  ${j.id} [${j.paused ? "paused" : "active"}] ${j.parsed?.display || j.schedule} next=${j.nextRunAt || "-"} — ${j.prompt.slice(0, 60)}`));
      }
      return;
    }

    case "trajectory": {
      const sub = rest[0] || "export";
      if (sub === "export") {
        const sid = rest[1] || store.list()[0]?.id;
        const s = sid ? store.get(sid) : null;
        if (!s) throw new Error("No session found to export.");
        const fmt = flags.sharegpt ? "sharegpt" : "openai";
        if (flags.out) {
          const r = saveTrajectory(s, String(flags.out), { format: fmt });
          console.log(styler.success(`Exported redacted trajectory -> ${r.path} (${r.bytes} bytes)`));
        } else {
          process.stdout.write(exportTrajectoryJsonl(s, { format: fmt }));
        }
      }
      return;
    }

    case "gateway": {
      const sub = rest[0] || "status";
      if (sub === "notify") {
        const res = await sendNotification(rest.slice(1).join(" "), { target: flags.target || "all", title: flags.title || "VictorCode", config });
        console.log(JSON.stringify(res, null, 2));
      } else if (sub === "start") {
        const gwCfg = getGatewayConfig(process.env, config);
        if (!gwCfg.telegramToken) throw new Error("Set TELEGRAM_BOT_TOKEN (and optionally TELEGRAM_ALLOWED_CHATS) to start the Telegram gateway.");
        const chatSessions = new Map();
        const ac = new AbortController();
        process.on("SIGINT", () => ac.abort());
        await startTelegramGateway({
          token: gwCfg.telegramToken,
          allowedChats: gwCfg.telegramAllowedChats,
          config,
          signal: ac.signal,
          onMessage: async ({ chatId, text }) => {
            if (text === "/new") {
              chatSessions.delete(chatId);
              return "Started fresh session.";
            }
            if (text === "/status") {
              return `VictorCode v${APP_VERSION} · model=${config.defaultModel} · ${process.platform}/${process.arch}`;
            }
            let s = chatSessions.get(chatId) ? store.get(chatSessions.get(chatId)) : null;
            if (!s) {
              s = store.create({ title: `[tg] ${chatId}`, agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: process.cwd() });
              chatSessions.set(chatId, s.id);
            }
            const out = await runAgentTurn({ session: s, userPrompt: text, store, config, auth, autoApprove: Boolean(flags.yes || flags.auto) });
            return out.text || "(no response)";
          },
        });
      } else {
        console.log(JSON.stringify(getGatewayStatus(process.env, config), null, 2));
      }
      return;
    }

    case "browser": {
      const sub = rest[0] || "status";
      if (sub === "connect") {
        console.log(JSON.stringify(await cdpSession.connect(rest[1]), null, 2));
      } else if (sub === "launch") {
        console.log(JSON.stringify(await cdpSession.launch({ port: Number(flags.port || 9222), headless: flags.headful ? false : true }), null, 2));
      } else if (sub === "tabs") {
        await cdpSession.ensureConnected(config);
        const list = cdpSession.httpBase
          ? await cdpSession._fetchJson(`${cdpSession.httpBase}/json/list`)
          : (await cdpSession.send("Target.getTargets")).targetInfos || [];
        console.log(JSON.stringify(list, null, 2));
      } else if (sub === "close") {
        console.log(JSON.stringify(await cdpSession.close(), null, 2));
      } else {
        console.log(JSON.stringify(cdpSession.status(), null, 2));
      }
      return;
    }

    case "upgrade": {
      console.log(`${APP_NAME} v${APP_VERSION}`);
      console.log("To update on Termux/Linux: re-run ./install-termux.sh from your updated victorcode folder.");
      return;
    }

    default:
      throw new Error(`Unknown command "${cmd}". Run: victorcode --help`);
  }
}
