import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync, spawnSync } from "node:child_process";
import os from "node:os";
import { APP_NAME, APP_VERSION, is32Bit, isTermux } from "../brand.js";
import { getCatalog, PROVIDER_META, refreshCatalogFromRemote, resolveModel } from "../models-catalog.js";
import { listVisibleAgents } from "../agents.js";
import { getTheme, listThemes } from "../themes.js";
import { loadAuth, saveAuthEntry, saveGlobalConfig } from "../config.js";
import { discoverSkills, executeTool } from "../tools.js";
import { runAgentTurn } from "../agent-loop.js";
import { loadMemoryStore } from "../memory.js";
import { listJobs } from "../cron.js";
import { saveTrajectory } from "../trajectory.js";
import { scanAllSkills } from "../skills-manager.js";
import { getGatewayStatus } from "../gateway.js";
import { cdpSession } from "../browser-cdp.js";
import {
  decrease,
  detectColorMode,
  enterAltScreen,
  exitAltScreen,
  fillBg,
  formatDuration,
  fuzzyScore,
  makePainter,
  overlayCenter,
  padWidth,
  parseInputChunk,
  stripAnsi,
  stringWidth,
  truncateWidth,
  wrapPlain,
} from "./ansi.js";
import { renderLogoLines, SPINNER_FRAMES, todoMarker } from "./logo.js";
import { renderMarkdown } from "./markdown.js";
import { computeDiff, diffStats, renderToolPart } from "./tools.js";
import {
  renderInfoDialog,
  renderInputDialog,
  renderPermissionDialog,
  renderSelectDialog,
  renderWhichKey,
} from "./dialogs.js";

const SIDEBAR_WIDTH = 42;
const SIDEBAR_MIN_COLS = 106; // matches OpenCode sessionTabsFitVertically(42 + 64)
const PLACEHOLDERS_NORMAL = [
  "Fix a TODO in the codebase",
  "What is the tech stack of this project?",
  "Fix broken tests",
];
const PLACEHOLDERS_SHELL = ["ls -la", "git status", "pwd"];
const VARIANTS = ["default", "low", "medium", "high"];

const SLASH_COMMANDS = [
  // Session (OpenCode v2.5.1 full registry + aliases)
  { name: "new", desc: "Start a new session", shortcut: "ctrl+x n", group: "Session" },
  { name: "sessions", aliases: ["resume", "continue"], desc: "List or switch sessions", shortcut: "ctrl+x l", group: "Session" },
  { name: "open", aliases: ["projects", "project"], desc: "Open recent project directory", group: "Session" },
  { name: "rename", arguments: true, desc: "Rename current session", shortcut: "ctrl+r", group: "Session" },
  { name: "fork", desc: "Fork current session", group: "Session" },
  { name: "compact", desc: "Compact conversation context", shortcut: "ctrl+x c", group: "Session" },
  { name: "undo", desc: "Undo last file edit snapshot", shortcut: "ctrl+x u", group: "Session" },
  { name: "redo", desc: "Redo undone file edit", shortcut: "ctrl+x r", group: "Session" },
  { name: "timeline", desc: "Jump to a message turn", shortcut: "ctrl+x g", group: "Session" },
  { name: "find", desc: "Find text in transcript", shortcut: "ctrl+x f", group: "Session" },
  { name: "copy", desc: "Copy last assistant reply", group: "Session" },
  { name: "export", desc: "Export session to Markdown file", shortcut: "ctrl+x x", group: "Session" },
  { name: "diff", desc: "Show git / session diff", group: "Session" },
  { name: "btw", arguments: true, desc: "Ask a quick side note", group: "Session" },
  { name: "cd", arguments: true, desc: "Change working directory", group: "Session" },
  { name: "worktrees", aliases: ["wt"], desc: "List git worktrees", group: "Session" },
  { name: "editor", desc: "Open prompt in $EDITOR", shortcut: "ctrl+x e", group: "Session" },
  { name: "terminal", aliases: ["sh"], desc: "Toggle shell mode (!)", group: "Session" },
  { name: "init", desc: "Inspect AGENTS.md instructions", group: "Session" },
  // Model
  { name: "models", desc: "Switch model (Free, BYOK, Local)", shortcut: "ctrl+x m", group: "Model" },
  { name: "free", desc: "Browse free models catalog (80+)", group: "Model" },
  { name: "refresh", desc: "Refresh live models.opencode.ai catalog", group: "Model" },
  { name: "variants", aliases: ["effort"], desc: "Cycle reasoning effort variant", shortcut: "ctrl+t", group: "Model" },
  // Agent & Skills
  { name: "agents", desc: "Switch agent (build / plan / explore)", shortcut: "ctrl+x a", group: "Agent" },
  { name: "build", desc: "Switch to Build agent", group: "Agent" },
  { name: "plan", desc: "Switch to Plan agent (read-only)", group: "Agent" },
  { name: "explore", desc: "Switch to Explore agent", group: "Agent" },
  { name: "skills", desc: "List or load SKILL.md skills", group: "Agent" },
  // View
  { name: "themes", desc: "Switch theme (36 palettes)", shortcut: "ctrl+x t", group: "View" },
  { name: "mode", desc: "Toggle dark / light theme mode", group: "View" },
  { name: "thinking", desc: "Toggle thinking blocks (show/hide)", group: "View" },
  { name: "sidebar", desc: "Toggle sidebar / mobile info sheet", shortcut: "ctrl+x b", group: "View" },
  { name: "clear", desc: "Clear screen / return home", shortcut: "ctrl+l", group: "View" },
  // System (complete OpenCode v2.5.1 parity)
  { name: "connect", aliases: ["login", "auth"], desc: "Connect provider API key", group: "System" },
  { name: "usage", desc: "Show session & provider usage", group: "System" },
  { name: "stats", desc: "Show token & cost statistics", group: "System" },
  { name: "mcps", desc: "Show MCP servers & tools", group: "System" },
  { name: "plugins", desc: "Show MCP plugins & extensions", group: "System" },
  { name: "status", desc: "Show runtime, Termux & MCP status", shortcut: "ctrl+x s", group: "System" },
  { name: "settings", aliases: ["config"], desc: "View active config & toggles", group: "System" },
  { name: "auto", desc: "Toggle auto-approve permissions", group: "System" },
  { name: "pair", aliases: ["web"], desc: "Show Web UI / phone LAN info", group: "System" },
  { name: "reload", desc: "Reload config, themes & catalog", group: "System" },
  { name: "debug", desc: "Show diagnostics & paths", group: "System" },
  { name: "highlights", desc: "Show VictorCode highlights", group: "System" },
  { name: "update", aliases: ["upgrade"], desc: "Show update / git pull command", group: "System" },
  { name: "restart", desc: "Show restart instructions", group: "System" },
  { name: "memory", aliases: ["mem"], desc: "View persistent MEMORY.md & USER.md", group: "Hermes" },
  { name: "cron", aliases: ["schedule", "jobs"], desc: "List scheduled automation jobs", group: "Hermes" },
  { name: "trajectory", aliases: ["traj"], desc: "Export redacted JSONL trajectory", group: "Hermes" },
  { name: "security", aliases: ["scan"], desc: "Run skills-guard security scan", group: "Hermes" },
  { name: "gateway", aliases: ["bots"], desc: "Show Telegram / ntfy / webhook status", group: "Hermes" },
  { name: "browser", aliases: ["cdp"], desc: "Show Chromium CDP status & Termux ADB hint", group: "Hermes" },
  { name: "help", desc: "Show keybinds & commands", group: "System" },
  { name: "exit", aliases: ["quit", "q"], desc: "Quit VictorCode", shortcut: "ctrl+x q", group: "System" },
];

