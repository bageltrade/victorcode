// Exact OpenCode v2.5.1 InlineTool & BlockTool renderers + pure-JS LCS line diff
// Matches packages/tui/src/routes/session/index.tsx & message-parts.tsx
// Zero dependencies, zero native addons — 100% 32-bit Android Termux safe.

import path from "node:path";
import { visWidth, truncAnsi, wrapAnsi, fillBg, tint } from "./ansi.js";
import { highlightCodeLine, inferLangFromPath } from "./markdown.js";
import { toolIcon, todoMarker, SPINNER_FRAMES } from "./logo.js";

function relPath(fp, cwd) {
  if (!fp) return "";
  const s = String(fp);
  if (!cwd) return s;
  try {
    const r = path.relative(cwd, path.resolve(cwd, s));
    if (!r) return ".";
    return r.startsWith("..") && r.length > s.length ? s : r;
  } catch {
    return s;
  }
}

export function canonicalTool(name = "") {
  const n = String(name).toLowerCase();
  if (n === "bash") return "shell";
  if (n === "task") return "subagent";
  if (n === "apply_patch") return "patch";
  if (n === "todo") return "todowrite";
  return n;
}

/**
 * Pure-JS line diff (LCS capped at 260×260 lines for low RAM on 32-bit Termux).
 * Returns [{ type: "ctx"|"add"|"del", oldLine, newLine, text }]
 */