function gitBranch(cwd) {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function shortDir(cwd) {
  const home = os.homedir();
  const display = cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd;
  const br = gitBranch(cwd);
  return br ? `${display}:${br}` : display;
}

function listWorkspaceFiles(cwd) {
  const ignored = new Set([".git", "node_modules", ".next", "dist", "build", "target", "__pycache__"]);
  const out = [];
  const stack = [cwd];
  while (stack.length && out.length < 180) {
    const dir = stack.pop();
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (ignored.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else out.push(path.relative(cwd, full).replaceAll("\\", "/"));
      if (out.length >= 180) break;
    }
  }
  return out.sort();
}

export async function runFullScreenTui({ store, config, auth: initialAuth, mcp, initialSession = null, autoApprove = false }) {
  const colorMode = detectColorMode();
  const painter = makePainter(colorMode);
  let auth = initialAuth || loadAuth();
  let themeName = config.theme || "victorcode";
  let themeMode = config.themeMode || "dark";
  let theme = getTheme(themeName, themeMode);
  let session = initialSession || null;
  let route = session && session.messages?.length ? "session" : "home";
  let activeAgent = session?.agent || config.defaultAgent || "build";
  let activeModel = session?.model || config.defaultModel || "opencode/big-pickle";
  let activeVariant = config.defaultVariant || "default";
  let thinkingMode = config.thinkingMode || "show";
  let currentAuto = Boolean(autoApprove || config.autoApprove);
  let sidebarVisible = true;
  let onboardingDismissed = Boolean(config.onboardingDismissed);
  let recentModels = [activeModel];
  let favoriteModels = new Set(Array.isArray(config.favoriteModels) ? config.favoriteModels : []);

  // Input buffer & history
  let input = "";
  let cursor = 0;
  let shellMode = false;
  let history = [];
  let historyIdx = -1;
  let acSelected = 0;

  // Streaming / runtime state
  let busy = false;
  let activeAbort = null;
  let streamText = "";
  let streamReasoning = "";
  let liveTools = []; // [{ id, name, args, ok, output, done }]
  let spinnerIdx = 0;
  let spinnerTimer = null;

  // Transcript scroll (0 = pinned to bottom)
  let scrollFromBottom = 0;
  let findQuery = "";
  let lastBranch = gitBranch(session?.cwd || process.cwd());

  // Overlay modal state
  let leaderActive = false;
  let modal = null;
  let toast = null; // { text, color, expiresAt }
  let pendingThemePreview = null;
  let disposed = false;

  const placeholderIdx = Math.floor(Math.random() * PLACEHOLDERS_NORMAL.length);

  function c() {
    return theme.colors;
  }

  function agentColor(agentId) {
    const col = c();
    if (shellMode) return col.warning;
    if (agentId === "plan") return col.secondary;
    if (agentId === "explore") return col.info;
    if (agentId === "general") return col.accent;
    return col.primary;
  }

  function setToast(text, kind = "info") {
    const col = c();
    const color = kind === "error" ? col.error : kind === "success" ? col.success : kind === "warning" ? col.warning : col.info;
    toast = { text, color, expiresAt: Date.now() + 3200 };
    render();
    setTimeout(() => {
      if (toast && Date.now() >= toast.expiresAt) {
        toast = null;
        render();
      }
    }, 3300).unref?.();
  }

  function ensureSession() {
    if (!session) {
      session = store.create({
        agent: activeAgent,
        model: activeModel,
        cwd: process.cwd(),
      });
    }
    return session;
  }

  function trackRecentModel(ref) {
    recentModels = [ref, ...recentModels.filter((r) => r !== ref)].slice(0, 12);
  }

  function hasPaidAuth() {
    return Object.entries(auth || {}).some(([k, v]) => k !== "opencode" && v?.apiKey);
  }

  function getAutocompleteItems() {
    if (modal || shellMode) return [];
    if (input.startsWith("/") && !input.includes(" ")) {
      const q = input.slice(1).toLowerCase();
      return SLASH_COMMANDS.map((cmd) => ({
        kind: "slash",
        name: cmd.name,
        insert: cmd.arguments ? `/${cmd.name} ` : `/${cmd.name}`,
        arguments: Boolean(cmd.arguments),
        label: `/${cmd.name}`,
        desc: cmd.desc,
        shortcut: cmd.shortcut || (cmd.aliases?.length ? cmd.aliases[0] : ""),
        group: cmd.group,
        score: Math.max(fuzzyScore(q, cmd.name), ...(cmd.aliases || []).map((a) => fuzzyScore(q, a)), q ? fuzzyScore(q, cmd.desc) - 20 : 0),
      }))
        .filter((x) => !q || x.score >= 0)
        .sort((a, b) => (q ? b.score - a.score : 0));
    }
    const atMatch = input.slice(0, cursor).match(/@([^\s@]*)$/);
    if (atMatch) {
      const q = atMatch[1];
      const cwd = session?.cwd || process.cwd();
      const agentOpts = listVisibleAgents(config).map((a) => ({
        kind: "agent",
        name: a.id,
        insert: a.id,
        label: `@${a.id}`,
        desc: "agent",
        shortcut: a.mode || "",
        score: fuzzyScore(q, a.id),
      }));
      const skillOpts = discoverSkills(cwd).map((sk) => ({
        kind: "skill",
        name: sk.name,
        insert: sk.name,
        label: `@${sk.name}`,
        desc: sk.description || "skill",
        shortcut: "skill",
        score: fuzzyScore(q, sk.name),
      }));
      const fileOpts = listWorkspaceFiles(cwd).map((f) => ({
        kind: "file",
        name: f,
        insert: f,
        label: `@${f}`,
        desc: "file",
        shortcut: "",
        score: fuzzyScore(q, f),
      }));
      return [...agentOpts, ...skillOpts, ...fileOpts]
        .filter((x) => !q || x.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 40);
    }
    return [];
  }

  // Shared OpenCode-style scrollable autocomplete popup (shows 10 rows at a time, never drops items!)
  function renderAutocompleteLines(acItems, width, maxRows, col, bg) {
    const total = acItems.length;
    if (!total || maxRows < 2) return [];
    const visibleCount = Math.min(10, total, Math.max(1, maxRows - 1));
    const sel = Math.max(0, Math.min(acSelected, total - 1));
    let start = Math.max(0, sel - Math.floor(visibleCount / 2));
    if (start + visibleCount > total) start = Math.max(0, total - visibleCount);
    const slice = acItems.slice(start, start + visibleCount);

    const hdrBg = col.backgroundElement;
    const kindLbl = acItems[0]?.kind === "slash" ? "Commands" : "Mentions";
    const hdrL = painter.paint(` ${kindLbl} ${sel + 1}/${total}`, { fg: col.text, bg: hdrBg, bold: true });
    const hdrRText = width >= 48 ? "↑/↓ · tab · enter " : "↑/↓ · enter ";
    const hdrR = painter.paint(hdrRText, { fg: col.textMuted, bg: hdrBg });
    const hGap = Math.max(1, width - stringWidth(hdrL) - stringWidth(hdrR));
    const out = [padWidth(hdrL + painter.paint(" ".repeat(hGap), { bg: hdrBg }) + hdrR, width, "left", hdrBg, painter)];

    const cmdColW = Math.min(width < 46 ? 13 : 16, Math.max(9, ...slice.map((it) => stringWidth(it.label) + 1)));
    const showShortcut = width >= 50;
    slice.forEach((it, idx) => {
      const absIdx = start + idx;
      const isSel = absIdx === sel;
      const rBg = isSel ? col.primary : col.backgroundPanel;
      const rFg = isSel ? bg : col.text;
      const dFg = isSel ? bg : col.textMuted;
      const scText = showShortcut && it.shortcut ? ` ${it.shortcut}` : "";
      const scW = stringWidth(scText);
      const descW = Math.max(6, width - cmdColW - 3 - scW);
      const left =
        painter.paint(` ${truncateWidth(it.label, cmdColW).padEnd(cmdColW)} `, { fg: rFg, bg: rBg, bold: isSel }) +
        painter.paint(truncateWidth(it.desc, descW), { fg: dFg, bg: rBg });
      const gap = Math.max(0, width - stringWidth(left) - scW - (scW ? 1 : 0));
      const full =
        left +
        painter.paint(" ".repeat(gap), { bg: rBg }) +
        (scW ? painter.paint(`${scText} `, { fg: dFg, bg: rBg }) : "");
      out.push(padWidth(full, width, "left", rBg, painter));
    });
    return out;
  }

  // Build styled prompt box lines matching OpenCode component/prompt/index.tsx
  // Mobile-tuned for Termux portrait phones (compact side pad, soft-keyboard height guard, always-visible menu hint)
  function buildPromptLines(width, isHome, rows = 30) {
    const col = c();
    const borderCol = agentColor(activeAgent);
    const boxBg = col.backgroundPanel;
    const isMobile = width < 56;
    const isShort = rows < 23;
    const sidePad = isMobile ? 1 : 2;
    const innerW = Math.max(12, width - 1 - sidePad * 2);
    const lines = [];
    const bar = painter.paint("┃", { fg: borderCol, bg: boxBg });
    const sp = painter.paint(" ".repeat(sidePad), { bg: boxBg });
    const pRow = (content) => bar + sp + fillBg(content, innerW, boxBg, painter) + sp;

    // Top padding row inside prompt box (collapsed when Termux soft keyboard shrinks rows!)
    if (!isShort) lines.push(pRow(""));

    // Input text (or placeholder)
    const phList = shellMode ? PLACEHOLDERS_SHELL : PLACEHOLDERS_NORMAL;
    const ph = phList[placeholderIdx % phList.length];
    let displayLine;
    if (!input) {
      displayLine =
        painter.paint("▌", { fg: borderCol, bg: boxBg }) +
        painter.paint(truncateWidth(ph, innerW - 2), { fg: col.textMuted, bg: boxBg });
    } else {
      const prefix = shellMode ? painter.paint("$ ", { fg: col.warning, bg: boxBg, bold: true }) : "";
      const maxChars = Math.max(8, innerW - (shellMode ? 4 : 2));
      const before = input.slice(0, cursor);
      const after = input.slice(cursor);
      const visText =
        before.length + after.length <= maxChars
          ? painter.paint(before, { fg: col.text, bg: boxBg }) +
            painter.paint(after[0] || " ", { fg: boxBg, bg: col.text }) +
            painter.paint(after.slice(1), { fg: col.text, bg: boxBg })
          : painter.paint(input.slice(Math.max(0, cursor - maxChars + 1), cursor), { fg: col.text, bg: boxBg }) +
            painter.paint(" ", { fg: boxBg, bg: col.text });
      displayLine = prefix + visText;
    }
    lines.push(pRow(displayLine));

    // Spacer line between textarea & metadata row (collapsed on short keyboard-open panes)
    if (!isShort) lines.push(pRow(""));

    // Exact OpenCode PromptMetadataRow inside prompt box
    let metaStr;
    if (shellMode) {
      metaStr =
        painter.paint("Shell", { fg: col.warning, bg: boxBg, bold: true }) +
        painter.paint(" · runs locally", { fg: col.textMuted, bg: boxBg });
    } else {
      const mod = resolveModel(activeModel, { config, auth });
      const agentLabel = activeAgent.charAt(0).toUpperCase() + activeAgent.slice(1);
      const autoTag = currentAuto ? painter.paint(" auto", { fg: col.textMuted, bg: boxBg }) : "";
      const varTag =
        activeVariant !== "default"
          ? painter.paint(" · ", { fg: col.textMuted, bg: boxBg }) +
            painter.paint(activeVariant, { fg: col.warning, bg: boxBg, bold: true })
          : "";
      const freeTag = mod.free ? painter.paint(" free", { fg: col.success, bg: boxBg }) : "";
      const showProv = width >= 46;
      const modelDisp = width < 40 ? truncateWidth(mod.id, Math.max(10, innerW - agentLabel.length - 10)) : mod.id;
      metaStr =
        painter.paint(agentLabel, { fg: borderCol, bg: boxBg, bold: true }) +
        autoTag +
        painter.paint(" · ", { fg: col.textMuted, bg: boxBg }) +
        painter.paint(modelDisp, { fg: col.text, bg: boxBg }) +
        (showProv ? painter.paint(` ${mod.providerID}`, { fg: col.textMuted, bg: boxBg }) : "") +
        freeTag +
        varTag;
    }
    lines.push(pRow(truncateWidth(metaStr, innerW)));

    // Exact OpenCode bottom cap: ╹ left border + ▀ horizontal bar matching promptBg
    lines.push(
      painter.paint("╹", { fg: borderCol, bg: col.background }) +
        painter.paint("▀".repeat(Math.max(1, width - 1)), { fg: boxBg, bg: col.background }),
    );

    // Exact OpenCode PromptFooter underneath prompt box (compact & always shows menu shortcut on phones!)
    const spin = busy ? painter.paint(`${SPINNER_FRAMES[spinnerIdx]} `, { fg: borderCol, bg: col.background }) : "";
    let leftFoot;
    if (shellMode) {
      leftFoot =
        painter.paint("esc ", { fg: col.text, bg: col.background }) +
        painter.paint(width < 44 ? "shell" : "exit shell mode", { fg: col.textMuted, bg: col.background });
    } else if (busy) {
      leftFoot =
        spin +
        painter.paint("esc ", { fg: col.text, bg: col.background }) +
        painter.paint(width < 44 ? "stop" : "interrupt", { fg: col.textMuted, bg: col.background });
    } else if (!isHome && session?.stats && (session.stats.inputTokens + session.stats.outputTokens > 0 || session.stats.costUsd > 0)) {
      const tok = session.stats.inputTokens + session.stats.outputTokens;
      const pct = Math.min(100, Math.round((tok / (resolveModel(activeModel, { config, auth }).context || 200000)) * 100));
      leftFoot = painter.paint(
        width < 44 ? `${(tok / 1000).toFixed(1)}k (${pct}%)` : `${tok.toLocaleString()} (${pct}%) · $${(session.stats.costUsd || 0).toFixed(4)}`,
        { fg: col.textMuted, bg: col.background },
      );
    } else if (!isHome) {
      leftFoot = painter.paint(truncateWidth(shortDir(session?.cwd || process.cwd()), Math.max(10, width - 16)), { fg: col.textMuted, bg: col.background });
    } else {
      leftFoot =
        painter.paint(width < 44 ? "tab " : "shift+tab ", { fg: col.text, bg: col.background }) +
        painter.paint(width < 44 ? "agent" : "agents", { fg: col.textMuted, bg: col.background });
    }
    const rightFoot = !shellMode
      ? width < 44
        ? painter.paint("^P ", { fg: col.text, bg: col.background }) + painter.paint("menu", { fg: col.textMuted, bg: col.background })
        : painter.paint("ctrl+p ", { fg: col.text, bg: col.background }) + painter.paint("commands", { fg: col.textMuted, bg: col.background })
      : "";
    const footGap = Math.max(1, width - stringWidth(leftFoot) - stringWidth(rightFoot));
    lines.push(leftFoot + painter.paint(" ".repeat(footGap), { bg: col.background }) + rightFoot);

    return lines;
  }

  // Exact OpenCode Home route (routes/home.tsx) — mobile portrait & soft-keyboard friendly
  function renderHome(cols, rows) {
    const col = c();
    const bg = col.background;
    const logoLines = renderLogoLines(cols, rows, col, painter);
    const promptW = Math.max(24, Math.min(75, cols - (cols < 56 ? 2 : 4)));
    const promptLines = buildPromptLines(promptW, true, rows);
    const acItems = getAutocompleteItems();
    const showFooter = rows >= 12;
    const usableRows = showFooter ? rows - (rows < 18 ? 1 : 2) : rows;

    const centerBlock = [
      ...logoLines,
      ...(logoLines.length ? [""] : []),
      ...promptLines,
    ];
    const topPad = Math.max(0, Math.floor((usableRows - centerBlock.length) / 2));
    const lines = [];

    for (let r = 0; r < usableRows; r++) {
      const idx = r - topPad;
      if (idx >= 0 && idx < centerBlock.length) {
        const raw = centerBlock[idx];
        const leftSpace = idx < logoLines.length
          ? Math.max(0, Math.floor((cols - stringWidth(raw)) / 2))
          : Math.max(0, Math.floor((cols - promptW) / 2));
        lines.push(padWidth(painter.paint(" ".repeat(leftSpace), { bg }) + raw, cols, "left", bg, painter));
      } else {
        lines.push(painter.paint(" ".repeat(cols), { bg }));
      }
    }

    // Draw scrollable autocomplete popup (above or below prompt — whichever has more room!)
    if (acItems.length) {
      const acLeft = Math.max(0, Math.floor((cols - promptW) / 2));
      const promptTop = topPad + logoLines.length + (logoLines.length ? 1 : 0);
      const promptBot = promptTop + promptLines.length - 1;
      const spaceAbove = promptTop;
      const spaceBelow = usableRows - promptBot;
      const placeAbove = spaceAbove >= Math.min(11, acItems.length + 1) || spaceAbove > spaceBelow;
      const maxRows = Math.max(2, placeAbove ? spaceAbove : spaceBelow);
      const acLines = renderAutocompleteLines(acItems, promptW, maxRows, col, bg);
      const acStartRow = placeAbove ? Math.max(0, promptTop - acLines.length) : Math.min(usableRows - acLines.length, promptBot);
      acLines.forEach((full, i) => {
        const r = acStartRow + i;
        if (r < 0 || r >= usableRows) return;
        lines[r] = padWidth(painter.paint(" ".repeat(acLeft), { bg }) + full, cols, "left", bg, painter);
      });
    }

    // Exact OpenCode Home Footer (feature-plugins/home/footer.tsx) — compact on Termux phones too!
    if (showFooter) {
      if (rows >= 18) lines.push(painter.paint(" ".repeat(cols), { bg }));
      const mcpSt = mcp ? mcp.status() : [];
      const padF = cols < 52 ? 1 : 2;
      let leftPart = "";
      if (mcpSt.length) {
        const failed = mcpSt.filter((s) => s.error).length;
        const okCount = mcpSt.filter((s) => s.connected).length;
        if (failed) {
          leftPart =
            painter.paint("⊙ ", { fg: col.error, bg }) +
            painter.paint(`${failed} MCP err`, { fg: col.text, bg }) +
            (cols >= 64 ? painter.paint(" /mcps", { fg: col.textMuted, bg }) : "");
        } else {
          leftPart =
            painter.paint("⊙ ", { fg: okCount > 0 ? col.success : col.textMuted, bg }) +
            painter.paint(`${okCount} MCP`, { fg: col.text, bg }) +
            (cols >= 64 ? painter.paint(" /mcps", { fg: col.textMuted, bg }) : "");
        }
      } else {
        leftPart = painter.paint(truncateWidth(shortDir(session?.cwd || process.cwd()), Math.max(10, cols - 16)), { fg: col.textMuted, bg });
      }
      const rightPart =
        cols >= 64
          ? painter.paint(`v${APP_VERSION}${is32Bit() ? " · 32-bit" : ""}${isTermux() ? " Termux" : ""}`, { fg: col.textMuted, bg })
          : painter.paint(`v${APP_VERSION}${is32Bit() ? " 32b" : ""}`, { fg: col.textMuted, bg });
      const gap = Math.max(1, cols - padF * 2 - stringWidth(leftPart) - stringWidth(rightPart));
      lines.push(
        padWidth(
          painter.paint(" ".repeat(padF), { bg }) + leftPart + painter.paint(" ".repeat(gap), { bg }) + rightPart + painter.paint(" ".repeat(padF), { bg }),
          cols,
          "left",
          bg,
          painter,
        ),
      );
    }

    return lines;
  }

  // Collect modified files (+N -M) from session tool calls for Sidebar
  function collectModifiedFiles() {
    const cwd = session?.cwd || process.cwd();
    const map = new Map();
    for (const m of session?.messages || []) {
      if (m.role !== "assistant" || !m.toolCalls?.length) continue;
      for (const tc of m.toolCalls) {
        const n = String(tc.name || "").toLowerCase();
        if (n !== "write" && n !== "edit" && n !== "patch") continue;
        const args = tc.arguments || {};
        const fp = args.filePath || args.path || args.file;
        if (!fp) continue;
        const rel = path.relative(cwd, path.resolve(cwd, String(fp))) || String(fp);
        let add = 0, del = 0;
        if (n === "write") {
          add = String(args.content ?? "").split("\n").length;
        } else if (n === "edit") {
          const st = diffStats(computeDiff(args.oldString ?? args.old_string ?? "", args.newString ?? args.new_string ?? ""));
          add = st.added;
          del = st.removed;
        }
        const prev = map.get(rel) || { added: 0, removed: 0 };
        map.set(rel, { added: prev.added + add, removed: prev.removed + del });
      }
    }
    return Array.from(map.entries()).map(([file, st]) => ({ file, ...st }));
  }

  // Exact OpenCode Transcript Builder (routes/session/index.tsx + message-parts.tsx)
  // Mobile-tuned: reclaims 4-6 extra columns on narrow Termux phones (< 56 cols)!
  function buildTranscriptLines(width) {
    const col = c();
    const bg = col.background;
    const panel = col.backgroundPanel;
    const cwd = session?.cwd || process.cwd();
    const isMob = width < 56;
    const padL = isMob ? 1 : 2;
    const padR = isMob ? 1 : 2;
    const subIndent = isMob ? " " : "   ";
    const innerArea = Math.max(18, width - padL - padR);
    const lines = [];
    const marginL = painter.paint(" ".repeat(padL), { bg });
    const marginR = painter.paint(" ".repeat(padR), { bg });
    const emit = (content = "") => lines.push(marginL + fillBg(content, innerArea, bg, painter) + marginR);
    const pushBlank = () => emit("");

    // Map tool result messages by toolCallId (and fallback FIFO queue by name)
    const msgs = session?.messages || [];
    const toolResultById = new Map();
    const toolResultsConsumed = new Set();
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "tool" && m.toolCallId) toolResultById.set(m.toolCallId, { msg: m, idx: i });
    }

    const subtleBar = decrease(bg, 0.22, theme.mode === "dark");

    for (let mi = 0; mi < msgs.length; mi++) {
      const m = msgs[mi];
      if (m.role === "user") {
        // Exact OpenCode UserMessage: ┃ agent bar + background.raised.base
        const barCol = agentColor(session?.agent || activeAgent);
        const uPad = isMob ? 1 : 2;
        const uInnerW = Math.max(10, innerArea - 1 - uPad * 2);
        const uSp = painter.paint(" ".repeat(uPad), { bg: panel });
        const uRow = (txt) =>
          emit(
            painter.paint("┃", { fg: barCol, bg: panel }) +
              uSp +
              fillBg(txt, uInnerW, panel, painter) +
              uSp,
          );
        if (!isMob) uRow("");
        for (const wl of wrapPlain(m.content || "", uInnerW)) {
          uRow(painter.paint(wl, { fg: col.text, bg: panel }));
        }
        if (!isMob) uRow("");
        pushBlank();
      } else if (m.role === "shell") {
        const rendered = renderToolPart(
          { name: "shell", args: { command: m.command }, output: m.content || "(no output)", ok: true },
          { width: innerArea, cwd, colors: col, painter, spinnerIdx },
        );
        for (const rl of rendered) emit(rl);
        pushBlank();
      } else if (m.role === "assistant") {
        // Exact OpenCode ReasoningPart (message-parts.tsx)
        if (m.reasoning) {
          const reasonW = Math.max(12, innerArea - subIndent.length - 3);
          if (thinkingMode === "hide") {
            const firstLine = String(m.reasoning).replace(/\s+/g, " ").trim().slice(0, Math.max(8, reasonW - 10));
            emit(
              painter.paint(`${subIndent}+ `, { fg: col.textMuted, bg }) +
                painter.paint("Thought", { fg: col.warning, bg }) +
                painter.paint(`: ${firstLine}`, { fg: col.textMuted, bg, italic: true }),
            );
          } else {
            const bar = painter.paint(`${subIndent}┃ `, { fg: subtleBar, bg });
            emit(bar + painter.paint("Thought", { fg: col.warning, bg, dim: true }));
            if (!isMob) emit(bar);
            const rLines = renderMarkdown(String(m.reasoning).trim(), reasonW, col, painter.paint, {
              muted: true,
              italic: true,
              baseFg: col.textMuted,
              bg,
            });
            for (const rl of rLines.slice(0, 14)) emit(bar + rl);
          }
          pushBlank();
        }

        // Exact OpenCode Tool Calls (matched with their tool result so NEVER double-printed as raw JSON!)
        if (m.toolCalls?.length) {
          for (const tc of m.toolCalls) {
            let res = tc.id ? toolResultById.get(tc.id) : null;
            if (!res) {
              for (let j = mi + 1; j < msgs.length; j++) {
                if (msgs[j].role === "tool" && !toolResultsConsumed.has(j) && msgs[j].name === tc.name) {
                  res = { msg: msgs[j], idx: j };
                  break;
                }
              }
            }
            if (res) toolResultsConsumed.add(res.idx);
            const part = {
              name: tc.name,
              args: tc.arguments || {},
              ok: res ? res.msg.ok !== false : true,
              output: res ? String(res.msg.content || "") : "",
              status: res ? "completed" : "running",
            };
            const rendered = renderToolPart(part, { width: innerArea, cwd, colors: col, painter, spinnerIdx });
            for (const rl of rendered) emit(rl);
            pushBlank();
          }
        }

        // Exact OpenCode TextPart: full Markdown + Grid Tables/Cards + Soft-Wrapped Syntax Code Blocks
        if (m.content && String(m.content).trim()) {
          const mdLines = renderMarkdown(String(m.content).trim(), Math.max(14, innerArea - subIndent.length), col, painter.paint, {
            baseFg: col.markdownText || col.text,
            bg,
          });
          for (const ml of mdLines) {
            emit(subIndent + ml);
          }
          pushBlank();
        }

        // Exact OpenCode AssistantFooter (routes/session/index.tsx:2434)
        if (m.content || !m.toolCalls?.length) {
          const agName = m.agent || session?.agent || activeAgent;
          const agLabel = agName.charAt(0).toUpperCase() + agName.slice(1);
          const modName = String(m.model || session?.model || activeModel).split("/").pop();
          const dur = m.durationMs ? ` · ${formatDuration(m.durationMs)}` : "";
          const tps = m.tps ? ` · ${m.tps} tok/s` : "";
          emit(
            subIndent +
              painter.paint(agLabel, { fg: agentColor(agName), bg }) +
              painter.paint(` · ${truncateWidth(modName, isMob ? 18 : 36)}${dur}${tps}`, { fg: col.textMuted, bg }),
          );
          pushBlank();
        }
      } else if (m.role === "tool" && !toolResultsConsumed.has(mi)) {
        // Orphan tool result (e.g. imported session)
        const rendered = renderToolPart(
          { name: m.name || "tool", args: {}, ok: m.ok !== false, output: String(m.content || "") },
          { width: innerArea, cwd, colors: col, painter, spinnerIdx },
        );
        for (const rl of rendered) emit(rl);
      }
    }

    // Live streaming turn
    if (busy) {
      if (streamReasoning && thinkingMode !== "hide") {
        const bar = painter.paint("   ┃ ", { fg: subtleBar, bg });
        emit(`   ${painter.paint(SPINNER_FRAMES[spinnerIdx], { fg: col.warning, bg })} ${painter.paint("Thinking", { fg: col.warning, bg, dim: true })}`);
        const rLines = renderMarkdown(streamReasoning.trim(), Math.max(12, innerArea - 6), col, painter.paint, {
          muted: true,
          italic: true,
          baseFg: col.textMuted,
          bg,
        });
        for (const rl of rLines.slice(-6)) emit(bar + rl);
        pushBlank();
      }
      for (const lt of liveTools) {
        const rendered = renderToolPart(
          {
            name: lt.name,
            args: lt.args || {},
            output: lt.output || "",
            ok: lt.ok !== false,
            status: lt.done ? "completed" : "running",
          },
          { width: innerArea, cwd, colors: col, painter, spinnerIdx },
        );
        for (const rl of rendered) emit(rl);
      }
      if (streamText) {
        const mdLines = renderMarkdown(streamText.trim(), Math.max(14, innerArea - 3), col, painter.paint, {
          baseFg: col.markdownText || col.text,
          bg,
        });
        for (const ml of mdLines) emit("   " + ml);
      } else {
        emit(`   ${painter.paint(SPINNER_FRAMES[spinnerIdx], { fg: agentColor(activeAgent), bg })} ${painter.paint("Working…", { fg: col.textMuted, bg })}`);
      }
    }

    // Highlight find matches if active
    if (findQuery) {
      const q = findQuery.toLowerCase();
      return lines.map((l) => {
        const plain = stripAnsi(l);
        if (plain.toLowerCase().includes(q)) {
          return fillBg(painter.paint(truncateWidth(plain, width), { fg: col.background, bg: col.warning }), width, col.warning, painter);
        }
        return l;
      });
    }

    return lines;
  }

  // Exact OpenCode Right Sidebar (routes/session/sidebar.tsx + feature-plugins/sidebar/*.tsx — 42 cols!)
  function buildSidebarLines(width, height) {
    const col = c();
    const panel = col.backgroundPanel;
    const innerW = width - 4;
    const lines = [];
    const push = (str = "") =>
      lines.push(
        painter.paint("  ", { bg: panel }) +
          fillBg(str, innerW, panel, painter) +
          painter.paint("  ", { bg: panel }),
      );

    push("");
    // Session Title (wrapped cleanly, bold)
    for (const tl of wrapPlain(session?.title || "New session", innerW).slice(0, 2)) {
      push(painter.paint(tl, { fg: col.text, bg: panel, bold: true }));
    }
    push("");

    // Context section (exact sidebar/context.tsx)
    const st = session?.stats || {};
    const totalTok = (st.inputTokens || 0) + (st.outputTokens || 0);
    const mod = resolveModel(activeModel, { config, auth });
    const pct = Math.min(100, Math.round((totalTok / (mod.context || 200000)) * 100));
    push(painter.paint("Context", { fg: col.text, bg: panel, bold: true }));
    push(painter.paint(`${totalTok.toLocaleString()} tokens`, { fg: col.textMuted, bg: panel }));
    push(painter.paint(`${pct}% used`, { fg: col.textMuted, bg: panel }));
    push(painter.paint(`$${(st.costUsd || 0).toFixed(4)} spent`, { fg: col.textMuted, bg: panel }));
    push("");

    // MCP section (exact sidebar/mcp.tsx)
    const mcpSt = mcp ? mcp.status() : [];
    if (mcpSt.length) {
      push(painter.paint("MCP", { fg: col.text, bg: panel, bold: true }));
      for (const s of mcpSt.slice(0, 6)) {
        const dotCol = s.connected ? col.success : s.error ? col.error : col.textMuted;
        const label = s.connected ? "Connected" : s.error ? "Error" : "Disabled";
        const nameW = Math.max(8, innerW - label.length - 3);
        const left = painter.paint("● ", { fg: dotCol, bg: panel }) + painter.paint(truncateWidth(s.name, nameW), { fg: col.text, bg: panel, bold: true });
        const gap = Math.max(1, innerW - stringWidth(left) - label.length);
        push(left + painter.paint(" ".repeat(gap), { bg: panel }) + painter.paint(label, { fg: s.error ? col.error : col.textMuted, bg: panel }));
      }
      push("");
    }

    // Todo section (exact sidebar/todo.tsx)
    const todos = session?.todos || [];
    if (todos.length) {
      push(painter.paint("Todo", { fg: col.text, bg: panel, bold: true }));
      for (const t of todos.slice(0, 8)) {
        const fg = t.status === "in_progress" ? col.warning : t.status === "cancelled" ? col.border : col.textMuted;
        const mark = todoMarker(t.status);
        push(painter.paint(truncateWidth(`${mark} ${t.content}`, innerW), { fg, bg: panel, strike: t.status === "cancelled" }));
      }
      push("");
    }

    // Modified Files section (live diff counts from session!)
    const modFiles = collectModifiedFiles();
    if (modFiles.length) {
      push(painter.paint("Modified Files", { fg: col.text, bg: panel, bold: true }));
      for (const mf of modFiles.slice(0, 6)) {
        const stats = `+${mf.added} -${mf.removed}`;
        const fW = Math.max(8, innerW - stats.length - 2);
        const left = painter.paint(truncateWidth(mf.file, fW), { fg: col.textMuted, bg: panel });
        const right =
          painter.paint(`+${mf.added}`, { fg: col.diffAdded, bg: panel }) +
          painter.paint(" ", { bg: panel }) +
          painter.paint(`-${mf.removed}`, { fg: col.diffRemoved, bg: panel });
        const gap = Math.max(1, innerW - stringWidth(left) - stats.length);
        push(left + painter.paint(" ".repeat(gap), { bg: panel }) + right);
      }
      push("");
    }

    // Footer pinned to bottom (exact sidebar/footer.tsx)
    const footerLines = [];
    if (!onboardingDismissed && !hasPaidAuth() && height >= 24) {
      const cardBg = col.backgroundElement;
      const cw = innerW - 2;
      const cPush = (s = "") =>
        footerLines.push(
          painter.paint("  ", { bg: panel }) +
            painter.paint(" ", { bg: cardBg }) +
            fillBg(s, cw, cardBg, painter) +
            painter.paint(" ", { bg: cardBg }) +
            painter.paint("  ", { bg: panel }),
        );
      cPush("");
      const hdrL = painter.paint("⬖ ", { fg: col.text, bg: cardBg }) + painter.paint("Getting started", { fg: col.text, bg: cardBg, bold: true });
      const hdrR = painter.paint("✕", { fg: col.textMuted, bg: cardBg });
      cPush(hdrL + painter.paint(" ".repeat(Math.max(1, cw - stringWidth(hdrL) - 1)), { bg: cardBg }) + hdrR);
      cPush("");
      cPush(painter.paint("VictorCode includes free models so", { fg: col.textMuted, bg: cardBg }));
      cPush(painter.paint("you can start immediately.", { fg: col.textMuted, bg: cardBg }));
      const connL = painter.paint("Connect provider", { fg: col.text, bg: cardBg });
      const connR = painter.paint("/connect", { fg: col.textMuted, bg: cardBg });
      cPush(connL + painter.paint(" ".repeat(Math.max(1, cw - stringWidth(connL) - stringWidth(connR))), { bg: cardBg }) + connR);
      cPush("");
      footerLines.push(painter.paint(" ".repeat(width), { bg: panel }));
    }
    const dirLine = shortDir(session?.cwd || process.cwd());
    footerLines.push(
      painter.paint("  ", { bg: panel }) +
        fillBg(painter.paint(truncateWidth(dirLine, innerW), { fg: col.textMuted, bg: panel }), innerW, panel, painter) +
        painter.paint("  ", { bg: panel }),
    );
    footerLines.push(
      painter.paint("  ", { bg: panel }) +
        fillBg(
          painter.paint("• ", { fg: col.success, bg: panel }) +
            painter.paint(`${APP_NAME} v${APP_VERSION}${is32Bit() ? " · 32-bit" : ""}`, { fg: col.textMuted, bg: panel }),
          innerW,
          panel,
          painter,
        ) +
        painter.paint("  ", { bg: panel }),
    );
    footerLines.push(painter.paint(" ".repeat(width), { bg: panel }));

    const padNeeded = Math.max(0, height - lines.length - footerLines.length);
    for (let i = 0; i < padNeeded; i++) push("");
    return [...lines.slice(0, Math.max(0, height - footerLines.length)), ...footerLines].slice(0, height);
  }

  // Exact OpenCode Session route (routes/session/index.tsx) — Termux portrait tuned!
  function renderSession(cols, rows) {
    const col = c();
    const bg = col.background;
    const showSidebar = sidebarVisible && cols >= SIDEBAR_MIN_COLS;
    const mainW = showSidebar ? cols - SIDEBAR_WIDTH : cols;
    const headerH = showSidebar ? 0 : 1;
    const promptW = Math.max(20, mainW - (mainW < 56 ? 2 : 4));
    const promptLines = buildPromptLines(promptW, false, rows);
    const transH = Math.max(3, rows - headerH - promptLines.length - 1);

    const transcript = buildTranscriptLines(mainW);
    const maxScroll = Math.max(0, transcript.length - transH);
    scrollFromBottom = Math.max(0, Math.min(scrollFromBottom, maxScroll));
    const endIdx = transcript.length - scrollFromBottom;
    const startIdx = Math.max(0, endIdx - transH);
    const visibleTrans = transcript.slice(startIdx, endIdx);

    const mainLines = [];
    // Narrow-screen compact header with mobile Sidebar Sheet hint (^Xb)
    if (!showSidebar) {
      const st = session?.stats || {};
      const tok = (st.inputTokens || 0) + (st.outputTokens || 0);
      const tokLbl = tok > 0 ? `${tok >= 1000 ? (tok / 1000).toFixed(1) + "k" : tok} ` : "";
      const right = mainW < 42 ? `${tokLbl}^Xb ` : `${tokLbl}· ^Xb info `;
      const left = truncateWidth(` ${session?.title || "New session"}`, Math.max(8, mainW - stringWidth(right) - 1));
      const gap = Math.max(1, mainW - stringWidth(left) - stringWidth(right));
      mainLines.push(
        painter.paint(left, { fg: col.text, bg: col.backgroundPanel, bold: true }) +
          painter.paint(" ".repeat(gap), { bg: col.backgroundPanel }) +
          painter.paint(right, { fg: col.textMuted, bg: col.backgroundPanel }),
      );
    }

    for (let i = 0; i < transH; i++) {
      mainLines.push(visibleTrans[i] ?? painter.paint(" ".repeat(mainW), { bg }));
    }
    // Show scroll-back indicator bar above prompt when not pinned to bottom
    if (scrollFromBottom > 0) {
      const label = ` ↓ ${scrollFromBottom} lines below · pgdn `;
      mainLines.push(padWidth(painter.paint(label, { fg: col.primary, bg: col.backgroundPanel }), mainW, "center", bg, painter));
    } else {
      mainLines.push(painter.paint(" ".repeat(mainW), { bg }));
    }

    const pLeft = mainW < 56 ? 1 : 2;
    for (const pl of promptLines) {
      mainLines.push(padWidth(painter.paint(" ".repeat(pLeft), { bg }) + pl, mainW, "left", bg, painter));
    }

    // Scrollable OpenCode autocomplete popup anchored directly above prompt box
    const acItems = getAutocompleteItems();
    if (acItems.length) {
      const availAbove = Math.max(2, rows - promptLines.length - 1 - headerH);
      const acLines = renderAutocompleteLines(acItems, promptW, availAbove, col, bg);
      const acStartRow = Math.max(headerH, rows - promptLines.length - 1 - acLines.length);
      acLines.forEach((full, i) => {
        const r = acStartRow + i;
        if (r >= headerH && r < rows) {
          mainLines[r] = padWidth(painter.paint(" ".repeat(pLeft), { bg }) + full, mainW, "left", bg, painter);
        }
      });
    }

    if (!showSidebar) return mainLines.slice(0, rows);
    const sideLines = buildSidebarLines(SIDEBAR_WIDTH, rows);
    const combined = [];
    for (let r = 0; r < rows; r++) {
      combined.push(mainLines[r] + sideLines[r]);
    }
    return combined;
  }

  function render() {
    if (disposed) return;
    const cols = Math.max(24, process.stdout.columns || 80);
    const rows = Math.max(12, process.stdout.rows || 24);
    const col = c();

    let frame = route === "home" ? renderHome(cols, rows) : renderSession(cols, rows);

    // Top-right toast notification (OpenCode ui/toast.tsx)
    if (toast && Date.now() < toast.expiresAt) {
      const msg = ` ${truncateWidth(toast.text, Math.min(48, cols - 6))} `;
      const left = Math.max(0, cols - stringWidth(msg) - 2);
      const basePlain = stripAnsi(frame[1] || "").padEnd(cols);
      frame[1] =
        painter.paint(basePlain.slice(0, left), { bg: col.background }) +
        painter.paint(msg, { fg: col.background, bg: toast.color, bold: true }) +
        painter.paint(basePlain.slice(left + stringWidth(msg), cols), { bg: col.background });
    }

    // Active modal overlay
    if (modal) {
      let mLines = [];
      if (modal.type === "select") {
        const items = modal.getItems(modal.filter);
        modal.selected = Math.max(0, Math.min(modal.selected, Math.max(0, items.length - 1)));
        mLines = renderSelectDialog({
          title: modal.title,
          description: modal.description,
          filter: modal.filter,
          placeholder: modal.placeholder,
          items,
          selected: modal.selected,
          cols,
          rows,
          themeColors: col,
          painter,
          actionsHint: modal.actionsHint,
        });
      } else if (modal.type === "input") {
        mLines = renderInputDialog({
          title: modal.title,
          label: modal.label,
          value: modal.value,
          masked: modal.masked,
          placeholder: modal.placeholder,
          cols,
          themeColors: col,
          painter,
        });
      } else if (modal.type === "info") {
        mLines = renderInfoDialog({ title: modal.title, lines: modal.lines, cols, rows, themeColors: col, painter });
      } else if (modal.type === "permission") {
        mLines = renderPermissionDialog({ request: modal.request, selected: modal.selected, cols, rows, themeColors: col, painter });
      }
      if (mLines.length) frame = overlayCenter(frame, mLines, cols, rows, col.background, painter);
    } else if (leaderActive) {
      const wk = renderWhichKey({ cols, themeColors: col, painter });
      frame = overlayCenter(frame, wk, cols, rows, col.background, painter);
    }

    // Synchronized double-buffered output — zero flicker on Termux!
    const payload = "\x1b[?2026h\x1b[H" + frame.slice(0, rows).join("\r\n") + "\x1b[0m\x1b[?2026l";
    process.stdout.write(payload);
  }

  // ---- Dialog openers matching OpenCode ----
  function openCommandPalette() {
    modal = {
      type: "select",
      title: "Commands",
      placeholder: "Search commands…",
      filter: "",
      selected: 0,
      getItems: (f) => {
        const list = SLASH_COMMANDS.map((cmd) => ({
          title: cmd.desc,
          category: cmd.group,
          footer: cmd.shortcut || `/${cmd.name}`,
          value: cmd.name,
          score: Math.max(
            fuzzyScore(f, cmd.name),
            fuzzyScore(f, cmd.desc),
            ...(cmd.aliases || []).map((a) => fuzzyScore(f, a)),
          ),
        }));
        return (f ? list.filter((x) => x.score >= 0).sort((a, b) => b.score - a.score) : list);
      },
      onSelect: (it) => { modal = null; void runSlash(it.value); },
    };
    render();
  }

  function openModelsDialog(freeOnly = false) {
    const cat = getCatalog({ config, auth });
    const src = freeOnly ? cat.models.filter((m) => m.free) : cat.models;
    modal = {
      type: "select",
      title: freeOnly ? "Free models" : "Select model",
      description: freeOnly ? "Connect a provider (/connect) for more models" : `${src.length} models (${cat.models.filter((m) => m.free).length} free/local)`,
      placeholder: "Search models…",
      filter: "",
      selected: 0,
      actionsHint: "↑/↓ move  enter select  ctrl+f favorite  esc close",
      getItems: (f) => {
        const rows = src.map((m) => ({
          title: `${favoriteModels.has(m.ref) ? "★ " : ""}${m.ref}`,
          category: favoriteModels.has(m.ref) ? "Favorites" : m.free ? "Free & Local" : "BYOK Providers",
          footer: `${m.api === "chat-completions" ? "openai" : m.api} ${Math.round((m.context || 0) / 1000)}k`,
          active: m.ref === activeModel,
          value: m.ref,
          score: fuzzyScore(f, `${m.ref} ${m.name}`),
        }));
        return f ? rows.filter((x) => x.score >= 0).sort((a, b) => b.score - a.score) : rows;
      },
      onFavorite: (it) => {
        if (favoriteModels.has(it.value)) favoriteModels.delete(it.value);
        else favoriteModels.add(it.value);
        saveGlobalConfig({ favoriteModels: Array.from(favoriteModels) });
        render();
      },
      onSelect: (it) => {
        activeModel = it.value;
        trackRecentModel(activeModel);
        if (session) { session.model = activeModel; store.save(session); }
        modal = null;
        setToast(`Model: ${activeModel}`, "success");
      },
    };
    render();
  }

  function openAgentsDialog() {
    const list = listVisibleAgents(config, session?.cwd || process.cwd());
    modal = {
      type: "select",
      title: "Select agent",
      placeholder: "Search agents…",
      filter: "",
      selected: 0,
      getItems: (f) =>
        list
          .map((a) => ({
            title: a.id,
            footer: `${a.mode} · ${truncateWidth(a.description, 32)}`,
            active: a.id === activeAgent,
            color: agentColor(a.id),
            value: a.id,
            score: fuzzyScore(f, `${a.id} ${a.description}`),
          }))
          .filter((x) => !f || x.score >= 0),
      onSelect: (it) => {
        activeAgent = it.value;
        if (session) { session.agent = activeAgent; store.save(session); }
        modal = null;
        setToast(`Agent: ${activeAgent}`, "success");
      },
    };
    render();
  }

  function openThemesDialog() {
    const all = listThemes();
    pendingThemePreview = themeName;
    modal = {
      type: "select",
      title: `Themes (${all.length})`,
      description: "Live preview as you move ↑/↓",
      placeholder: "Search themes…",
      filter: "",
      selected: Math.max(0, all.indexOf(themeName)),
      getItems: (f) =>
        all
          .map((t) => ({ title: t, active: t === pendingThemePreview, value: t, score: fuzzyScore(f, t) }))
          .filter((x) => !f || x.score >= 0),
      onMove: (it) => {
        if (it) {
          theme = getTheme(it.value, themeMode);
          render();
        }
      },
      onCancel: () => {
        theme = getTheme(pendingThemePreview, themeMode);
        pendingThemePreview = null;
      },
      onSelect: (it) => {
        themeName = it.value;
        theme = getTheme(themeName, themeMode);
        pendingThemePreview = null;
        config.theme = themeName;
        saveGlobalConfig({ theme: themeName });
        modal = null;
        setToast(`Theme: ${themeName}`, "success");
      },
    };
    render();
  }

  function openSessionsDialog() {
    const list = store.list();
    modal = {
      type: "select",
      title: "Sessions",
      placeholder: "Search sessions…",
      filter: "",
      selected: 0,
      actionsHint: "↑/↓ move  enter open  ctrl+d delete  ctrl+f pin  esc close",
      getItems: (f) =>
        store
          .list()
          .map((s) => ({
            title: `${s.pinned ? "★ " : ""}${s.title}`,
            footer: `${s.agent} · ${s.messageCount} msgs`,
            active: session?.id === s.id,
            value: s.id,
            score: fuzzyScore(f, `${s.title} ${s.id}`),
          }))
          .filter((x) => !f || x.score >= 0),
      onDelete: (it) => {
        store.delete(it.value);
        if (session?.id === it.value) { session = null; route = "home"; }
        setToast("Deleted session", "warning");
      },
      onFavorite: (it) => {
        store.togglePin(it.value);
        render();
      },
      onSelect: (it) => {
        const s = store.get(it.value);
        if (s) {
          session = s;
          activeAgent = s.agent;
          activeModel = s.model;
          route = "session";
          scrollFromBottom = 0;
        }
        modal = null;
        render();
      },
    };
    if (!list.length) setToast("No saved sessions yet", "info");
    render();
  }

  function openConnectDialog() {
    const providers = Object.values(PROVIDER_META);
    modal = {
      type: "select",
      title: "Connect provider",
      description: "Save an API key (stored with chmod 0600)",
      placeholder: "Search providers…",
      filter: "",
      selected: 0,
      getItems: (f) =>
        providers
          .map((p) => {
            const saved = Boolean(auth[p.id]?.apiKey);
            return {
              title: p.name,
              category: p.freeTier ? "Free Tier / Local" : "BYOK Providers",
              footer: saved ? "saved" : p.local ? "local" : p.id,
              active: saved,
              value: p.id,
              score: fuzzyScore(f, `${p.id} ${p.name}`),
            };
          })
          .filter((x) => !f || x.score >= 0),
      onSelect: (it) => {
        const p = PROVIDER_META[it.value];
        modal = {
          type: "input",
          title: `Connect ${p.name}`,
          label: p.note || `Enter API key for ${p.id}:`,
          value: "",
          masked: true,
          placeholder: "sk-...",
          onSubmit: (val) => {
            if (val.trim()) {
              saveAuthEntry(p.id, { apiKey: val.trim() });
              auth = loadAuth();
              onboardingDismissed = true;
              setToast(`Saved API key for ${p.id}`, "success");
            }
            modal = null;
            render();
          },
        };
        render();
      },
    };
    render();
  }

  function openStatusDialog() {
    const col = c();
    const cat = getCatalog({ config, auth });
    const mcpSt = mcp ? mcp.status() : [];
    const lines = [
      painter.paint(`${APP_NAME} v${APP_VERSION}`, { fg: col.primary, bg: col.backgroundPanel, bold: true }),
      painter.paint(`Runtime:  Node.js ${process.version} on ${process.platform}/${process.arch}${is32Bit() ? " (32-bit native!)" : ""}`, { fg: col.text, bg: col.backgroundPanel }),
      painter.paint(`Termux:   ${isTermux() ? "Detected" : "Portable (0 native deps, ready to copy to Termux)"}`, { fg: col.text, bg: col.backgroundPanel }),
      painter.paint(`Theme:    ${themeName} (${themeMode}) — ${listThemes().length} themes`, { fg: col.text, bg: col.backgroundPanel }),
      painter.paint(`Models:   ${cat.models.length} total (${cat.models.filter((m) => m.free).length} free/local)`, { fg: col.text, bg: col.backgroundPanel }),
      painter.paint(`Dir:      ${shortDir(session?.cwd || process.cwd())}`, { fg: col.textMuted, bg: col.backgroundPanel }),
      "",
      painter.paint("MCP Servers:", { fg: col.text, bg: col.backgroundPanel, bold: true }),
      ...(mcpSt.length
        ? mcpSt.map((s) =>
            painter.paint(`• ${s.name}: `, { fg: s.connected ? col.success : s.error ? col.error : col.textMuted, bg: col.backgroundPanel }) +
            painter.paint(s.connected ? `Connected (${s.toolCount} tools)` : s.error || "Disabled", { fg: col.textMuted, bg: col.backgroundPanel }),
          )
        : [painter.paint("  No MCP servers configured (victorcode mcp add ...)", { fg: col.textMuted, bg: col.backgroundPanel })]),
    ];
    modal = { type: "info", title: "Status", lines };
    render();
  }

  function openHelpDialog() {
    const col = c();
    const row = (k, d) => painter.paint(k.padEnd(18), { fg: col.primary, bg: col.backgroundPanel, bold: true }) + painter.paint(d, { fg: col.text, bg: col.backgroundPanel });
    modal = {
      type: "info",
      title: "Keybinds & Help",
      lines: [
        row("ctrl+p", "Open command palette"),
        row("ctrl+x", "Leader key (opens which-key menu)"),
        row("shift+tab", "Cycle agents (build ↔ plan)"),
        row("f2", "Cycle recently used models"),
        row("ctrl+t", "Cycle model reasoning variant"),
        row("ctrl+o / <leader>l", "Open sessions list"),
        row("<leader>n", "New session"),
        row("<leader>m", "Select model (Free / BYOK / Local)"),
        row("<leader>t", "Switch theme (36 themes, live preview)"),
        row("<leader>b", "Toggle right sidebar"),
        row("<leader>u / r", "Undo / Redo last file edit"),
        row("<leader>f", "Find in transcript"),
        row("<leader>g", "Message timeline"),
        row("<leader>s", "Status & MCP servers"),
        row("!", "Toggle shell mode (at empty prompt)"),
        row("@", "File mention autocomplete"),
        row("/", "Slash command autocomplete"),
        row("pageup/down", "Scroll transcript (or mouse wheel)"),
        row("esc", "Close modal / interrupt / exit shell mode"),
        row("ctrl+c / ctrl+d", "Clear input or exit VictorCode"),
      ],
    };
    render();
  }

  async function runSlash(rawLine) {
    const parts = rawLine.replace(/^\//, "").trim().split(/\s+/);
    const name = (parts[0] || "").toLowerCase();
    const arg = parts.slice(1).join(" ").trim();

    if (name === "exit" || name === "quit" || name === "q") return shutdown();
    if (name === "help" || name === "h") return openHelpDialog();
    if (name === "new") {
      session = null;
      route = "home";
      scrollFromBottom = 0;
      setToast("Started new session", "success");
      return;
    }
    if (name === "clear") {
      route = session?.messages?.length ? "session" : "home";
      findQuery = "";
      scrollFromBottom = 0;
      return render();
    }
    if (name === "sessions" || name === "resume" || name === "continue") return openSessionsDialog();
    if (name === "models") return openModelsDialog(false);
    if (name === "free") return openModelsDialog(true);
    if (name === "refresh") {
      setToast("Refreshing models.opencode.ai…", "info");
      try {
        const res = await refreshCatalogFromRemote();
        setToast(`Refreshed ${res.freeModels.length} free models!`, "success");
      } catch (e) {
        setToast(`Refresh failed: ${e.message}`, "error");
      }
      return;
    }
    if (name === "agents") return openAgentsDialog();
    if (name === "build" || name === "plan") {
      activeAgent = name;
      if (session) { session.agent = name; store.save(session); }
      return setToast(`Agent: ${name}`, "success");
    }
    if (name === "themes" || name === "theme") {
      if (arg && listThemes().includes(arg)) {
        themeName = arg;
        theme = getTheme(arg, themeMode);
        saveGlobalConfig({ theme: arg });
        return setToast(`Theme: ${arg}`, "success");
      }
      return openThemesDialog();
    }
    if (name === "mode") {
      themeMode = themeMode === "dark" ? "light" : "dark";
      theme = getTheme(themeName, themeMode);
      saveGlobalConfig({ themeMode });
      return setToast(`Mode: ${themeMode}`, "success");
    }
  function openSidebarSheet() {
    const col = c();
    const panel = col.backgroundPanel;
    const st = session?.stats || {};
    const tok = (st.inputTokens || 0) + (st.outputTokens || 0);
    const mod = resolveModel(activeModel, { config, auth });
    const pct = Math.min(100, Math.round((tok / (mod.context || 200000)) * 100));
    const out = [
      painter.paint("Context", { fg: col.text, bg: panel, bold: true }),
      painter.paint(`  Tokens: ${tok.toLocaleString()} (${pct}%)`, { fg: col.textMuted, bg: panel }),
      painter.paint(`  Turns: ${st.turns || 0}  Tools: ${st.toolCalls || 0}`, { fg: col.textMuted, bg: panel }),
      painter.paint(`  Spent: $${(st.costUsd || 0).toFixed(4)}`, { fg: col.textMuted, bg: panel }),
      painter.paint("", { bg: panel }),
      painter.paint("Model", { fg: col.text, bg: panel, bold: true }),
      painter.paint(`  ${activeModel}`, { fg: col.primary, bg: panel }),
      painter.paint("", { bg: panel }),
    ];
    const mcpSt = mcp ? mcp.status() : [];
    out.push(painter.paint("MCP Servers", { fg: col.text, bg: panel, bold: true }));
    if (!mcpSt.length) {
      out.push(painter.paint("  None configured", { fg: col.textMuted, bg: panel }));
    } else {
      for (const s of mcpSt) {
        const dot = s.connected ? painter.paint("● ", { fg: col.success, bg: panel }) : painter.paint("○ ", { fg: s.error ? col.error : col.textMuted, bg: panel });
        out.push(painter.paint("  ", { bg: panel }) + dot + painter.paint(s.name, { fg: col.text, bg: panel }));
      }
    }
    const todos = session?.todos || [];
    if (todos.length) {
      out.push(painter.paint("", { bg: panel }));
      out.push(painter.paint("Todos", { fg: col.text, bg: panel, bold: true }));
      for (const t of todos.slice(0, 8)) {
        const stt = t.status || "pending";
        const fg = stt === "in_progress" ? col.warning : stt === "completed" || stt === "done" ? col.success : col.textMuted;
        out.push(painter.paint(`  ${todoMarker(stt)} `, { fg, bg: panel }) + painter.paint(t.content || "", { fg: stt === "in_progress" ? col.warning : col.text, bg: panel }));
      }
    }
    const modFiles = collectModifiedFiles();
    if (modFiles.length) {
      out.push(painter.paint("", { bg: panel }));
      out.push(painter.paint("Modified Files", { fg: col.text, bg: panel, bold: true }));
      for (const f of modFiles.slice(0, 8)) {
        out.push(
          painter.paint(`  ${f.file} `, { fg: col.textMuted, bg: panel }) +
            painter.paint(`+${f.added} `, { fg: col.diffAdded, bg: panel }) +
            painter.paint(`-${f.removed}`, { fg: col.diffRemoved, bg: panel }),
        );
      }
    }
    out.push(painter.paint("", { bg: panel }));
    out.push(painter.paint(`Dir: ${shortDir(session?.cwd || process.cwd())}`, { fg: col.textMuted, bg: panel }));
    out.push(painter.paint(`Runtime: Node ${process.version} (${process.arch})`, { fg: col.textMuted, bg: panel }));
    modal = { type: "info", title: "Session Info", lines: out };
    render();
  }

    if (name === "sidebar") {
      if ((process.stdout.columns || 80) < SIDEBAR_MIN_COLS) {
        return openSidebarSheet();
      }
      sidebarVisible = !sidebarVisible;
      return render();
    }
    if (name === "variants" || name === "effort") {
      activeVariant = VARIANTS[(VARIANTS.indexOf(activeVariant) + 1) % VARIANTS.length];
      return setToast(`Variant: ${activeVariant}`, "info");
    }
    if (name === "thinking") {
      thinkingMode = thinkingMode === "show" ? "hide" : "show";
      return setToast(`Thinking blocks: ${thinkingMode}`, "info");
    }
    if (name === "connect" || name === "login" || name === "auth") return openConnectDialog();
    if (name === "status" || name === "mcps") return openStatusDialog();
    if (name === "auto") {
      currentAuto = !currentAuto;
      return setToast(`Auto-approve: ${currentAuto ? "ON" : "OFF"}`, "info");
    }
    if (name === "undo") {
      if (!session) return setToast("No active session", "info");
      const r = store.undoLast(session);
      return setToast(r.ok ? `Undo: ${r.action} ${path.basename(r.file)}` : r.message, r.ok ? "success" : "info");
    }
    if (name === "redo") {
      if (!session) return setToast("No active session", "info");
      const r = store.redoLast(session);
      return setToast(r.ok ? `Redo: ${r.action} ${path.basename(r.file)}` : r.message, r.ok ? "success" : "info");
    }
    if (name === "fork") {
      if (!session) return setToast("No active session", "info");
      session = store.fork(session.id);
      return setToast(`Forked -> ${session.id}`, "success");
    }
    if (name === "rename") {
      const s = ensureSession();
      if (arg) {
        store.rename(s.id, arg);
        session.title = arg;
        return setToast(`Renamed: ${arg}`, "success");
      }
      modal = {
        type: "input",
        title: "Rename session",
        value: s.title,
        placeholder: "New session title",
        onSubmit: (v) => {
          if (v.trim()) { store.rename(s.id, v.trim()); session.title = v.trim(); setToast(`Renamed: ${v.trim()}`, "success"); }
          modal = null; render();
        },
      };
      return render();
    }
    if (name === "find") {
      modal = {
        type: "input",
        title: "Find in session",
        label: "Leave empty to clear highlight",
        value: findQuery,
        placeholder: "search text…",
        onSubmit: (v) => { findQuery = v.trim(); modal = null; render(); },
      };
      return render();
    }
    if (name === "timeline") {
      const msgs = session?.messages || [];
      if (!msgs.length) return setToast("No messages yet", "info");
      modal = {
        type: "select",
        title: "Timeline",
        placeholder: "Jump to message…",
        filter: "",
        selected: 0,
        getItems: (f) =>
          msgs
            .map((m, i) => ({
              title: `[${m.role}] ${truncateWidth(String(m.content || m.command || "").replace(/\s+/g, " "), 46)}`,
              footer: `#${i + 1}`,
              value: i,
              score: fuzzyScore(f, String(m.content || "")),
            }))
            .filter((x) => !f || x.score >= 0),
        onSelect: () => { modal = null; render(); },
      };
      return render();
    }
    if (name === "compact") {
      if (!session || session.messages.length < 4) return setToast("Session already compact", "info");
      const keep = session.messages.slice(-6);
      session.messages = [{ role: "assistant", agent: "compaction", content: `[Compacted ${session.messages.length - 6} earlier messages]`, model: activeModel }, ...keep];
      store.save(session);
      return setToast("Compacted session context", "success");
    }
    if (name === "export") {
      if (!session) return setToast("No active session", "info");
      const md = store.exportMarkdown(session.id) || "";
      const outPath = path.join(session.cwd, `${session.id}.md`);
      fs.writeFileSync(outPath, md, "utf8");
      return setToast(`Exported -> ${path.basename(outPath)}`, "success");
    }
    if (name === "diff") {
      const s = ensureSession();
      const r = await executeTool({ name: "file_diff", args: {}, ctx: { session: s, store, permissions: { check: async () => ({ allowed: true }) } } });
      const col = c();
      modal = {
        type: "info",
        title: "Diff",
        lines: r.output.split("\n").slice(0, 40).map((l) =>
          l.startsWith("+") ? painter.paint(l, { fg: col.diffAdded, bg: col.diffAddedBg })
          : l.startsWith("-") ? painter.paint(l, { fg: col.diffRemoved, bg: col.diffRemovedBg })
          : painter.paint(l, { fg: col.textMuted, bg: col.backgroundPanel }),
        ),
      };
      return render();
    }
    if (name === "skills") {
      const sk = discoverSkills(session?.cwd || process.cwd());
      const col = c();
      modal = {
        type: "info",
        title: "Skills",
        lines: sk.length
          ? sk.map((s) => painter.paint(`• ${s.name}: ${s.path}`, { fg: col.text, bg: col.backgroundPanel }))
          : [painter.paint("No skills found in .victorcode/skills or .opencode/skills", { fg: col.textMuted, bg: col.backgroundPanel })],
      };
      return render();
    }
    if (name === "stats") {
      const gs = store.getGlobalStats();
      const col = c();
      modal = {
        type: "info",
        title: "Usage Statistics",
        lines: [
          painter.paint(`Sessions:  ${gs.sessions}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Messages:  ${gs.messages}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Turns:     ${gs.turns}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`ToolCalls: ${gs.toolCalls}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Tokens:    ${gs.inputTokens.toLocaleString()} in / ${gs.outputTokens.toLocaleString()} out`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Cost:      $${gs.costUsd.toFixed(4)}`, { fg: col.success, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "cd") {
      if (!arg) return setToast(session?.cwd || process.cwd(), "info");
      const target = path.resolve(session?.cwd || process.cwd(), arg);
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return setToast(`Not a directory: ${arg}`, "error");
      ensureSession().cwd = target;
      store.save(session);
      lastBranch = gitBranch(target);
      return setToast(`cd -> ${target}`, "success");
    }
    if (name === "open" || name === "projects" || name === "project") {
      const dirs = Array.from(new Set([process.cwd(), ...store.list().map((s) => s.cwd).filter(Boolean)]));
      modal = {
        type: "select",
        title: "Projects",
        filter: "",
        selected: 0,
        getItems: () =>
          dirs.map((d) => ({
            title: shortDir(d),
            footer: d === (session?.cwd || process.cwd()) ? "current" : "",
            active: d === (session?.cwd || process.cwd()),
            run: () => { ensureSession().cwd = d; store.save(session); lastBranch = gitBranch(d); modal = null; setToast(`Opened ${shortDir(d)}`, "success"); },
          })),
      };
      return render();
    }
    if (name === "explore") {
      activeAgent = "explore";
      if (session) { session.agent = "explore"; store.save(session); }
      return setToast("Agent: explore", "success");
    }
    if (name === "usage") {
      const col = c();
      const gs = store.getGlobalStats();
      const st = session?.stats || { inputTokens: 0, outputTokens: 0, costUsd: 0 };
      modal = {
        type: "info",
        title: "Usage",
        lines: [
          painter.paint("Current session", { fg: col.text, bg: col.backgroundPanel, bold: true }),
          painter.paint(`  Input/Out: ${(st.inputTokens || 0).toLocaleString()} / ${(st.outputTokens || 0).toLocaleString()}`, { fg: col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`  Cost:      $${(st.costUsd || 0).toFixed(4)}`, { fg: col.success, bg: col.backgroundPanel }),
          painter.paint("", { bg: col.backgroundPanel }),
          painter.paint("All sessions", { fg: col.text, bg: col.backgroundPanel, bold: true }),
          painter.paint(`  Sessions:  ${gs.sessions}  Turns: ${gs.turns}`, { fg: col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`  Tokens:    ${gs.inputTokens.toLocaleString()} in / ${gs.outputTokens.toLocaleString()} out`, { fg: col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`  Total $:   $${gs.costUsd.toFixed(4)}`, { fg: col.success, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "copy") {
      const last = [...(session?.messages || [])].reverse().find((m) => m.role === "assistant" && m.content);
      if (!last) return setToast("No assistant reply to copy", "info");
      const txt = String(last.content);
      const b64 = Buffer.from(txt, "utf8").toString("base64");
      process.stdout.write(`\x1b]52;c;${b64}\x07`);
      for (const [bin, args] of [["termux-clipboard-set", []], ["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["pbcopy", []]]) {
        try {
          const r = spawnSync(bin, args, { input: txt, stdio: ["pipe", "ignore", "ignore"], timeout: 1000 });
          if (r.status === 0) break;
        } catch {}
      }
      return setToast(`Copied ${txt.length} chars to clipboard`, "success");
    }
    if (name === "memory" || name === "mem") {
      const col = c();
      const mem = loadMemoryStore(config).list();
      const maxW = Math.max(22, Math.min(60, (process.stdout.columns || 66) - 14));
      const wrapRow = (prefix, text) => {
        const words = String(text || "").split(/\s+/);
        const out = [];
        let line = prefix;
        for (const w of words) {
          if (line.length + w.length + 1 > maxW && line.trim() !== prefix.trim()) {
            out.push(line);
            line = " ".repeat(prefix.length) + w;
          } else {
            line += (line.endsWith(" ") ? "" : " ") + w;
          }
        }
        if (line.trim()) out.push(line);
        return out.map((l) => painter.paint(l, { fg: col.text, bg: col.backgroundPanel }));
      };
      const rows = [
        painter.paint(`MEMORY.md (${mem.memory.chars}/${mem.memory.limit} chars)`, { fg: col.primary, bg: col.backgroundPanel, bold: true }),
        ...(mem.memory.entries.length
          ? mem.memory.entries.flatMap((e, i) => wrapRow(`  ${i + 1}. `, e))
          : [painter.paint("  (empty)", { fg: col.textMuted, bg: col.backgroundPanel })]),
        painter.paint("", { bg: col.backgroundPanel }),
        painter.paint(`USER.md (${mem.user.chars}/${mem.user.limit} chars)`, { fg: col.primary, bg: col.backgroundPanel, bold: true }),
        ...(mem.user.entries.length
          ? mem.user.entries.flatMap((e, i) => wrapRow(`  ${i + 1}. `, e))
          : [painter.paint("  (empty)", { fg: col.textMuted, bg: col.backgroundPanel })]),
        painter.paint("", { bg: col.backgroundPanel }),
        painter.paint("CLI: victorcode memory add <memory|user> <text>", { fg: col.textMuted, bg: col.backgroundPanel }),
      ];
      modal = { type: "info", title: "Curated Memory (Hermes)", lines: rows };
      return render();
    }
    if (name === "cron" || name === "schedule" || name === "jobs") {
      const col = c();
      const jobs = listJobs();
      const rows = jobs.length
        ? jobs.map((j) => painter.paint(`${j.id} [${j.paused ? "paused" : "active"}] ${j.parsed?.display || j.schedule} — ${j.prompt.slice(0, 40)}`, { fg: col.text, bg: col.backgroundPanel }))
        : [painter.paint("No cron jobs scheduled.", { fg: col.textMuted, bg: col.backgroundPanel }), painter.paint('CLI: victorcode cron add "daily at 9am" "..."', { fg: col.primary, bg: col.backgroundPanel })];
      modal = { type: "info", title: `Cron Jobs (${jobs.length})`, lines: rows };
      return render();
    }
    if (name === "trajectory" || name === "traj") {
      if (!session) return setToast("No active session to export", "warning");
      const r = saveTrajectory(session);
      return setToast(`Saved redacted trajectory: ${r.path}`, "success");
    }
    if (name === "security" || name === "scan") {
      const col = c();
      const results = scanAllSkills(cwd);
      const rows = results.length
        ? results.map((r) => painter.paint(`${r.skillName}: ${r.verdict} (${r.findings.length} finding(s))`, { fg: r.verdict === "safe" ? col.success : r.verdict === "caution" ? col.warning : col.error, bg: col.backgroundPanel }))
        : [painter.paint("No skills found to scan — threat guard & redaction are active.", { fg: col.success, bg: col.backgroundPanel })];
      modal = { type: "info", title: "Skills Guard Security Scan", lines: rows };
      return render();
    }
    if (name === "gateway" || name === "bots") {
      const col = c();
      const st = getGatewayStatus(process.env, config);
      modal = {
        type: "info",
        title: "Messaging Gateway (Hermes)",
        lines: [
          painter.paint(`Telegram Bot: ${st.telegram.configured ? "configured" : "not set"} (${st.telegram.allowedChats} allowed)`, { fg: st.telegram.configured ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`ntfy.sh:      ${st.ntfy.configured ? st.ntfy.topic : "not set"}`, { fg: st.ntfy.configured ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`Discord Hook: ${st.discordWebhook.configured ? "configured" : "not set"}`, { fg: st.discordWebhook.configured ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`Slack Hook:   ${st.slackWebhook.configured ? "configured" : "not set"}`, { fg: st.slackWebhook.configured ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`Webhook Sec:  ${st.inboundWebhook.secretConfigured ? "HMAC enabled" : "open"} (safe tools only)`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("", { bg: col.backgroundPanel }),
          painter.paint("Start bot: victorcode gateway start", { fg: col.primary, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "browser" || name === "cdp") {
      const col = c();
      const st = cdpSession.status();
      modal = {
        type: "info",
        title: "Chromium CDP (32-bit Termux)",
        lines: [
          painter.paint(`Connected:  ${st.connected ? "YES" : "NO"}`, { fg: st.connected ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`Local bin:  ${st.chromiumBinary || "not found"}`, { fg: st.chromiumBinary ? col.success : col.textMuted, bg: col.backgroundPanel }),
          painter.paint(`Dialogs:    ${st.pendingDialogs}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("", { bg: col.backgroundPanel }),
          painter.paint("Android Chrome over ADB:", { fg: col.primary, bg: col.backgroundPanel, bold: true }),
          painter.paint("  adb forward tcp:9222 localabstract:chrome_devtools_remote", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("  export BROWSER_CDP_URL=http://127.0.0.1:9222", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("Or local Chromium on Termux:", { fg: col.primary, bg: col.backgroundPanel, bold: true }),
          painter.paint("  pkg install tur-repo && pkg install chromium", { fg: col.text, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "pair" || name === "web") {
      const col = c();
      modal = {
        type: "info",
        title: "Web UI & Phone Pairing",
        lines: [
          painter.paint("Start the offline OC-2 Web UI server:", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("  victorcode serve", { fg: col.primary, bg: col.backgroundPanel, bold: true }),
          painter.paint("", { bg: col.backgroundPanel }),
          painter.paint("Open on this phone:", { fg: col.textMuted, bg: col.backgroundPanel }),
          painter.paint("  http://127.0.0.1:4096", { fg: col.success, bg: col.backgroundPanel }),
          painter.paint("Get LAN pairing URL:", { fg: col.textMuted, bg: col.backgroundPanel }),
          painter.paint("  victorcode pair", { fg: col.primary, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "settings" || name === "config") {
      const col = c();
      modal = {
        type: "info",
        title: "Settings",
        lines: [
          painter.paint(`Theme:        ${themeName} (${themeMode})`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Model:        ${activeModel}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Agent:        ${activeAgent}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Variant:      ${activeVariant}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Thinking:     ${thinkingMode}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Auto-approve: ${currentAuto ? "ON" : "OFF"}`, { fg: currentAuto ? col.warning : col.textMuted, bg: col.backgroundPanel }),
          painter.paint("", { bg: col.backgroundPanel }),
          painter.paint("Run: victorcode config show", { fg: col.textMuted, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "reload") {
      theme = getTheme(themeName, themeMode);
      lastBranch = gitBranch(session?.cwd || process.cwd());
      return setToast("Reloaded theme & workspace state", "success");
    }
    if (name === "debug") {
      const col = c();
      modal = {
        type: "info",
        title: "Debug Info",
        lines: [
          painter.paint(`Version:  ${APP_NAME} v${APP_VERSION}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Node:     ${process.version} (${process.platform}/${process.arch})`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`32-bit:   ${is32Bit()}  Termux: ${isTermux()}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Viewport: ${process.stdout.columns || 80}x${process.stdout.rows || 24}`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Commands: ${SLASH_COMMANDS.length} slash · ${listThemes().length} themes`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`Models:   ${getCatalog().models.length} total`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`CWD:      ${shortDir(session?.cwd || process.cwd())}`, { fg: col.textMuted, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "terminal" || name === "sh") {
      shellMode = true;
      return render();
    }
    if (name === "worktrees" || name === "wt") {
      const col = c();
      let lines = [];
      try {
        const out = execFileSync("git", ["worktree", "list"], { cwd: session?.cwd || process.cwd(), encoding: "utf8", timeout: 2000 });
        lines = out.trim().split("\n").map((l) => painter.paint(l, { fg: col.text, bg: col.backgroundPanel }));
      } catch {
        lines = [painter.paint("Not a git repository or git unavailable", { fg: col.textMuted, bg: col.backgroundPanel })];
      }
      modal = { type: "info", title: "Git Worktrees", lines };
      return render();
    }
    if (name === "plugins") {
      const col = c();
      const mcpSt = mcp ? mcp.status() : [];
      modal = {
        type: "info",
        title: "Plugins & MCP",
        lines: [
          painter.paint("Built-in tool plugins: 16 (0 native addons)", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`MCP servers configured: ${mcpSt.length}`, { fg: col.textMuted, bg: col.backgroundPanel }),
          ...mcpSt.map((s) => painter.paint(`  ${s.connected ? "●" : "○"} ${s.name}`, { fg: s.connected ? col.success : col.textMuted, bg: col.backgroundPanel })),
        ],
      };
      return render();
    }
    if (name === "highlights") {
      const col = c();
      modal = {
        type: "info",
        title: `${APP_NAME} v${APP_VERSION} Highlights`,
        lines: [
          painter.paint("• Pure Node.js ESM — 0 npm deps, 32-bit Termux safe", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("• OpenCode v2.5.1 TUI + mobile Termux portrait layout", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("• OC-2 Browser Web UI (dark/light, diffs, ^K palette)", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint(`• ${SLASH_COMMANDS.length} slash commands + ${listThemes().length} themes`, { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("• ^Xb Mobile Session Info Sheet + soft-wrapped code", { fg: col.text, bg: col.backgroundPanel }),
        ],
      };
      return render();
    }
    if (name === "update" || name === "upgrade") {
      const col = c();
      modal = {
        type: "info",
        title: "Update VictorCode",
        lines: [
          painter.paint("Pull latest from GitHub:", { fg: col.text, bg: col.backgroundPanel }),
          painter.paint("  cd victorcode && git pull origin main", { fg: col.primary, bg: col.backgroundPanel, bold: true }),
        ],
      };
      return render();
    }
    if (name === "restart") {
      return setToast("Quit with ^Xq and run `victorcode -c` to resume", "info");
    }
    if (name === "init") {
      const cwd = session?.cwd || process.cwd();
      const hits = ["AGENTS.md", "CLAUDE.md", "OPENCODE.md", ".victorcode/instructions.md"].filter((f) => fs.existsSync(path.join(cwd, f)));
      return setToast(hits.length ? `Loaded: ${hits.join(", ")}` : "No AGENTS.md found in project root", "info");
    }
    if (name === "btw") {
      if (!arg) return setToast("Usage: /btw <quick note or question>", "info");
      return setToast(`Note: ${truncateWidth(arg, 44)}`, "info");
    }
    if (name === "editor") {
      const editor = process.env.VISUAL || process.env.EDITOR || "vi";
      const tmpFile = path.join(os.tmpdir(), `victorcode-${Date.now()}.md`);
      fs.writeFileSync(tmpFile, input, "utf8");
      process.stdout.write(exitAltScreen());
      spawnSync(editor, [tmpFile], { stdio: "inherit" });
      process.stdout.write(enterAltScreen());
      if (fs.existsSync(tmpFile)) {
        input = fs.readFileSync(tmpFile, "utf8").trimEnd();
        cursor = input.length;
        fs.unlinkSync(tmpFile);
      }
      return render();
    }
    setToast(`Unknown command: /${name} (try /help)`, "warning");
  }

  async function submitPrompt() {
    const raw = input.trim();
    if (!raw || busy) return;
    history.push(raw);
    historyIdx = -1;
    input = "";
    cursor = 0;

    if (shellMode) {
      const s = ensureSession();
      route = "session";
      const r = await executeTool({ name: "shell", args: { command: raw }, ctx: { session: s, store, permissions: { check: async () => ({ allowed: true }) } } });
      s.messages.push({ role: "shell", command: raw, content: r.output, ok: r.ok, timestamp: new Date().toISOString() });
      store.save(s);
      scrollFromBottom = 0;
      return render();
    }

    if (raw.startsWith("/")) {
      await runSlash(raw);
      return render();
    }

    const s = ensureSession();
    s.agent = activeAgent;
    s.model = activeModel;
    route = "session";
    busy = true;
    streamText = "";
    streamReasoning = "";
    liveTools = [];
    scrollFromBottom = 0;
    activeAbort = new AbortController();

    spinnerTimer = setInterval(() => {
      spinnerIdx = (spinnerIdx + 1) % SPINNER_FRAMES.length;
      render();
    }, 80);

    const askPermission = (req) =>
      new Promise((resolve) => {
        modal = {
          type: "permission",
          request: req,
          selected: 0,
          resolve: (decision) => { modal = null; render(); resolve(decision); },
        };
        render();
      });

    const askUser = (q) =>
      new Promise((resolve) => {
        modal = {
          type: "input",
          title: "Question from agent",
          label: q,
          value: "",
          placeholder: "Your answer…",
          onSubmit: (v) => { modal = null; render(); resolve(v); },
        };
        render();
      });

    try {
      await runAgentTurn({
        session: s,
        userPrompt: raw,
        store,
        config,
        auth,
        mcp,
        autoApprove: currentAuto,
        askPermission,
        askUser,
        signal: activeAbort.signal,
        onEvent: (evt) => {
          if (evt.type === "delta") {
            if (evt.kind === "reasoning") streamReasoning += evt.text || "";
            else if (evt.kind === "text") streamText += evt.text || "";
          } else if (evt.type === "tool_start") {
            liveTools.push({ id: evt.id, name: evt.name, args: evt.arguments || {}, output: "", done: false, ok: true });
          } else if (evt.type === "tool_end") {
            const t = liveTools.find((x) => x.id === evt.id);
            if (t) { t.done = true; t.ok = evt.ok; t.output = evt.output || ""; }
          } else if (evt.type === "assistant") {
            streamText = "";
            streamReasoning = "";
            liveTools = [];
          }
          render();
        },
      });
    } catch (err) {
      s.messages.push({ role: "assistant", agent: activeAgent, model: activeModel, content: `Error: ${err.message}`, timestamp: new Date().toISOString() });
      store.save(s);
      setToast(err.message.split("\n")[0], "error");
    } finally {
      clearInterval(spinnerTimer);
      spinnerTimer = null;
      busy = false;
      activeAbort = null;
      streamText = "";
      streamReasoning = "";
      liveTools = [];
      scrollFromBottom = 0;
      render();
    }
  }

  function handleLeader(name) {
    leaderActive = false;
    const map = {
      n: "new",
      l: "sessions",
      m: "models",
      a: "agents",
      t: "themes",
      b: "sidebar",
      s: "status",
      c: "compact",
      u: "undo",
      r: "redo",
      f: "find",
      g: "timeline",
      x: "export",
      e: "editor",
      q: "exit",
    };
    if (map[name]) void runSlash(map[name]).then(render);
    else render();
  }

  let resolveExit;
  const donePromise = new Promise((r) => (resolveExit = r));

  function shutdown() {
    if (disposed) return;
    disposed = true;
    clearInterval(spinnerTimer);
    activeAbort?.abort();
    process.stdout.write(exitAltScreen());
    process.stdin.setRawMode?.(false);
    process.stdin.pause();
    process.stdout.removeListener("resize", onResize);
    process.stdin.removeListener("data", onData);
    resolveExit();
  }

  const onResize = () => render();

  function onData(buf) {
    if (disposed) return;
    const events = parseInputChunk(buf);
    for (const ev of events) {
      if (ev.type === "mouse") {
        if (ev.action === "wheel_up") { scrollFromBottom += 3; render(); }
        else if (ev.action === "wheel_down") { scrollFromBottom = Math.max(0, scrollFromBottom - 3); render(); }
        continue;
      }
      if (ev.type === "paste") {
        if (modal?.type === "input") modal.value += ev.text;
        else if (modal?.type === "select") modal.filter += ev.text.replace(/\r?\n/g, " ");
        else { input = input.slice(0, cursor) + ev.text.replace(/\r?\n/g, " ") + input.slice(cursor); cursor += ev.text.length; }
        render();
        continue;
      }

      const { name, ctrl, shift, alt, char } = ev;

      // Active modal input handling
      if (modal) {
        if (modal.type === "permission") {
          if (name === "left" || name === "up") { modal.selected = (modal.selected + 2) % 3; render(); }
          else if (name === "right" || name === "down") { modal.selected = (modal.selected + 1) % 3; render(); }
          else if (name === "y") modal.resolve("allow");
          else if (name === "a") modal.resolve("always");
          else if (name === "n" || name === "escape") modal.resolve("deny");
          else if (name === "return") modal.resolve(["allow", "always", "deny"][modal.selected]);
          continue;
        }
        if (name === "escape" || (ctrl && name === "c")) {
          modal.onCancel?.();
          modal = null;
          render();
          continue;
        }
        if (modal.type === "info") {
          if (name === "return" || name === "q") { modal = null; render(); }
          continue;
        }
        if (modal.type === "input") {
          if (name === "return") modal.onSubmit(modal.value);
          else if (name === "backspace") { modal.value = modal.value.slice(0, -1); render(); }
          else if (char && !ctrl && !alt) { modal.value += char; render(); }
          continue;
        }
        if (modal.type === "select") {
          const items = modal.getItems(modal.filter);
          if (name === "up" || (ctrl && name === "p")) {
            modal.selected = Math.max(0, modal.selected - 1);
            modal.onMove?.(items[modal.selected]);
            render();
          } else if (name === "down" || (ctrl && name === "n")) {
            modal.selected = Math.min(Math.max(0, items.length - 1), modal.selected + 1);
            modal.onMove?.(items[modal.selected]);
            render();
          } else if (name === "return" && items[modal.selected]) {
            modal.onSelect(items[modal.selected]);
          } else if (ctrl && name === "f" && items[modal.selected] && modal.onFavorite) {
            modal.onFavorite(items[modal.selected]);
          } else if (ctrl && name === "d" && items[modal.selected] && modal.onDelete) {
            modal.onDelete(items[modal.selected]);
          } else if (name === "backspace") {
            modal.filter = modal.filter.slice(0, -1);
            modal.selected = 0;
            render();
          } else if (char && !ctrl && !alt) {
            modal.filter += char;
            modal.selected = 0;
            render();
          }
          continue;
        }
      }

      // Leader chord
      if (leaderActive) {
        if (name === "escape") { leaderActive = false; render(); continue; }
        handleLeader(name);
        continue;
      }

      // Global shortcuts (matching OpenCode packages/tui/src/config/keybind.ts)
      if (ctrl && name === "x") { leaderActive = true; render(); continue; }
      if (ctrl && name === "p") { openCommandPalette(); continue; }
      if (ctrl && name === "o") { openSessionsDialog(); continue; }
      if (ctrl && name === "r") { void runSlash("rename"); continue; }
      if (ctrl && name === "t") { void runSlash("variants"); continue; }
      if (ctrl && name === "l") { render(); continue; }
      if (name === "f2") {
        const cat = getCatalog({ config, auth }).models.map((m) => m.ref);
        const pool = recentModels.length > 1 ? recentModels : cat.slice(0, 10);
        const next = pool[(pool.indexOf(activeModel) + (shift ? pool.length - 1 : 1)) % pool.length];
        activeModel = next;
        if (session) { session.model = activeModel; store.save(session); }
        setToast(`Model: ${activeModel}`, "info");
        continue;
      }
      if (name === "tab" && shift) {
        activeAgent = activeAgent === "build" ? "plan" : "build";
        if (session) { session.agent = activeAgent; store.save(session); }
        setToast(`Agent: ${activeAgent}`, "info");
        continue;
      }
      if (ctrl && name === "c") {
        if (busy) { activeAbort?.abort(); setToast("Interrupted", "warning"); }
        else if (input) { input = ""; cursor = 0; render(); }
        else shutdown();
        continue;
      }
      if (ctrl && name === "d") {
        if (!input) shutdown();
        continue;
      }
      if (name === "escape") {
        if (busy) { activeAbort?.abort(); setToast("Interrupted", "warning"); }
        else if (shellMode) { shellMode = false; render(); }
        else if (findQuery) { findQuery = ""; render(); }
        continue;
      }

      // Scroll keys
      if (name === "pageup") { scrollFromBottom += Math.max(4, Math.floor((process.stdout.rows || 24) / 2)); render(); continue; }
      if (name === "pagedown") { scrollFromBottom = Math.max(0, scrollFromBottom - Math.max(4, Math.floor((process.stdout.rows || 24) / 2))); render(); continue; }
      if (name === "home") { scrollFromBottom = 99999; render(); continue; }
      if (name === "end") { scrollFromBottom = 0; render(); continue; }

      // Autocomplete handling (full scrollable list + pageup/pagedown + arguments support!)
      const ac = getAutocompleteItems();
      if (ac.length) {
        if (name === "up") { acSelected = (acSelected + ac.length - 1) % ac.length; render(); continue; }
        if (name === "down") { acSelected = (acSelected + 1) % ac.length; render(); continue; }
        if (name === "pageup") { acSelected = Math.max(0, acSelected - 10); render(); continue; }
        if (name === "pagedown") { acSelected = Math.min(ac.length - 1, acSelected + 10); render(); continue; }
        if (name === "escape") { input = ""; cursor = 0; acSelected = 0; render(); continue; }
        if (name === "tab") {
          const picked = ac[Math.min(acSelected, ac.length - 1)];
          if (picked.kind === "slash") input = picked.insert;
          else input = input.slice(0, cursor).replace(/@([^\s@]*)$/, `@${picked.insert} `) + input.slice(cursor);
          cursor = input.length;
          acSelected = 0;
          render();
          continue;
        }
        if (name === "return") {
          const picked = ac[Math.min(acSelected, ac.length - 1)];
          if (picked.kind === "slash") {
            input = picked.insert;
            cursor = input.length;
            acSelected = 0;
            if (picked.arguments) {
              render();
              continue;
            }
            void submitPrompt();
            continue;
          }
        }
      }

      // Shell mode toggle with `!` at empty prompt (exact OpenCode behavior!)
      if (!input && char === "!" && !shellMode) {
        shellMode = true;
        render();
        continue;
      }

      // Line editing & prompt history
      if (name === "return") { void submitPrompt(); continue; }
      if (name === "backspace") {
        if (cursor > 0) {
          input = input.slice(0, cursor - 1) + input.slice(cursor);
          cursor--;
        } else if (shellMode) {
          shellMode = false;
        }
        acSelected = 0;
        render();
        continue;
      }
      if (name === "delete") {
        if (cursor < input.length) input = input.slice(0, cursor) + input.slice(cursor + 1);
        render();
        continue;
      }
      if (name === "left" || (ctrl && name === "b")) { cursor = Math.max(0, cursor - 1); render(); continue; }
      if (name === "right" || (ctrl && name === "f")) { cursor = Math.min(input.length, cursor + 1); render(); continue; }
      if (ctrl && name === "a") { cursor = 0; render(); continue; }
      if (ctrl && name === "e") { cursor = input.length; render(); continue; }
      if (ctrl && name === "u") { input = input.slice(cursor); cursor = 0; render(); continue; }
      if (ctrl && name === "k") { input = input.slice(0, cursor); render(); continue; }
      if (ctrl && name === "w") {
        const before = input.slice(0, cursor).replace(/\s+$/, "").replace(/\S+$/, "");
        input = before + input.slice(cursor);
        cursor = before.length;
        render();
        continue;
      }
      if (name === "up" && history.length) {
        historyIdx = historyIdx === -1 ? history.length - 1 : Math.max(0, historyIdx - 1);
        input = history[historyIdx];
        cursor = input.length;
        render();
        continue;
      }
      if (name === "down" && historyIdx !== -1) {
        historyIdx++;
        if (historyIdx >= history.length) { historyIdx = -1; input = ""; }
        else input = history[historyIdx];
        cursor = input.length;
        render();
        continue;
      }
      if (char && !ctrl && !alt) {
        input = input.slice(0, cursor) + char + input.slice(cursor);
        cursor += char.length;
        acSelected = 0;
        render();
      }
    }
  }

  // Enter full-screen alt buffer & start listening
  process.stdout.write(enterAltScreen());
  process.stdin.setRawMode?.(true);
  process.stdin.resume();
  process.stdout.on("resize", onResize);
  process.stdin.on("data", onData);
  process.once("SIGTERM", shutdown);
  render();

  await donePromise;
}

// Inline scrollback fallback matching OpenCode `mini` mode (for --mini or non-TTY pipes)
export async function runMiniTui({ store, config, auth, mcp, initialSession = null, autoApprove = false }) {
  let session =
    initialSession ||
    store.create({ agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: process.cwd() });
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
  console.log(`${APP_NAME} v${APP_VERSION} (mini) · ${session.agent} · ${session.model} · dir: ${path.basename(session.cwd)}`);
  while (true) {
    let line;
    try { line = await new Promise((res) => rl.question(`${session.agent} › `, res)); } catch { break; }
    const prompt = String(line || "").trim();
    if (!prompt) continue;
    if (prompt === "/exit" || prompt === "/quit" || prompt === "/q") break;
    if (prompt === "/undo") { console.log(store.undoLast(session)); continue; }
    if (prompt === "/redo") { console.log(store.redoLast(session)); continue; }
    try {
      await runAgentTurn({
        session,
        userPrompt: prompt,
        store,
        config,
        auth,
        mcp,
        autoApprove: Boolean(autoApprove || config.autoApprove),
        onEvent: (evt) => {
          if (evt.type === "delta" && evt.kind === "text") process.stdout.write(evt.text || "");
          else if (evt.type === "tool_start") process.stdout.write(`\n${toolIcon(evt.name)} ${evt.name} ${JSON.stringify(evt.arguments)}\n`);
        },
      });
      process.stdout.write("\n");
    } catch (e) {
      console.log(`\nError: ${e.message}`);
    }
  }
  rl.close();
}