export function computeDiff(oldText = "", newText = "") {
  const a = String(oldText ?? "").replace(/\r\n/g, "\n").split("\n");
  const b = String(newText ?? "").replace(/\r\n/g, "\n").split("\n");
  if (a.length > 1 && a[a.length - 1] === "" && b.length > 1 && b[b.length - 1] === "") {
    a.pop();
    b.pop();
  }
  if (a.length * b.length > 68000) {
    // Fallback linear diff for huge files (memory-safe on 32-bit Termux)
    const rows = [];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
      if (i < a.length && i < b.length && a[i] === b[i]) rows.push({ type: "ctx", oldLine: i + 1, newLine: i + 1, text: a[i] });
      else {
        if (i < a.length) rows.push({ type: "del", oldLine: i + 1, newLine: null, text: a[i] });
        if (i < b.length) rows.push({ type: "add", oldLine: null, newLine: i + 1, text: b[i] });
      }
    }
    return rows;
  }
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "ctx", oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "del", oldLine: i + 1, newLine: null, text: a[i] });
      i++;
    } else {
      out.push({ type: "add", oldLine: null, newLine: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) { out.push({ type: "del", oldLine: i + 1, newLine: null, text: a[i] }); i++; }
  while (j < n) { out.push({ type: "add", oldLine: null, newLine: j + 1, text: b[j] }); j++; }
  return out;
}

export function diffStats(rows) {
  let added = 0, removed = 0;
  for (const r of rows) {
    if (r.type === "add") added++;
    else if (r.type === "del") removed++;
  }
  return { added, removed };
}

/**
 * Filter diff rows to hunks with `ctxLines` lines of surrounding context.
 */
function buildHunkLines(rows, ctxLines = 2) {
  const keep = new Set();
  rows.forEach((r, idx) => {
    if (r.type !== "ctx") {
      for (let k = Math.max(0, idx - ctxLines); k <= Math.min(rows.length - 1, idx + ctxLines); k++) keep.add(k);
    }
  });
  if (!keep.size) return rows.slice(0, 6);
  const out = [];
  let prev = -2;
  for (const idx of Array.from(keep).sort((x, y) => x - y)) {
    if (idx > prev + 1 && prev >= 0) out.push({ type: "hunk", text: `@@ -${rows[idx].oldLine || 1} +${rows[idx].newLine || 1} @@` });
    out.push(rows[idx]);
    prev = idx;
  }
  return out;
}

function renderUnifiedDiffLines(rows, innerW, filePath, colors, painter, maxRows = 16) {
  const { paint } = painter;
  const lang = inferLangFromPath(filePath);
  const hunked = buildHunkLines(rows, 2);
  const visible = hunked.slice(0, maxRows);
  const maxLn = rows.reduce((mx, r) => Math.max(mx, r.oldLine || 0, r.newLine || 0), 1);
  const lnW = Math.max(2, String(maxLn).length);
  const lines = [];

  for (const r of visible) {
    if (r.type === "hunk") {
      lines.push(fillBg(paint(` ${r.text}`, { fg: colors.diffHunkHeader || colors.info, bg: colors.diffContextBg }), innerW, colors.diffContextBg, painter));
      continue;
    }
    const isAdd = r.type === "add";
    const isDel = r.type === "del";
    const rowBg = isAdd ? colors.diffAddedBg : isDel ? colors.diffRemovedBg : colors.diffContextBg;
    const lnBg = isAdd ? colors.diffAddedLineNumberBg : isDel ? colors.diffRemovedLineNumberBg : colors.diffContextBg;
    const signFg = isAdd ? (colors.diffHighlightAdded || colors.diffAdded) : isDel ? (colors.diffHighlightRemoved || colors.diffRemoved) : colors.diffLineNumber;
    const sign = isAdd ? "+" : isDel ? "-" : " ";
    const lnStr = String(isDel ? (r.oldLine || "") : (r.newLine || r.oldLine || "")).padStart(lnW);
    const codeMax = Math.max(6, innerW - lnW - 5);
    const codeStr = highlightCodeLine(truncAnsi(r.text, codeMax), lang, colors, paint, { bg: rowBg });
    const row =
      paint(` ${lnStr} `, { fg: colors.diffLineNumber || colors.textMuted, bg: lnBg }) +
      paint(`${sign} `, { fg: signFg, bg: rowBg, bold: isAdd || isDel }) +
      codeStr;
    lines.push(fillBg(row, innerW, rowBg, painter));
  }
  if (hunked.length > maxRows) {
    lines.push(fillBg(paint(` … +${hunked.length - maxRows} more diff lines`, { fg: colors.textMuted, bg: colors.backgroundPanel }), innerW, colors.backgroundPanel, painter));
  }
  return lines;
}

/**
 * Render a unified diff text string (e.g. from `patch` or `file_diff` tool) with full OpenCode coloring.
 */
export function renderUnifiedPatch(diffText, innerW, filePath, colors, painter, maxRows = 18) {
  const { paint } = painter;
  const lang = inferLangFromPath(filePath);
  const rawLines = String(diffText ?? "").replace(/\r\n/g, "\n").split("\n").slice(0, maxRows);
  const lines = [];
  for (const l of rawLines) {
    if (l.startsWith("@@")) {
      lines.push(fillBg(paint(` ${truncAnsi(l, innerW - 2)}`, { fg: colors.diffHunkHeader || colors.info, bg: colors.diffContextBg }), innerW, colors.diffContextBg, painter));
    } else if (l.startsWith("+") && !l.startsWith("+++")) {
      const code = highlightCodeLine(truncAnsi(l.slice(1), innerW - 4), lang, colors, paint, { bg: colors.diffAddedBg });
      lines.push(fillBg(paint(" + ", { fg: colors.diffHighlightAdded || colors.diffAdded, bg: colors.diffAddedBg, bold: true }) + code, innerW, colors.diffAddedBg, painter));
    } else if (l.startsWith("-") && !l.startsWith("---")) {
      const code = highlightCodeLine(truncAnsi(l.slice(1), innerW - 4), lang, colors, paint, { bg: colors.diffRemovedBg });
      lines.push(fillBg(paint(" - ", { fg: colors.diffHighlightRemoved || colors.diffRemoved, bg: colors.diffRemovedBg, bold: true }) + code, innerW, colors.diffRemovedBg, painter));
    } else if (l.startsWith("diff ") || l.startsWith("index ") || l.startsWith("---") || l.startsWith("+++")) {
      lines.push(fillBg(paint(` ${truncAnsi(l, innerW - 2)}`, { fg: colors.textMuted, bg: colors.backgroundPanel }), innerW, colors.backgroundPanel, painter));
    } else {
      const body = l.startsWith(" ") ? l.slice(1) : l;
      lines.push(fillBg(paint("   ", { bg: colors.diffContextBg }) + highlightCodeLine(truncAnsi(body, innerW - 4), lang, colors, paint, { bg: colors.diffContextBg }), innerW, colors.diffContextBg, painter));
    }
  }
  return lines;
}

/**
 * OpenCode BlockTool container:
 *   paddingTop=1, paddingBottom=1, paddingLeft=2, paddingRight=2,
 *   backgroundColor=backgroundPanel, left border ┃
 */
export function renderBlockTool({ title, titleMeta = "", bodyLines = [], error = "", borderColor = null, colors, painter, width }) {
  const { paint } = painter;
  const mobile = width < 56;
  const panelBg = colors.backgroundPanel;
  const boxW = Math.max(20, width);
  const sidePad = mobile ? 1 : 2;
  const innerW = Math.max(10, boxW - 1 - sidePad * 2);
  const bar = paint("┃", { fg: borderColor || colors.background });
  const padL = paint(" ".repeat(sidePad), { bg: panelBg });
  const padR = paint(" ".repeat(sidePad), { bg: panelBg });
  const row = (content) => bar + padL + fillBg(content, innerW, panelBg, painter) + padR;
  const out = [];
  if (!mobile) out.push(row(""));
  if (title) {
    const titleStr = paint(truncAnsi(title, innerW - visWidth(titleMeta) - 1), { fg: colors.textMuted, bg: panelBg }) +
      (titleMeta ? paint(` ${titleMeta}`, { fg: colors.textMuted, dim: true, bg: panelBg }) : "");
    out.push(row(titleStr));
    if (!mobile && (bodyLines.length || error)) out.push(row(""));
  }
  for (const bl of bodyLines) {
    out.push(row(bl));
  }
  if (error) {
    for (const el of wrapAnsi(String(error).trim(), innerW)) {
      out.push(row(paint(el, { fg: colors.error, bg: panelBg })));
    }
  }
  if (!mobile) out.push(row(""));
  return out;
}

/**
 * Exact OpenCode InlineToolRow (paddingLeft=3 desktop, paddingLeft=1 mobile Termux).
 */
export function renderInlineTool({ icon, label, statusText = "", failed = false, running = false, spinnerIdx = 0, colors, painter, width }) {
  const { paint } = painter;
  const padLeft = width < 56 ? " " : "   ";
  const maxW = Math.max(12, width - padLeft.length - 2);
  const glyph = running ? SPINNER_FRAMES[spinnerIdx % SPINNER_FRAMES.length] : icon;
  const fg = failed ? colors.error : colors.textMuted;
  const iconCol = failed ? colors.error : running ? colors.primary : colors.textMuted;
  const tail = statusText ? paint(` ${statusText}`, { fg: failed ? colors.error : colors.textMuted, dim: true }) : "";
  const textW = Math.max(6, maxW - visWidth(statusText) - (statusText ? 1 : 0));
  return `${padLeft}${paint(glyph, { fg: iconCol })} ${paint(truncAnsi(label, textW), { fg })}${tail}`;
}

/**
 * Format a single tool call part into exact OpenCode v2.5.1 terminal lines.
 * Supports: read, write, edit, patch, shell/bash, glob, grep, list, todo/todowrite,
 *           webfetch, websearch, subagent/task, file_diff, question, skill, and generic MCP tools.
 */
export function renderToolPart(part, { width, cwd, colors, painter, spinnerIdx = 0 }) {
  const { paint } = painter;
  const name = canonicalTool(part.name || "");
  const args = part.args && typeof part.args === "object" ? part.args : {};
  const running = part.status === "running" || part.pending;
  const failed = part.ok === false;
  const output = String(part.output ?? "").trim();
  const fp = args.filePath || args.path || args.file || "";
  const shortFp = relPath(fp, cwd);
  const innerW = Math.max(12, width - 5);

  if (name === "read") {
    let suffix = "";
    if (args.offset !== undefined || args.limit !== undefined) {
      const s = Number(args.offset) || 1;
      const e = args.limit ? s + Number(args.limit) - 1 : "";
      suffix = `:${s}-${e}`;
    }
    const lineCount = !running && !failed && output ? `${output.split("\n").length} lines` : "";
    return [renderInlineTool({
      icon: toolIcon("read"),
      label: `Read ${shortFp || "file"}${suffix}`,
      statusText: lineCount,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "glob") {
    const matches = !running && !failed && output && !output.startsWith("No files")
      ? output.split("\n").filter(Boolean).length
      : !running && !failed ? 0 : null;
    const mLabel = matches === null ? "" : `(${matches} ${matches === 1 ? "match" : "matches"})`;
    return [renderInlineTool({
      icon: toolIcon("glob"),
      label: `Glob "${args.pattern || "*"}"${args.path ? ` in ${relPath(args.path, cwd)}` : ""}`,
      statusText: mLabel,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "grep") {
    const matches = !running && !failed && output && !output.startsWith("No matches")
      ? output.split("\n").filter(Boolean).length
      : !running && !failed ? 0 : null;
    const mLabel = matches === null ? "" : `(${matches} ${matches === 1 ? "match" : "matches"})`;
    return [renderInlineTool({
      icon: toolIcon("grep"),
      label: `Grep "${args.pattern || ""}"${args.path ? ` in ${relPath(args.path, cwd)}` : ""}`,
      statusText: mLabel,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "list") {
    return [renderInlineTool({
      icon: "→",
      label: `List ${shortFp || "."}`,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "webfetch") {
    return [renderInlineTool({
      icon: toolIcon("webfetch"),
      label: `WebFetch ${args.url || ""}`,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "websearch") {
    return [renderInlineTool({
      icon: toolIcon("websearch"),
      label: `Web Search "${args.query || ""}"`,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "subagent") {
    const agentLabel = args.agent ? `${args.agent[0].toUpperCase()}${args.agent.slice(1)} ` : "";
    return [renderInlineTool({
      icon: running ? "│" : failed ? "✗" : "✓",
      label: `${agentLabel}Subagent — ${args.description || "Task"}`,
      failed,
      running,
      spinnerIdx,
      colors,
      painter,
      width,
    })];
  }

  if (name === "write") {
    if (running || failed) {
      const lines = [renderInlineTool({
        icon: "←",
        label: `Write ${shortFp || "file"}`,
        failed,
        running,
        spinnerIdx,
        colors,
        painter,
        width,
      })];
      if (failed && output) {
        lines.push(`     ${paint(truncAnsi(output.split("\n")[0], width - 8), { fg: colors.error })}`);
      }
      return lines;
    }
    const content = String(args.content ?? "");
    const rawLines = content.replace(/\r\n/g, "\n").split("\n");
    const lang = inferLangFromPath(fp);
    const numW = Math.max(2, String(rawLines.length).length);
    const maxPreview = 10;
    const body = rawLines.slice(0, maxPreview).map((line, i) => {
      const ln = paint(String(i + 1).padStart(numW) + " ", { fg: colors.diffLineNumber || colors.textMuted, bg: colors.backgroundPanel });
      const code = highlightCodeLine(truncAnsi(line, innerW - numW - 2), lang, colors, paint, { bg: colors.backgroundPanel });
      return ln + code;
    });
    if (rawLines.length > maxPreview) {
      body.push(paint(`… +${rawLines.length - maxPreview} more lines`, { fg: colors.textMuted, dim: true, bg: colors.backgroundPanel }));
    }
    return renderBlockTool({
      title: `# Wrote ${shortFp}`,
      titleMeta: `(${rawLines.length} lines)`,
      bodyLines: body,
      colors,
      painter,
      width,
    });
  }

  if (name === "edit") {
    if (running) {
      return renderBlockTool({ title: `← Edit ${shortFp || "file"}`, colors, painter, width });
    }
    if (failed) {
      return renderBlockTool({ title: `← Edit ${shortFp || "file"}`, error: output || "Edit failed", colors, painter, width });
    }
    const oldStr = String(args.oldString ?? args.old_string ?? "");
    const newStr = String(args.newString ?? args.new_string ?? "");
    const rows = computeDiff(oldStr, newStr);
    const st = diffStats(rows);
    const meta = paint(`+${st.added}`, { fg: colors.diffAdded, bg: colors.backgroundPanel }) +
      paint(" ", { bg: colors.backgroundPanel }) +
      paint(`-${st.removed}`, { fg: colors.diffRemoved, bg: colors.backgroundPanel });
    const body = renderUnifiedDiffLines(rows, innerW, fp, colors, painter, 16);
    return renderBlockTool({
      title: `← Edit ${shortFp}`,
      titleMeta: `(${meta}${paint(")", { fg: colors.textMuted, dim: true, bg: colors.backgroundPanel })}`,
      bodyLines: body,
      colors,
      painter,
      width,
    });
  }

  if (name === "patch" || name === "file_diff") {
    const patchBody = name === "patch" ? String(args.patchText || args.patch || output) : output;
    const body = renderUnifiedPatch(patchBody, innerW, fp, colors, painter, 18);
    return renderBlockTool({
      title: name === "patch" ? `← Patch ${shortFp || "files"}` : "# Diff",
      bodyLines: body,
      error: failed ? output : "",
      colors,
      painter,
      width,
    });
  }

  if (name === "shell") {
    const cmd = String(args.command || "").trim();
    const cmdLine = running
      ? `${paint(SPINNER_FRAMES[spinnerIdx % SPINNER_FRAMES.length], { fg: colors.primary, bg: colors.backgroundPanel })} ${paint(truncAnsi(cmd, innerW - 3), { fg: colors.text, bg: colors.backgroundPanel })}`
      : paint(`$ ${truncAnsi(cmd, innerW - 3)}`, { fg: colors.text, bg: colors.backgroundPanel });
    const body = [cmdLine];
    if (!running && output) {
      const outLines = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").split("\n");
      const maxOut = 10;
      for (const l of outLines.slice(0, maxOut)) {
        body.push(paint(truncAnsi(l, innerW), { fg: failed ? colors.error : colors.textMuted, bg: colors.backgroundPanel }));
      }
      if (outLines.length > maxOut) {
        body.push(paint(`… +${outLines.length - maxOut} more lines`, { fg: colors.textMuted, dim: true, bg: colors.backgroundPanel }));
      }
    }
    return renderBlockTool({
      title: "",
      bodyLines: body,
      error: failed && !output ? "Command failed" : "",
      colors,
      painter,
      width,
    });
  }

  if (name === "todowrite") {
    const list = Array.isArray(args.todos) ? args.todos : Array.isArray(part.todos) ? part.todos : [];
    if (!list.length) {
      return [renderInlineTool({
        icon: "⚙",
        label: failed ? "Todo update failed" : "Cleared todos",
        failed,
        running,
        spinnerIdx,
        colors,
        painter,
        width,
      })];
    }
    const body = list.map((t) => {
      const st = t.status || "pending";
      const fg = st === "in_progress" ? colors.warning : st === "cancelled" ? tint(colors.backgroundPanel, colors.textMuted, 0.5) : colors.textMuted;
      return paint(`${todoMarker(st)} `, { fg, bg: colors.backgroundPanel }) +
        paint(truncAnsi(t.content || t.text || "", innerW - 5), { fg, strike: st === "cancelled", bg: colors.backgroundPanel });
    });
    return renderBlockTool({ title: "# Todos", bodyLines: body, colors, painter, width });
  }

  // Generic / MCP fallback
  const argPreview = Object.keys(args).length ? ` ${Object.entries(args).slice(0, 2).map(([k, v]) => `${k}=${typeof v === "string" ? v.slice(0, 24) : JSON.stringify(v)}`).join(", ")}` : "";
  return [renderInlineTool({
    icon: failed ? "✗" : toolIcon(part.name),
    label: `${part.name}${argPreview}`,
    statusText: !running && output ? output.split("\n")[0].slice(0, 28) : "",
    failed,
    running,
    spinnerIdx,
    colors,
    painter,
    width,
  })];
}
