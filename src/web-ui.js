// Self-contained OpenCode v2.5.1 exact-parity Browser UI for VictorCode
// Zero external CDNs, zero npm deps, zero build step — works 100% offline on 32-bit Android Termux phones.
// Styled directly from OpenCode packages/ui/src/styles/ (OC-2 flat monochrome neutral chrome,
// dock-surface composer shell + tray, collapsible tool rows, diff-changes badges, dialog-v2 palette,
// and live switching across all 36 themes x 50 semantic tokens in dark & light modes).

export function renderWebUiHtml({ appName = "VictorCode", version = "1.0.0" } = {}) {
  return `<!doctype html>
<html lang="en" data-mode="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${appName} — AI Coding Agent</title>
<style>
  :root {
    color-scheme: dark;
    /* OpenCode OC-2 core tokens (default dark, overridden live by /api/theme/:name?mode=...) */
    --bg: #101010;
    --bg-deep: #0b0b0b;
    --bg-rail: #121212;
    --panel: #141414;
    --el: #1c1c1c;
    --el-hover: #242424;
    --dock: #191919;
    --tray: #121212;
    --text: rgba(255, 255, 255, 0.92);
    --text-body: rgba(255, 255, 255, 0.72);
    --muted: rgba(255, 255, 255, 0.46);
    --faint: rgba(255, 255, 255, 0.30);
    --border: rgba(255, 255, 255, 0.09);
    --border-strong: rgba(255, 255, 255, 0.16);
    --border-focus: rgba(255, 255, 255, 0.34);
    --primary: #7699fe;
    --secondary: #a383e2;
    --accent: #fab283;
    --success: #7fd88f;
    --warning: #f5a742;
    --error: #ef6c6c;
    --info: #56b6c2;
    --btn-contrast-bg: #ededed;
    --btn-contrast-fg: #101010;
    --diff-add: #9bcd97;
    --diff-del: #faa494;
    --diff-add-bg: #1a2919;
    --diff-del-bg: #3b1714;
    --diff-add-ln: #142213;
    --diff-del-ln: #2e110f;
    --syn-kw: #9d7cd8;
    --syn-fn: #fab283;
    --syn-str: #7fd88f;
    --syn-num: #f5a742;
    --syn-com: #787878;
    --syn-var: #e06c75;
    --syn-type: #e5c07b;
    --syn-op: #56b6c2;
    --md-head: #9d7cd8;
    --md-code: #7fd88f;
    --md-link: #56b6c2;
    --font-sans: "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    --font-mono: "OpenMono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    --elev-dock: 0 0 0 1px var(--border-strong), 0 4px 14px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.22);
    --elev-dialog: 0 0 0 1px var(--border-strong), 0 24px 64px rgba(0, 0, 0, 0.55), 0 8px 20px rgba(0, 0, 0, 0.35);
    --radius-sm: 6px;
    --radius-md: 8px;
    --radius-lg: 12px;
  }
  [data-mode="light"] {
    color-scheme: light;
    --btn-contrast-bg: #171717;
    --btn-contrast-fg: #fafafa;
    --elev-dock: 0 0 0 1px var(--border-strong), 0 2px 8px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.04);
    --elev-dialog: 0 0 0 1px var(--border-strong), 0 20px 48px rgba(0, 0, 0, 0.14), 0 4px 12px rgba(0, 0, 0, 0.08);
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    height: 100%;
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    font-size: 13.5px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  button, select, input, textarea { font-family: inherit; font-size: inherit; color: inherit; }
  button { cursor: pointer; background: transparent; border: none; }
  button:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 1px;
  }
  select option, select optgroup { background: var(--panel); color: var(--text); }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; border: 2px solid transparent; background-clip: content-box; }
  ::-webkit-scrollbar-thumb:hover { background: var(--muted); border: 2px solid transparent; background-clip: content-box; }

  /* 3-pane OpenCode shell: left rail | main workspace | right review/inspector */
  .shell {
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr) 316px;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
    background: var(--bg);
  }
  .shell.rail-closed { grid-template-columns: 0px minmax(0, 1fr) 316px; }
  .shell.insp-closed { grid-template-columns: 260px minmax(0, 1fr) 0px; }
  .shell.rail-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr) 0px; }

  /* ── LEFT SESSION RAIL ── */
  .rail {
    background: var(--bg-rail);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .rail-head {
    height: 46px;
    padding: 0 12px 0 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    user-select: none;
  }
  .brand svg { width: 15px; height: 19px; flex-shrink: 0; }
  .brand-name { font-weight: 640; font-size: 13.5px; letter-spacing: -0.015em; color: var(--text); }
  .brand-ver { font-size: 11px; color: var(--faint); font-family: var(--font-mono); }
  .rail-actions { padding: 4px 10px 8px; display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; }
  .new-ses-btn {
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--radius-md);
    background: var(--el);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 530;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    transition: background 0.12s, border-color 0.12s;
  }
  .new-ses-btn:hover { background: var(--el-hover); border-color: var(--border-strong); }
  .kbd {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--muted);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
    line-height: 1.3;
  }
  .rail-search {
    width: 100%;
    height: 30px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 12px;
    outline: none;
  }
  .rail-search::placeholder { color: var(--faint); }
  .rail-search:focus { border-color: var(--border-focus); }
  .ses-list { flex: 1; overflow-y: auto; padding: 4px 8px 12px; min-height: 0; }
  .ses-group-label {
    font-size: 10.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--faint);
    padding: 8px 8px 4px;
  }
  .ses-row {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--radius-sm);
    margin-bottom: 1px;
    border: 1px solid transparent;
    transition: background 0.1s;
  }
  .ses-row:hover { background: var(--el); }
  .ses-row.active { background: var(--el); border-color: var(--border-strong); }
  .ses-row-btn {
    flex: 1;
    min-width: 0;
    text-align: left;
    padding: 7px 8px;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .ses-title {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-body);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ses-row.active .ses-title { color: var(--text); font-weight: 560; }
  .ses-sub {
    font-size: 11px;
    color: var(--faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-family: var(--font-mono);
  }
  .ses-row-acts {
    display: none;
    align-items: center;
    gap: 1px;
    padding-right: 4px;
    flex-shrink: 0;
  }
  .ses-row:hover .ses-row-acts, .ses-row.active .ses-row-acts { display: flex; }
  .mini-act {
    width: 22px;
    height: 22px;
    border-radius: 4px;
    color: var(--muted);
    display: grid;
    place-items: center;
    font-size: 11.5px;
  }
  .mini-act:hover { background: var(--bg); color: var(--text); }
  .mini-act.danger:hover { color: var(--error); }

  .rail-foot {
    padding: 10px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 7px;
    background: var(--bg-rail);
    flex-shrink: 0;
  }
  .foot-row { display: flex; align-items: center; gap: 6px; }
  .theme-sel {
    flex: 1;
    height: 28px;
    padding: 0 7px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-body);
    font-size: 11.5px;
    outline: none;
  }
  .theme-sel:focus { border-color: var(--border-focus); }
  .icon-btn {
    height: 28px;
    min-width: 28px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    background: transparent;
    border: 1px solid transparent;
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    white-space: nowrap;
    transition: background 0.12s, color 0.12s, border-color 0.12s;
  }
  .icon-btn:hover { background: var(--el); color: var(--text); }
  .icon-btn.bordered { border-color: var(--border); background: var(--bg); }
  .icon-btn.active { background: var(--el); color: var(--text); border-color: var(--border-strong); }
  .icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }

  /* ── CENTER WORKSPACE ── */
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
    position: relative;
  }
  .topbar {
    height: 46px;
    padding: 0 12px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    background: var(--bg);
  }
  .top-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
  .top-title {
    font-size: 13px;
    font-weight: 560;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 3px 6px;
    border-radius: 5px;
    cursor: pointer;
    max-width: 340px;
  }
  .top-title:hover { background: var(--el); }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--success);
    flex-shrink: 0;
  }
  .status-dot.busy { background: var(--warning); animation: pulse 1.1s infinite ease-in-out; }
  .status-dot.off { background: var(--error); }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  .top-right { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .diff-badge {
    font-family: var(--font-mono);
    font-size: 11px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--panel);
  }
  .diff-add-txt { color: var(--diff-add); }
  .diff-del-txt { color: var(--diff-del); }

  /* Scroll transcript */
  .transcript {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .home-view {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 28px 20px 44px;
    gap: 18px;
  }
  .home-brand {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    user-select: none;
  }
  .home-brand svg { width: 42px; height: 52px; }
  .home-wordmark {
    font-size: 20px;
    font-weight: 660;
    letter-spacing: -0.025em;
    color: var(--text);
  }
  .home-sub {
    font-size: 12.5px;
    color: var(--muted);
    text-align: center;
    max-width: 460px;
  }
  .home-dock-wrap { width: 100%; max-width: 680px; }
  .home-hints {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    max-width: 680px;
  }
  .hint-chip {
    padding: 6px 11px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--panel);
    color: var(--text-body);
    font-size: 12px;
    transition: border-color 0.12s, background 0.12s, color 0.12s;
  }
  .hint-chip:hover { border-color: var(--border-strong); background: var(--el); color: var(--text); }

  .chat-col {
    width: 100%;
    max-width: 780px;
    margin: 0 auto;
    padding: 20px 20px 28px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  /* Exact OpenCode UserMessage card: left accent bar on raised surface */
  .user-msg {
    background: var(--panel);
    border: 1px solid var(--border);
    border-left: 2.5px solid var(--primary);
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
    padding: 11px 15px;
    color: var(--text);
    font-size: 14px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .user-msg.agent-plan { border-left-color: var(--secondary); }
  .user-msg.agent-explore { border-left-color: var(--info); }
  .user-msg.agent-general { border-left-color: var(--accent); }

  /* Exact OpenCode Assistant turn flow (no heavy bubble!) */
  .asst-turn { display: flex; flex-direction: column; gap: 10px; padding-left: 2px; }
  .asst-footer {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--muted);
    font-family: var(--font-mono);
    padding-top: 2px;
  }
  .agent-tag { font-weight: 600; color: var(--primary); }
  .agent-tag.plan { color: var(--secondary); }
  .agent-tag.explore { color: var(--info); }

  /* Collapsible Thought (matches OpenCode collapsible.css + message-parts.tsx) */
  details.thought {
    border-left: 2px solid var(--border-strong);
    padding-left: 12px;
    margin: 0;
  }
  details.thought > summary {
    list-style: none;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--warning);
    opacity: 0.85;
    user-select: none;
    font-weight: 500;
  }
  details.thought > summary::-webkit-details-marker { display: none; }
  details.thought > summary::before {
    content: "▸";
    display: inline-block;
    font-size: 10px;
    transition: transform 0.14s ease;
    color: var(--muted);
  }
  details.thought[open] > summary::before { transform: rotate(90deg); }
  .thought-body {
    margin-top: 6px;
    font-size: 12.5px;
    color: var(--muted);
    font-style: italic;
    line-height: 1.55;
  }

  /* Collapsible Tool Calls (exact OpenCode InlineTool & BlockTool styles) */
  details.tool-block {
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--panel);
    overflow: hidden;
  }
  details.tool-block > summary {
    list-style: none;
    cursor: pointer;
    min-height: 32px;
    padding: 5px 11px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 12.5px;
    font-family: var(--font-mono);
    color: var(--text-body);
    user-select: none;
    transition: background 0.1s;
  }
  details.tool-block > summary:hover { background: var(--el); }
  details.tool-block > summary::-webkit-details-marker { display: none; }
  .tool-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
  .tool-glyph { color: var(--muted); width: 14px; text-align: center; flex-shrink: 0; }
  .tool-glyph.ok { color: var(--success); }
  .tool-glyph.err { color: var(--error); }
  .tool-label { color: var(--text); font-weight: 540; flex-shrink: 0; }
  .tool-path { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tool-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; font-size: 11px; color: var(--faint); }
  .tool-chev { transition: transform 0.14s ease; font-size: 10px; }
  details.tool-block[open] .tool-chev { transform: rotate(90deg); }
  .tool-content {
    border-top: 1px solid var(--border);
    background: var(--bg-deep);
    overflow-x: auto;
    max-height: 360px;
    overflow-y: auto;
  }
  .tool-pre {
    margin: 0;
    padding: 10px 12px;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-body);
    white-space: pre;
  }
  .diff-table { width: 100%; border-collapse: collapse; font-family: var(--font-mono); font-size: 12px; line-height: 1.48; }
  .diff-row td { padding: 0 8px; white-space: pre; vertical-align: top; }
  .diff-ln { width: 42px; text-align: right; color: var(--faint); user-select: none; padding-right: 10px !important; border-right: 1px solid var(--border); }
  .diff-sign { width: 20px; text-align: center; user-select: none; font-weight: 700; }
  .diff-row.add { background: var(--diff-add-bg); }
  .diff-row.add .diff-ln { background: var(--diff-add-ln); color: var(--diff-add); }
  .diff-row.add .diff-sign { color: var(--diff-add); }
  .diff-row.del { background: var(--diff-del-bg); }
  .diff-row.del .diff-ln { background: var(--diff-del-ln); color: var(--diff-del); }
  .diff-row.del .diff-sign { color: var(--diff-del); }
  .diff-row.ctx .diff-code { color: var(--text-body); }
  .todo-box { padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; font-family: var(--font-mono); font-size: 12px; }
  .todo-item { display: flex; align-items: flex-start; gap: 8px; color: var(--text-body); }
  .todo-item.in_progress { color: var(--warning); }
  .todo-item.cancelled { color: var(--faint); text-decoration: line-through; }
  .todo-mark { flex-shrink: 0; font-weight: 600; }

  /* Rendered Markdown prose (OpenCode markdown palette) */
  .md { color: var(--text-body); font-size: 14px; line-height: 1.62; word-break: break-word; }
  .md > *:first-child { margin-top: 0; }
  .md > *:last-child { margin-bottom: 0; }
  .md h1, .md h2, .md h3, .md h4 { color: var(--md-head); font-weight: 650; letter-spacing: -0.015em; margin: 14px 0 6px; line-height: 1.3; }
  .md h1 { font-size: 18px; }
  .md h2 { font-size: 15.5px; }
  .md h3 { font-size: 14px; }
  .md p { margin: 8px 0; }
  .md ul, .md ol { margin: 6px 0; padding-left: 22px; }
  .md li { margin: 3px 0; }
  .md blockquote { margin: 8px 0; padding: 2px 12px; border-left: 2.5px solid var(--accent); color: var(--muted); font-style: italic; }
  .md hr { border: none; border-top: 1px solid var(--border); margin: 14px 0; }
  .md a { color: var(--md-link); text-decoration: underline; text-underline-offset: 2px; }
  .md strong { color: var(--text); font-weight: 640; }
  .md code.inline {
    font-family: var(--font-mono);
    font-size: 12.2px;
    color: var(--md-code);
    background: var(--el);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }
  .code-wrap {
    margin: 10px 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-deep);
  }
  .code-head {
    height: 30px;
    padding: 0 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--muted);
  }
  .copy-btn {
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--muted);
    font-size: 10.5px;
    font-family: var(--font-sans);
  }
  .copy-btn:hover { color: var(--text); border-color: var(--border-strong); }
  .code-wrap pre {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    font-family: var(--font-mono);
    font-size: 12.2px;
    line-height: 1.5;
  }
  .code-ln { display: inline-block; min-width: 24px; padding-right: 12px; color: var(--faint); text-align: right; user-select: none; }
  .tok-kw { color: var(--syn-kw); }
  .tok-fn { color: var(--syn-fn); }
  .tok-str { color: var(--syn-str); }
  .tok-num { color: var(--syn-num); }
  .tok-com { color: var(--syn-com); font-style: italic; }
  .tok-var { color: var(--syn-var); }
  .tok-type { color: var(--syn-type); }
  .tok-op { color: var(--syn-op); }
  .md table {
    width: 100%;
    border-collapse: collapse;
    margin: 10px 0;
    font-size: 12.5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .md th, .md td { padding: 6px 10px; border: 1px solid var(--border); text-align: left; }
  .md th { background: var(--panel); color: var(--text); font-weight: 600; }

  /* Permission banner */
  .perm-bar {
    margin: 0 auto 10px;
    width: calc(100% - 32px);
    max-width: 780px;
    padding: 11px 14px;
    border-radius: var(--radius-lg);
    background: var(--panel);
    border: 1px solid var(--warning);
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .perm-bar.show { display: flex; }
  .perm-btns { display: flex; gap: 6px; }
  .btn-ok { background: var(--success); color: #052e16; border-radius: 6px; padding: 5px 11px; font-weight: 650; font-size: 12px; }
  .btn-alw { background: var(--el); color: var(--text); border: 1px solid var(--border-strong); border-radius: 6px; padding: 5px 10px; font-weight: 560; font-size: 12px; }
  .btn-no { background: transparent; color: var(--error); border: 1px solid var(--error); border-radius: 6px; padding: 5px 10px; font-weight: 560; font-size: 12px; }

  /* ── EXACT OPENCODE DOCK-SURFACE COMPOSER + ATTACHED TRAY ── */
  .dock-area {
    padding: 4px 16px 14px;
    background: var(--bg);
    flex-shrink: 0;
  }
  .dock-wrap { max-width: 780px; margin: 0 auto; position: relative; }
  .dock-shell {
    position: relative;
    z-index: 2;
    background: var(--dock);
    border-radius: var(--radius-lg);
    box-shadow: var(--elev-dock);
    padding: 10px 12px 9px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: box-shadow 0.14s;
  }
  .dock-shell:focus-within {
    box-shadow: 0 0 0 1px var(--border-focus), 0 6px 20px rgba(0, 0, 0, 0.30);
  }
  .dock-input {
    width: 100%;
    min-height: 34px;
    max-height: 168px;
    resize: none;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 13.8px;
    line-height: 1.48;
    outline: none;
    padding: 2px 2px;
  }
  .dock-input::placeholder { color: var(--faint); }
  .dock-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .dock-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
  .dock-pill {
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    background: var(--el);
    border: 1px solid var(--border);
    color: var(--text-body);
    font-size: 11.8px;
    font-weight: 520;
    outline: none;
    max-width: 240px;
  }
  .dock-pill:hover { border-color: var(--border-strong); color: var(--text); }
  .dock-pill.agent { color: var(--primary); font-weight: 600; }
  .dock-send {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: var(--btn-contrast-bg);
    color: var(--btn-contrast-fg);
    display: grid;
    place-items: center;
    font-size: 14px;
    font-weight: 700;
    transition: opacity 0.12s, transform 0.1s;
    flex-shrink: 0;
  }
  .dock-send:hover { opacity: 0.9; }
  .dock-send:active { transform: scale(0.95); }
  .dock-send:disabled { opacity: 0.35; cursor: not-allowed; }
  .dock-tray {
    position: relative;
    z-index: 1;
    margin-top: -10px;
    padding: 15px 14px 6px;
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    background: var(--tray);
    border: 1px solid var(--border);
    border-top: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 11px;
    color: var(--faint);
    font-family: var(--font-mono);
    flex-wrap: wrap;
  }

  /* ── RIGHT INSPECTOR / REVIEW PANEL ── */
  .inspector {
    background: var(--bg-rail);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .insp-tabs {
    height: 46px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .insp-tab {
    height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 520;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .insp-tab:hover { color: var(--text); background: var(--el); }
  .insp-tab.active { color: var(--text); background: var(--el); }
  .insp-count { font-family: var(--font-mono); font-size: 10.5px; color: var(--faint); }
  .insp-body { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 16px; min-height: 0; }
  .insp-sec-title {
    font-size: 11px;
    font-weight: 620;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
    margin-bottom: 8px;
  }
  .kv-list { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
  .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .kv .k { color: var(--muted); }
  .kv .v { color: var(--text); font-family: var(--font-mono); font-size: 12px; }
  .mod-file-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 11.8px;
    margin-bottom: 5px;
  }
  .mod-file-name { color: var(--text-body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .mcp-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; padding: 4px 0; }
  .mcp-dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; margin-right: 6px; }
  .start-card {
    background: var(--el);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    font-size: 12px;
    color: var(--muted);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .start-card b { color: var(--text); font-size: 12.5px; display: flex; justify-content: space-between; align-items: center; }

  /* ── COMMAND PALETTE (dialog-v2 exact styling: 480px, 12px radius) ── */
  .modal-scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.56);
    z-index: 80;
    display: none;
    align-items: flex-start;
    justify-content: center;
    padding-top: min(14vh, 110px);
    padding-left: 16px;
    padding-right: 16px;
  }
  .modal-scrim.open { display: flex; }
  .palette {
    width: min(100%, 500px);
    max-height: min(72vh, 420px);
    background: var(--panel);
    border-radius: var(--radius-lg);
    box-shadow: var(--elev-dialog);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pal-input {
    width: 100%;
    height: 46px;
    padding: 0 16px;
    border: none;
    border-bottom: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    font-size: 14px;
    outline: none;
  }
  .pal-input::placeholder { color: var(--faint); }
  .pal-list { flex: 1; overflow-y: auto; padding: 6px; }
  .pal-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    color: var(--text-body);
    text-align: left;
  }
  .pal-item:hover, .pal-item.sel { background: var(--el); color: var(--text); }
  .pal-cat { font-size: 10.5px; color: var(--faint); font-family: var(--font-mono); }

  /* ── DRAWERS FOR TABLET & PHONE ── */
  .scrim { display: none; }
  @media (max-width: 1120px) {
    .shell, .shell.insp-closed { grid-template-columns: 248px minmax(0, 1fr); }
    .shell.rail-closed, .shell.rail-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr); }
    .inspector {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(88vw, 320px);
      z-index: 60;
      transform: translateX(100%);
      transition: transform 0.2s ease;
    }
    .inspector.drawer-open { transform: translateX(0); box-shadow: var(--elev-dialog); }
    .scrim.open { display: block; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.52); z-index: 50; }
  }
  @media (max-width: 800px) {
    .shell, .shell.rail-closed, .shell.insp-closed, .shell.rail-closed.insp-closed { grid-template-columns: minmax(0, 1fr); }
    .rail {
      position: fixed;
      top: 0;
      left: 0;
      bottom: 0;
      width: min(86vw, 276px);
      z-index: 60;
      transform: translateX(-100%);
      transition: transform 0.2s ease;
    }
    .rail.drawer-open { transform: translateX(0); box-shadow: var(--elev-dialog); }
    .top-title { max-width: 145px; }
    .chat-col { padding: 14px 12px 22px; }
    .dock-area { padding: 4px 10px 10px; }
    .hide-sm { display: none !important; }
    .dock-pill { max-width: 165px; }
  }
</style>
</head>
<body>
<div class="scrim" id="scrim"></div>
<div class="shell" id="shell">
  <!-- ── LEFT SESSION RAIL ── -->
  <aside class="rail" id="rail">
    <div class="rail-head">
      <div class="brand">
        <svg viewBox="0 0 16 20" fill="none" aria-hidden="true">
          <path d="M12 16H4V8H12V16Z" fill="var(--muted)" opacity="0.45"/>
          <path d="M12 4H4V16H12V4ZM16 20H0V0H16V20Z" fill="var(--text)"/>
        </svg>
        <span class="brand-name">${appName}</span>
        <span class="brand-ver">v${version}</span>
      </div>
      <button class="icon-btn" id="cmdBtnRail" title="Command Palette (Ctrl+K)">⌘K</button>
    </div>
    <div class="rail-actions">
      <button class="new-ses-btn" id="newBtn">
        <span>+ New session</span>
        <span class="kbd">Ctrl+N</span>
      </button>
      <input class="rail-search" id="searchInput" placeholder="Search sessions…" autocomplete="off">
    </div>
    <div class="ses-list" id="sesList"></div>
    <div class="rail-foot">
      <div class="foot-row">
        <select class="theme-sel" id="themeSelect" title="36 themes (OpenCode v2 + VictorCode)"></select>
        <button class="icon-btn bordered" id="modeBtn" title="Toggle Dark / Light mode">◐</button>
      </div>
      <div class="foot-row" style="justify-content:space-between;font-size:11px;color:var(--faint);padding:0 2px">
        <span id="archLabel">32-bit safe · 0 deps</span>
        <span id="modelCountLabel"></span>
      </div>
    </div>
  </aside>

  <!-- ── CENTER WORKSPACE ── -->
  <main class="main">
    <header class="topbar">
      <div class="top-left">
        <button class="icon-btn" id="railToggle" title="Toggle sidebar">☰</button>
        <span class="status-dot" id="statusDot" title="Server status"></span>
        <span class="top-title" id="topTitle" title="Click to rename session">New session</span>
        <span class="diff-badge" id="topDiff" style="display:none"><span class="diff-add-txt" id="topDiffAdd">+0</span><span class="diff-del-txt" id="topDiffDel">-0</span></span>
      </div>
      <div class="top-right">
        <button class="icon-btn hide-sm" id="undoBtn" title="Undo last file edit">Undo</button>
        <button class="icon-btn hide-sm" id="redoBtn" title="Redo undone file edit">Redo</button>
        <button class="icon-btn hide-sm" id="exportBtn" title="Export Markdown">Export</button>
        <button class="icon-btn bordered" id="cmdBtn" title="Command palette (Ctrl+K)">Commands <span class="kbd hide-sm">Ctrl+K</span></button>
        <button class="icon-btn" id="inspToggle" title="Toggle Review & Inspector panel">◧</button>
      </div>
    </header>

    <div class="transcript" id="transcript">
      <div class="home-view" id="homeView">
        <div class="home-brand">
          <svg viewBox="0 0 80 100" fill="none" aria-hidden="true">
            <path d="M60 80H20V40H60V80Z" fill="var(--muted)" opacity="0.45"/>
            <path d="M60 20H20V80H60V20ZM80 100H0V0H80V100Z" fill="var(--text)"/>
          </svg>
          <div class="home-wordmark">${appName}</div>
          <div class="home-sub">Zero-dependency AI coding agent built for 32-bit Android Termux, Linux, macOS, and Windows — 36 OpenCode themes &amp; 80+ free/local models.</div>
        </div>
        <div class="home-dock-wrap" id="homeDockSlot"></div>
        <div class="home-hints">
          <button class="hint-chip" data-prompt="Summarize the architecture and key files of this project.">What is the tech stack of this project?</button>
          <button class="hint-chip" data-prompt="Find TODO comments and suggest quick improvements.">Fix a TODO in the codebase</button>
          <button class="hint-chip" data-prompt="Run the test suite and fix any failing tests.">Fix broken tests</button>
        </div>
      </div>
      <div class="chat-col" id="chatCol" style="display:none"></div>
    </div>

    <div class="perm-bar" id="permBar">
      <div>
        <div style="font-weight:620;font-size:12.5px;color:var(--warning)" id="permTitle">Permission required</div>
        <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--muted)" id="permDetail"></div>
      </div>
      <div class="perm-btns">
        <button class="btn-ok" id="permAllow">Allow once</button>
        <button class="btn-alw" id="permAlways">Always allow</button>
        <button class="btn-no" id="permDeny">Deny</button>
      </div>
    </div>

    <div class="dock-area" id="bottomDockArea" style="display:none">
      <div class="dock-wrap" id="bottomDockSlot"></div>
    </div>
  </main>

  <!-- ── RIGHT INSPECTOR / REVIEW PANEL ── -->
  <aside class="inspector" id="inspector">
    <div class="insp-tabs">
      <button class="insp-tab active" data-tab="overview">Overview</button>
      <button class="insp-tab" data-tab="changes">Changes <span class="insp-count" id="changesCount"></span></button>
      <button class="insp-tab" data-tab="todos">Todos <span class="insp-count" id="todosCount"></span></button>
    </div>
    <div class="insp-body" id="inspBody"></div>
  </aside>
</div>

<!-- Single reusable OpenCode dock-surface composer (moves smoothly between Home & Session!) -->
<template id="composerTpl">
  <div id="dockContainer">
    <div class="dock-shell" data-dock-surface="shell">
      <textarea class="dock-input" id="promptInput" rows="1" placeholder="Ask anything…"></textarea>
      <div class="dock-controls">
        <div class="dock-left">
          <select class="dock-pill agent" id="agentSelect" title="Agent"></select>
          <select class="dock-pill" id="modelSelect" title="Model (Free, NVIDIA, BYOK, Local)"></select>
        </div>
        <button class="dock-send" id="sendBtn" title="Send (Enter)">↑</button>
      </div>
    </div>
    <div class="dock-tray" data-dock-surface="tray">
      <span id="trayLeft">Ready</span>
      <span id="trayRight">Enter send · Ctrl+K commands</span>
    </div>
  </div>
</template>

<!-- Command Palette (dialog-v2) -->
<div class="modal-scrim" id="palScrim">
  <div class="palette" role="dialog" aria-label="Command Palette">
    <input class="pal-input" id="palInput" placeholder="Search commands, themes, agents, or sessions…" autocomplete="off">
    <div class="pal-list" id="palList"></div>
  </div>
</div>

<script>
(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    sessions: [],
    current: null,
    models: [],
    agents: [],
    themes: [],
    themeName: localStorage.getItem("vc_theme") || "opencode",
    themeMode: localStorage.getItem("vc_mode") || "dark",
    mcp: { servers: [], tools: 0 },
    health: null,
    busy: false,
    streamText: "",
    streamReasoning: "",
    liveTools: [],
    pendingPermId: null,
    inspTab: "overview",
    railOpen: window.innerWidth > 800,
    inspOpen: window.innerWidth > 1120,
    palOpen: false,
    palIdx: 0,
    onboardingDismissed: localStorage.getItem("vc_onb_off") === "1",
  };

  // Mount single dock composer into Home slot initially
  const tpl = $("composerTpl").content.cloneNode(true);
  $("homeDockSlot").appendChild(tpl);

  function mountComposer(inSession) {
    const el = $("dockContainer");
    if (!el) return;
    const target = inSession ? $("bottomDockSlot") : $("homeDockSlot");
    if (el.parentElement !== target) target.appendChild(el);
    $("bottomDockArea").style.display = inSession ? "block" : "none";
    $("homeView").style.display = inSession ? "none" : "flex";
    $("chatCol").style.display = inSession ? "flex" : "none";
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function shortPath(fp) {
    if (!fp) return "";
    const s = String(fp);
    const cwd = state.current?.cwd || state.health?.cwd || "";
    if (cwd && s.startsWith(cwd)) return s.slice(cwd.length).replace(/^[/\\\\]/, "") || ".";
    return s;
  }

  // Pure-JS syntax highlighter matching OpenCode syntax tokens
  function highlightCode(code, lang) {
    const l = (lang || "").toLowerCase();
    const escCode = esc(code);
    if (!l || l === "text" || l === "txt") return escCode;
    return escCode.replace(
      /(\\/\\/[^\\n]*|#[^\\n]*|&quot;(?:\\\\.|[^&]|&(?!quot;))*&quot;|&#39;(?:\\\\.|[^&]|&(?!#39;))*&#39;|\\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|continue|import|export|from|async|await|try|catch|throw|new|class|extends|true|false|null|undefined|def|elif|pass|with|lambda|func|struct|fn|mut|pub|impl|match|SELECT|FROM|WHERE)\\b|\\b\\d+(?:\\.\\d+)?\\b|\\b[A-Za-z_][A-Za-z0-9_]*(?=\\())/g,
      (m) => {
        if (m.startsWith("//") || (m.startsWith("#") && (l === "py" || l === "python" || l === "sh" || l === "bash" || l === "yaml"))) return '<span class="tok-com">' + m + "</span>";
        if (m.startsWith("&quot;") || m.startsWith("&#39;")) return '<span class="tok-str">' + m + "</span>";
        if (/^\\d/.test(m)) return '<span class="tok-num">' + m + "</span>";
        if (/^(const|let|var|function|return|if|else|for|while|switch|case|break|continue|import|export|from|async|await|try|catch|throw|new|class|extends|true|false|null|undefined|def|elif|pass|with|lambda|func|struct|fn|mut|pub|impl|match|SELECT|FROM|WHERE)$/.test(m)) return '<span class="tok-kw">' + m + "</span>";
        if (/^[A-Za-z_]/.test(m)) return '<span class="tok-fn">' + m + "</span>";
        return m;
      }
    );
  }

  // Pure-JS Markdown renderer (headings, inline code, bold, italic, links, blockquotes, lists, tables, syntax code blocks + copy button)
  function renderInline(text) {
    let s = esc(text);
    s = s.replace(/\`([^\`\\n]+)\`/g, '<code class="inline">$1</code>');
    s = s.replace(/\\*\\*([^*\\n]+)\\*\\*/g, "<strong>$1</strong>");
    s = s.replace(/(?<![\\w*])\\*([^*\\n]+)\\*(?![\\w*])/g, "<em>$1</em>");
    s = s.replace(/~~([^~\\n]+)~~/g, "<del>$1</del>");
    s = s.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)]+)\\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s;
  }

  function renderMd(raw) {
    const lines = String(raw ?? "").replace(/\\r\\n/g, "\\n").split("\\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      const fm = l.match(/^\\s*\`\`\`([\\w+-]*)\\s*$/);
      if (fm) {
        const lang = fm[1] || "text";
        const buf = [];
        i++;
        while (i < lines.length && !/^\\s*\`\`\`\\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        const rawCode = buf.join("\\n");
        const codeRows = buf.map((cl, idx) => '<span class="code-ln">' + (idx + 1) + "</span>" + highlightCode(cl, lang)).join("\\n");
        const enc = encodeURIComponent(rawCode);
        out.push('<div class="code-wrap"><div class="code-head"><span>' + esc(lang) + '</span><button class="copy-btn" data-copy="' + enc + '">Copy</button></div><pre><code>' + codeRows + "</code></pre></div>");
        continue;
      }
      if (/^\\s*\\|.*\\|\\s*$/.test(l)) {
        const tbl = [];
        while (i < lines.length && /^\\s*\\|.*\\|\\s*$/.test(lines[i])) { tbl.push(lines[i]); i++; }
        const dataRows = tbl.filter((r) => !/^\\s*\\|?\\s*:?-{2,}:?(\\s*\\|\\s*:?-{2,}:?)*\\s*\\|?\\s*$/.test(r));
        if (dataRows.length) {
          let html = "<table>";
          dataRows.forEach((r, ri) => {
            const cells = r.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map((c) => c.trim());
            const tag = ri === 0 ? "th" : "td";
            html += "<tr>" + cells.map((c) => "<" + tag + ">" + renderInline(c) + "</" + tag + ">").join("") + "</tr>";
          });
          out.push(html + "</table>");
        }
        continue;
      }
      if (!l.trim()) { i++; continue; }
      if (/^\\s*([-*_])\\1{2,}\\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
      const hm = l.match(/^(#{1,4})\\s+(.+)$/);
      if (hm) { out.push("<h" + hm[1].length + ">" + renderInline(hm[2]) + "</h" + hm[1].length + ">"); i++; continue; }
      if (/^\\s*>\\s?/.test(l)) {
        const bq = [];
        while (i < lines.length && /^\\s*>\\s?/.test(lines[i])) { bq.push(lines[i].replace(/^\\s*>\\s?/, "")); i++; }
        out.push("<blockquote>" + bq.map(renderInline).join("<br>") + "</blockquote>");
        continue;
      }
      if (/^\\s*[-*+]\\s+/.test(l)) {
        const items = [];
        while (i < lines.length && /^\\s*[-*+]\\s+/.test(lines[i])) { items.push(lines[i].replace(/^\\s*[-*+]\\s+/, "")); i++; }
        out.push("<ul>" + items.map((it) => "<li>" + renderInline(it) + "</li>").join("") + "</ul>");
        continue;
      }
      if (/^\\s*\\d+\\.\\s+/.test(l)) {
        const items = [];
        while (i < lines.length && /^\\s*\\d+\\.\\s+/.test(lines[i])) { items.push(lines[i].replace(/^\\s*\\d+\\.\\s+/, "")); i++; }
        out.push("<ol>" + items.map((it) => "<li>" + renderInline(it) + "</li>").join("") + "</ol>");
        continue;
      }
      const p = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\\s|\\s*\`\`\`|\\s*\\||\\s*>|\\s*[-*+]\\s|\\s*\\d+\\.\\s)/.test(lines[i])) { p.push(lines[i]); i++; }
      out.push("<p>" + p.map(renderInline).join("<br>") + "</p>");
    }
    return out.join("");
  }

  // Lightweight LCS diff for Edit tool blocks & Changes panel
  function lineDiff(oldS, newS) {
    const a = String(oldS ?? "").replace(/\\r\\n/g, "\\n").split("\\n");
    const b = String(newS ?? "").replace(/\\r\\n/g, "\\n").split("\\n");
    if (a.length > 1 && a[a.length - 1] === "" && b.length > 1 && b[b.length - 1] === "") { a.pop(); b.pop(); }
    if (a.length * b.length > 50000) {
      const r = [];
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (i < a.length && i < b.length && a[i] === b[i]) r.push({ t: "ctx", o: i + 1, n: i + 1, s: a[i] });
        else { if (i < a.length) r.push({ t: "del", o: i + 1, n: "", s: a[i] }); if (i < b.length) r.push({ t: "add", o: "", n: i + 1, s: b[i] }); }
      }
      return r;
    }
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { out.push({ t: "ctx", o: i + 1, n: j + 1, s: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: "del", o: i + 1, n: "", s: a[i] }); i++; }
      else { out.push({ t: "add", o: "", n: j + 1, s: b[j] }); j++; }
    }
    while (i < m) { out.push({ t: "del", o: i + 1, n: "", s: a[i] }); i++; }
    while (j < n) { out.push({ t: "add", o: "", n: j + 1, s: b[j] }); j++; }
    return out;
  }

  function diffCounts(rows) {
    let add = 0, del = 0;
    for (const r of rows) { if (r.t === "add") add++; else if (r.t === "del") del++; }
    return { add, del };
  }

  function collectChanges(ses) {
    const map = new Map();
    for (const m of ses?.messages || []) {
      if (m.role !== "assistant" || !m.toolCalls?.length) continue;
      for (const tc of m.toolCalls) {
        const nm = String(tc.name || "").toLowerCase();
        if (nm !== "write" && nm !== "edit" && nm !== "patch") continue;
        const args = tc.arguments || {};
        const fp = shortPath(args.filePath || args.path || args.file);
        if (!fp) continue;
        let add = 0, del = 0;
        if (nm === "write") add = String(args.content ?? "").split("\\n").length;
        else if (nm === "edit") { const st = diffCounts(lineDiff(args.oldString ?? args.old_string ?? "", args.newString ?? args.new_string ?? "")); add = st.add; del = st.del; }
        const prev = map.get(fp) || { add: 0, del: 0 };
        map.set(fp, { add: prev.add + add, del: prev.del + del });
      }
    }
    return Array.from(map.entries()).map(([file, st]) => ({ file, ...st }));
  }

  function toolGlyph(name) {
    const n = String(name || "").toLowerCase();
    if (n === "read" || n === "list") return "→";
    if (n === "write" || n === "edit" || n === "patch") return "←";
    if (n === "glob" || n === "grep") return "✱";
    if (n === "webfetch") return "%";
    if (n === "websearch") return "◈";
    if (n === "shell" || n === "bash") return "$";
    if (n === "todo" || n === "todowrite") return "#";
    return "⚙";
  }

  function renderToolBlock(tc, res) {
    const nm = String(tc.name || "").toLowerCase();
    const args = tc.arguments || {};
    const ok = res ? res.ok !== false : true;
    const output = res ? String(res.content ?? "") : "";
    const running = !res;
    const fp = shortPath(args.filePath || args.path || args.file || "");
    const glyph = running ? "…" : !ok ? "✗" : toolGlyph(nm);
    const gCls = !ok ? "err" : res ? "ok" : "";
    let label = nm, sub = "", rightHtml = "", bodyHtml = "", openAttr = "";

    if (nm === "read") {
      label = "Read"; sub = fp;
      const lines = output ? output.split("\\n").length : 0;
      if (lines) rightHtml = lines + " lines";
      bodyHtml = '<pre class="tool-pre">' + esc(output.slice(0, 6000)) + "</pre>";
    } else if (nm === "glob") {
      label = "Glob"; sub = '"' + (args.pattern || "*") + '"';
      const cnt = output && !output.startsWith("No files") ? output.split("\\n").filter(Boolean).length : 0;
      rightHtml = cnt + (cnt === 1 ? " match" : " matches");
      bodyHtml = '<pre class="tool-pre">' + esc(output) + "</pre>";
    } else if (nm === "grep") {
      label = "Grep"; sub = '"' + (args.pattern || "") + '"';
      const cnt = output && !output.startsWith("No matches") ? output.split("\\n").filter(Boolean).length : 0;
      rightHtml = cnt + (cnt === 1 ? " match" : " matches");
      bodyHtml = '<pre class="tool-pre">' + esc(output) + "</pre>";
    } else if (nm === "write") {
      label = "Wrote"; sub = fp;
      const content = String(args.content ?? "");
      const ext = fp.split(".").pop();
      const rows = content.split("\\n");
      rightHtml = '<span class="diff-add-txt">+' + rows.length + "</span>";
      bodyHtml = '<pre class="tool-pre">' + rows.map((r, i) => '<span class="code-ln">' + (i + 1) + "</span>" + highlightCode(r, ext)).join("\\n") + "</pre>";
    } else if (nm === "edit") {
      label = "Edit"; sub = fp;
      openAttr = " open";
      const rows = lineDiff(args.oldString ?? args.old_string ?? "", args.newString ?? args.new_string ?? "");
      const st = diffCounts(rows);
      rightHtml = '<span class="diff-add-txt">+' + st.add + '</span> <span class="diff-del-txt">-' + st.del + "</span>";
      const ext = fp.split(".").pop();
      bodyHtml = '<table class="diff-table">' + rows.map((r) => {
        const sign = r.t === "add" ? "+" : r.t === "del" ? "-" : " ";
        const ln = r.t === "del" ? r.o : r.n;
        return '<tr class="diff-row ' + r.t + '"><td class="diff-ln">' + esc(ln) + '</td><td class="diff-sign">' + sign + '</td><td class="diff-code">' + highlightCode(r.s, ext) + "</td></tr>";
      }).join("") + "</table>";
    } else if (nm === "shell" || nm === "bash") {
      label = ""; sub = args.command || "";
      bodyHtml = '<pre class="tool-pre">' + esc(output || (running ? "Running…" : "(no output)")) + "</pre>";
      if (!ok) openAttr = " open";
    } else if (nm === "todo" || nm === "todowrite") {
      label = "Todos";
      const list = Array.isArray(args.todos) ? args.todos : [];
      rightHtml = list.length + " items";
      openAttr = " open";
      bodyHtml = '<div class="todo-box">' + list.map((t) => {
        const s = t.status || "pending";
        const mk = s === "completed" || s === "done" ? "[✓]" : s === "in_progress" ? "[•]" : s === "cancelled" ? "[-]" : "[ ]";
        return '<div class="todo-item ' + esc(s) + '"><span class="todo-mark">' + mk + "</span><span>" + esc(t.content || t.text || "") + "</span></div>";
      }).join("") + "</div>";
    } else {
      sub = JSON.stringify(args).slice(0, 80);
      bodyHtml = '<pre class="tool-pre">' + esc(output || JSON.stringify(args, null, 2)) + "</pre>";
    }

    return '<details class="tool-block"' + openAttr + '><summary><div class="tool-left"><span class="tool-glyph ' + gCls + '">' + glyph + '</span>' + (label ? '<span class="tool-label">' + esc(label) + '</span>' : '') + '<span class="tool-path">' + esc(sub) + '</span></div><div class="tool-right">' + rightHtml + '<span class="tool-chev">▸</span></div></summary><div class="tool-content">' + bodyHtml + "</div></details>";
  }

  function applyThemeData(t) {
    if (!t || !t.colors) return;
    const c = t.colors;
    const r = document.documentElement;
    r.setAttribute("data-mode", t.mode || state.themeMode);
    r.style.setProperty("--bg", c.background);
    r.style.setProperty("--bg-deep", c.background);
    r.style.setProperty("--bg-rail", c.backgroundPanel);
    r.style.setProperty("--panel", c.backgroundPanel);
    r.style.setProperty("--el", c.backgroundElement);
    r.style.setProperty("--el-hover", c.backgroundMenu || c.backgroundElement);
    r.style.setProperty("--dock", c.backgroundElement || c.backgroundPanel);
    r.style.setProperty("--tray", c.backgroundPanel || c.background);
    r.style.setProperty("--text", c.text);
    r.style.setProperty("--text-body", c.markdownText || c.text);
    r.style.setProperty("--muted", c.textMuted);
    r.style.setProperty("--faint", c.textMuted);
    r.style.setProperty("--border", c.borderSubtle || c.border);
    r.style.setProperty("--border-strong", c.border);
    r.style.setProperty("--border-focus", c.borderActive || c.primary);
    r.style.setProperty("--primary", c.primary);
    r.style.setProperty("--secondary", c.secondary);
    r.style.setProperty("--accent", c.accent);
    r.style.setProperty("--success", c.success);
    r.style.setProperty("--warning", c.warning);
    r.style.setProperty("--error", c.error);
    r.style.setProperty("--info", c.info);
    r.style.setProperty("--diff-add", c.diffAdded || c.success);
    r.style.setProperty("--diff-del", c.diffRemoved || c.error);
    r.style.setProperty("--diff-add-bg", c.diffAddedBg);
    r.style.setProperty("--diff-del-bg", c.diffRemovedBg);
    r.style.setProperty("--diff-add-ln", c.diffAddedLineNumberBg || c.diffAddedBg);
    r.style.setProperty("--diff-del-ln", c.diffRemovedLineNumberBg || c.diffRemovedBg);
    r.style.setProperty("--syn-kw", c.syntaxKeyword || c.secondary);
    r.style.setProperty("--syn-fn", c.syntaxFunction || c.primary);
    r.style.setProperty("--syn-str", c.syntaxString || c.success);
    r.style.setProperty("--syn-num", c.syntaxNumber || c.warning);
    r.style.setProperty("--syn-com", c.syntaxComment || c.textMuted);
    r.style.setProperty("--syn-var", c.syntaxVariable || c.error);
    r.style.setProperty("--syn-type", c.syntaxType || c.warning);
    r.style.setProperty("--syn-op", c.syntaxOperator || c.info);
    r.style.setProperty("--md-head", c.markdownHeading || c.secondary);
    r.style.setProperty("--md-code", c.markdownCode || c.success);
    r.style.setProperty("--md-link", c.markdownLinkText || c.info);
  }

  async function loadTheme(name, mode) {
    state.themeName = name;
    state.themeMode = mode || state.themeMode;
    localStorage.setItem("vc_theme", state.themeName);
    localStorage.setItem("vc_mode", state.themeMode);
    $("modeBtn").textContent = state.themeMode === "dark" ? "☀" : "☾";
    $("modeBtn").title = state.themeMode === "dark" ? "Switch to light mode" : "Switch to dark mode";
    if ($("themeSelect")) $("themeSelect").value = state.themeName;
    try {
      const t = await (await fetch("/api/theme/" + encodeURIComponent(state.themeName) + "?mode=" + encodeURIComponent(state.themeMode))).json();
      applyThemeData(t);
    } catch {}
  }

  let lastW = window.innerWidth;
  function applyLayoutClasses() {
    const w = window.innerWidth;
    if (lastW > 1120 && w <= 1120) state.inspOpen = false;
    if (lastW > 800 && w <= 800) state.railOpen = false;
    if (lastW <= 800 && w > 800) state.railOpen = true;
    if (lastW <= 1120 && w > 1120) state.inspOpen = true;
    lastW = w;
    const sh = $("shell");
    const isMob = w <= 800;
    const isTab = w <= 1120;
    sh.classList.toggle("rail-closed", !isMob && !state.railOpen);
    sh.classList.toggle("insp-closed", !isTab && !state.inspOpen);
    $("rail").classList.toggle("drawer-open", isMob && state.railOpen);
    $("inspector").classList.toggle("drawer-open", isTab && state.inspOpen);
    $("scrim").classList.toggle("open", (isMob && state.railOpen) || (isTab && state.inspOpen));
    $("inspToggle").classList.toggle("active", state.inspOpen);
  }

  function renderSessions() {
    const q = $("searchInput").value.trim().toLowerCase();
    const list = state.sessions.filter((s) => !q || (s.title || "").toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
    const pinned = list.filter((s) => s.pinned);
    const recent = list.filter((s) => !s.pinned);
    const rowHtml = (s) => {
      const active = state.current?.id === s.id ? " active" : "";
      const mod = String(s.model || "").split("/").pop();
      return '<div class="ses-row' + active + '">' +
        '<button class="ses-row-btn" data-open="' + esc(s.id) + '">' +
        '<span class="ses-title">' + (s.pinned ? "◆ " : "") + esc(s.title || "New session") + '</span>' +
        '<span class="ses-sub">' + esc(mod) + " · " + (s.messageCount ?? s.messages?.length ?? 0) + ' msg</span>' +
        '</button>' +
        '<div class="ses-row-acts">' +
        '<button class="mini-act" data-pin="' + esc(s.id) + '" title="' + (s.pinned ? "Unpin" : "Pin") + '">' + (s.pinned ? "◆" : "◇") + '</button>' +
        '<button class="mini-act danger" data-del="' + esc(s.id) + '" title="Delete">✕</button>' +
        "</div></div>";
    };
    let html = "";
    if (pinned.length) html += '<div class="ses-group-label">Pinned</div>' + pinned.map(rowHtml).join("");
    html += '<div class="ses-group-label">Sessions</div>' + (recent.length ? recent.map(rowHtml).join("") : '<div style="padding:12px 10px;font-size:12px;color:var(--faint)">No sessions yet</div>');
    $("sesList").innerHTML = html;
  }

  function renderInspector() {
    const s = state.current;
    const changes = collectChanges(s);
    const todos = s?.todos || [];
    $("changesCount").textContent = changes.length ? String(changes.length) : "";
    $("todosCount").textContent = todos.length ? String(todos.length) : "";

    let totalAdd = 0, totalDel = 0;
    for (const c of changes) { totalAdd += c.add; totalDel += c.del; }
    if (changes.length) {
      $("topDiff").style.display = "inline-flex";
      $("topDiffAdd").textContent = "+" + totalAdd;
      $("topDiffDel").textContent = "-" + totalDel;
    } else {
      $("topDiff").style.display = "none";
    }

    document.querySelectorAll(".insp-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.inspTab));

    const body = $("inspBody");
    if (state.inspTab === "changes") {
      body.innerHTML = '<div><div class="insp-sec-title">Modified Files</div>' + (changes.length
        ? changes.map((c) => '<div class="mod-file-row"><span class="mod-file-name">' + esc(c.file) + '</span><span><span class="diff-add-txt">+' + c.add + '</span> <span class="diff-del-txt">-' + c.del + "</span></span></div>").join("")
        : '<div style="font-size:12px;color:var(--faint)">No modified files in this session yet.</div>') + "</div>";
      return;
    }
    if (state.inspTab === "todos") {
      body.innerHTML = '<div><div class="insp-sec-title">Session Todos</div>' + (todos.length
        ? '<div class="todo-box" style="padding:0">' + todos.map((t) => {
            const st = t.status || "pending";
            const mk = st === "completed" || st === "done" ? "[✓]" : st === "in_progress" ? "[•]" : st === "cancelled" ? "[-]" : "[ ]";
            return '<div class="todo-item ' + esc(st) + '"><span class="todo-mark">' + mk + "</span><span>" + esc(t.content || "") + "</span></div>";
          }).join("") + "</div>"
        : '<div style="font-size:12px;color:var(--faint)">No active todos.</div>') + "</div>";
      return;
    }

    const st = s?.stats || {};
    const tok = (st.inputTokens || 0) + (st.outputTokens || 0);
    const modRef = s?.model || $("modelSelect")?.value || "";
    const modObj = state.models.find((m) => m.ref === modRef);
    const ctx = modObj?.context || 200000;
    const pct = Math.min(100, Math.round((tok / ctx) * 100));
    const mcpHtml = state.mcp.servers?.length
      ? state.mcp.servers.map((sv) => '<div class="mcp-row"><span><span class="mcp-dot" style="background:' + (sv.connected ? "var(--success)" : sv.error ? "var(--error)" : "var(--muted)") + '"></span>' + esc(sv.name) + '</span><span style="font-size:11px;color:var(--muted)">' + (sv.connected ? "Connected" : sv.error ? "Error" : "Off") + "</span></div>").join("")
      : '<div style="font-size:12px;color:var(--faint)">No MCP servers configured.</div>';

    body.innerHTML =
      '<div><div class="insp-sec-title">Context</div><div class="kv-list">' +
      '<div class="kv"><span class="k">Tokens</span><span class="v">' + tok.toLocaleString() + " (" + pct + '%)</span></div>' +
      '<div class="kv"><span class="k">Turns</span><span class="v">' + (st.turns || 0) + "</span></div>" +
      '<div class="kv"><span class="k">Tool calls</span><span class="v">' + (st.toolCalls || 0) + "</span></div>" +
      '<div class="kv"><span class="k">Spent</span><span class="v">$' + (st.costUsd || 0).toFixed(4) + "</span></div>" +
      "</div></div>" +
      '<div><div class="insp-sec-title">MCP Servers</div>' + mcpHtml + "</div>" +
      '<div><div class="insp-sec-title">Runtime</div><div class="kv-list">' +
      '<div class="kv"><span class="k">Arch</span><span class="v">' + esc((state.health?.platform || "") + "/" + (state.health?.arch || "")) + "</span></div>" +
      '<div class="kv"><span class="k">Node</span><span class="v">' + esc(state.health?.node || "") + "</span></div>" +
      '<div class="kv"><span class="k">Themes</span><span class="v">' + state.themes.length + " (50 tokens)</span></div>" +
      "</div></div>" +
      (!state.onboardingDismissed ? '<div class="start-card"><b><span>⬖ Getting started</span><button class="mini-act" id="dismissOnb">✕</button></b><span>Includes 80+ free/local models with zero native addons. Press Ctrl+K for the command palette or switch between 36 OpenCode themes on the bottom left.</span></div>' : "");

    const dob = $("dismissOnb");
    if (dob) dob.onclick = () => { state.onboardingDismissed = true; localStorage.setItem("vc_onb_off", "1"); renderInspector(); };
  }

  function renderTranscript() {
    const s = state.current;
    const hasMessages = Boolean(s && ((s.messages && s.messages.length) || state.busy));
    mountComposer(hasMessages);
    $("topTitle").textContent = s?.title || "New session";
    $("statusDot").className = "status-dot" + (state.busy ? " busy" : "");
    $("sendBtn").textContent = state.busy ? "■" : "↑";
    $("sendBtn").title = state.busy ? "Stop generation" : "Send (Enter)";

    const st = s?.stats || {};
    const tok = (st.inputTokens || 0) + (st.outputTokens || 0);
    $("trayLeft").textContent = state.busy
      ? "Generating response…"
      : tok > 0 ? tok.toLocaleString() + " tokens · $" + (st.costUsd || 0).toFixed(4) : (s?.cwd || state.health?.cwd || "Ready");

    renderInspector();
    if (!hasMessages) return;

    const msgs = s?.messages || [];
    const byId = new Map();
    const used = new Set();
    msgs.forEach((m, i) => { if (m.role === "tool" && m.toolCallId) byId.set(m.toolCallId, { m, i }); });

    const html = [];
    msgs.forEach((m, mi) => {
      if (m.role === "user") {
        html.push('<div class="user-msg agent-' + esc(s.agent || "build") + '">' + esc(m.content || "") + "</div>");
      } else if (m.role === "assistant") {
        const parts = [];
        if (m.reasoning) {
          parts.push('<details class="thought"><summary>Thought</summary><div class="thought-body md">' + renderMd(m.reasoning) + "</div></details>");
        }
        if (m.toolCalls?.length) {
          for (const tc of m.toolCalls) {
            let found = tc.id ? byId.get(tc.id) : null;
            if (!found) {
              for (let j = mi + 1; j < msgs.length; j++) {
                if (msgs[j].role === "tool" && !used.has(j) && msgs[j].name === tc.name) { found = { m: msgs[j], i: j }; break; }
              }
            }
            if (found) used.add(found.i);
            parts.push(renderToolBlock(tc, found?.m || null));
          }
        }
        if (m.content && String(m.content).trim()) {
          parts.push('<div class="md">' + renderMd(m.content) + "</div>");
        }
        if (m.content || !m.toolCalls?.length) {
          const ag = m.agent || s.agent || "build";
          const agLabel = ag.charAt(0).toUpperCase() + ag.slice(1);
          const mn = String(m.model || s.model || "").split("/").pop();
          const dur = m.durationMs ? " · " + (m.durationMs >= 1000 ? (m.durationMs / 1000).toFixed(1) + "s" : m.durationMs + "ms") : "";
          const tps = m.tps ? " · " + m.tps + " tok/s" : "";
          parts.push('<div class="asst-footer"><span class="agent-tag ' + esc(ag) + '">' + esc(agLabel) + "</span><span>· " + esc(mn) + dur + tps + "</span></div>");
        }
        html.push('<div class="asst-turn">' + parts.join("") + "</div>");
      }
    });

    if (state.busy) {
      const lp = [];
      if (state.streamReasoning) lp.push('<details class="thought" open><summary>Thinking…</summary><div class="thought-body md">' + renderMd(state.streamReasoning) + "</div></details>");
      for (const lt of state.liveTools) lp.push(renderToolBlock({ name: lt.name, arguments: lt.args }, lt.done ? { ok: lt.ok, content: lt.output } : null));
      if (state.streamText) lp.push('<div class="md">' + renderMd(state.streamText) + "</div>");
      else if (!state.streamReasoning && !state.liveTools.length) lp.push('<div style="color:var(--muted);font-size:13px;font-family:var(--font-mono)">Thinking…</div>');
      html.push('<div class="asst-turn">' + lp.join("") + "</div>");
    }

    $("chatCol").innerHTML = html.join("");
    const tr = $("transcript");
    tr.scrollTop = tr.scrollHeight;
  }

  async function refreshSessions() {
    const data = await (await fetch("/api/session")).json();
    state.sessions = Array.isArray(data) ? data : (data?.sessions || []);
    renderSessions();
  }

  async function openSession(id) {
    state.current = await (await fetch("/api/session/" + encodeURIComponent(id))).json();
    if ($("agentSelect") && state.current.agent) $("agentSelect").value = state.current.agent;
    if ($("modelSelect") && state.current.model) $("modelSelect").value = state.current.model;
    if (window.innerWidth <= 800) { state.railOpen = false; applyLayoutClasses(); }
    renderSessions();
    renderTranscript();
  }

  async function newSession() {
    state.current = null;
    state.streamText = "";
    state.streamReasoning = "";
    state.liveTools = [];
    if (window.innerWidth <= 800) { state.railOpen = false; applyLayoutClasses(); }
    renderSessions();
    renderTranscript();
    $("promptInput")?.focus();
  }

  async function sendPrompt(overrideText) {
    if (state.busy) {
      if (state.current) await fetch("/api/session/" + encodeURIComponent(state.current.id) + "/abort", { method: "POST" });
      return;
    }
    const ta = $("promptInput");
    const prompt = (overrideText ?? ta.value).trim();
    if (!prompt) return;
    ta.value = "";
    ta.style.height = "auto";

    if (!state.current) {
      state.current = await (await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent: $("agentSelect").value, model: $("modelSelect").value }),
      })).json();
      await refreshSessions();
    }
    state.busy = true;
    state.streamText = "";
    state.streamReasoning = "";
    state.liveTools = [];
    state.current.messages = state.current.messages || [];
    state.current.messages.push({ role: "user", content: prompt });
    renderTranscript();

    try {
      const res = await fetch("/api/session/" + encodeURIComponent(state.current.id) + "/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, agent: $("agentSelect").value, model: $("modelSelect").value }),
      });
      const data = await res.json();
      if (data.session) state.current = data.session;
      else if (data.error) state.current.messages.push({ role: "assistant", content: "Error: " + data.error, model: $("modelSelect").value });
    } catch (err) {
      state.current.messages.push({ role: "assistant", content: "Request failed: " + err.message, model: $("modelSelect").value });
    } finally {
      state.busy = false;
      state.streamText = "";
      state.streamReasoning = "";
      state.liveTools = [];
      await refreshSessions();
      renderTranscript();
    }
  }

  function connectEvents() {
    const es = new EventSource("/api/event");
    es.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === "permission_request") {
        state.pendingPermId = msg.id;
        $("permTitle").textContent = "Permission required: " + msg.action;
        $("permDetail").textContent = (msg.resource || "") + (msg.detail ? " — " + String(msg.detail).slice(0, 120) : "");
        $("permBar").classList.add("show");
        return;
      }
      if (!state.current || msg.sessionId !== state.current.id) return;
      if (msg.type === "delta") {
        if (msg.kind === "reasoning") state.streamReasoning += msg.text || "";
        else if (msg.kind === "text") state.streamText += msg.text || "";
        renderTranscript();
      } else if (msg.type === "tool_start") {
        state.liveTools.push({ id: msg.id, name: msg.name, args: msg.arguments || {}, output: "", done: false, ok: true });
        renderTranscript();
      } else if (msg.type === "tool_end") {
        const t = state.liveTools.find((x) => x.id === msg.id);
        if (t) { t.done = true; t.ok = msg.ok; t.output = msg.output || ""; }
        renderTranscript();
      }
    };
    es.onerror = () => { $("statusDot").className = "status-dot off"; };
    es.onopen = () => { $("statusDot").className = "status-dot" + (state.busy ? " busy" : ""); };
  }

  // Command palette
  function getPaletteCommands() {
    const base = [
      { title: "New session", cat: "Session", run: newSession },
      { title: "Toggle dark / light mode", cat: "Theme", run: () => loadTheme(state.themeName, state.themeMode === "dark" ? "light" : "dark") },
      { title: "Toggle Review / Inspector panel", cat: "View", run: () => { state.inspOpen = !state.inspOpen; applyLayoutClasses(); } },
      { title: "Undo last file edit", cat: "Session", run: () => $("undoBtn").click() },
      { title: "Redo undone file edit", cat: "Session", run: () => $("redoBtn").click() },
      { title: "Export session as Markdown", cat: "Session", run: () => $("exportBtn").click() },
      ...state.agents.map((a) => ({ title: "Agent: " + a.name, cat: "Agent", run: () => { $("agentSelect").value = a.id; } })),
      ...state.themes.map((t) => ({ title: "Theme: " + t, cat: "Theme", run: () => loadTheme(t, state.themeMode) })),
    ];
    return base;
  }

  function renderPalette() {
    const q = $("palInput").value.trim().toLowerCase();
    const items = getPaletteCommands().filter((c) => !q || (c.title + " " + c.cat).toLowerCase().includes(q)).slice(0, 30);
    state.palIdx = Math.max(0, Math.min(state.palIdx, items.length - 1));
    $("palList").innerHTML = items.map((it, i) => '<button class="pal-item' + (i === state.palIdx ? " sel" : "") + '" data-pi="' + i + '"><span>' + esc(it.title) + '</span><span class="pal-cat">' + esc(it.cat) + "</span></button>").join("");
    $("palList").querySelectorAll(".pal-item").forEach((b) => {
      b.onclick = () => { closePalette(); items[Number(b.dataset.pi)]?.run(); };
    });
    return items;
  }
  function openPalette() { state.palOpen = true; state.palIdx = 0; $("palScrim").classList.add("open"); $("palInput").value = ""; renderPalette(); $("palInput").focus(); }
  function closePalette() { state.palOpen = false; $("palScrim").classList.remove("open"); }

  async function replyPerm(decision) {
    if (!state.pendingPermId) return;
    await fetch("/api/permission/" + encodeURIComponent(state.pendingPermId), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }),
    });
    state.pendingPermId = null;
    $("permBar").classList.remove("show");
  }

  // Event bindings
  $("newBtn").onclick = newSession;
  $("searchInput").oninput = renderSessions;
  $("themeSelect").onchange = (e) => loadTheme(e.target.value, state.themeMode);
  $("modeBtn").onclick = () => loadTheme(state.themeName, state.themeMode === "dark" ? "light" : "dark");
  $("railToggle").onclick = () => {
    state.railOpen = !state.railOpen;
    if (state.railOpen && window.innerWidth <= 800) state.inspOpen = false;
    applyLayoutClasses();
  };
  $("inspToggle").onclick = () => {
    state.inspOpen = !state.inspOpen;
    if (state.inspOpen && window.innerWidth <= 800) state.railOpen = false;
    applyLayoutClasses();
  };
  $("scrim").onclick = () => { state.railOpen = false; state.inspOpen = false; applyLayoutClasses(); };
  $("cmdBtn").onclick = openPalette;
  $("cmdBtnRail").onclick = openPalette;
  $("palScrim").onclick = (e) => { if (e.target === $("palScrim")) closePalette(); };
  $("palInput").oninput = () => { state.palIdx = 0; renderPalette(); };
  $("palInput").onkeydown = (e) => {
    const items = renderPalette();
    if (e.key === "Escape") return closePalette();
    if (e.key === "ArrowDown") { e.preventDefault(); state.palIdx = Math.min(items.length - 1, state.palIdx + 1); renderPalette(); }
    if (e.key === "ArrowUp") { e.preventDefault(); state.palIdx = Math.max(0, state.palIdx - 1); renderPalette(); }
    if (e.key === "Enter" && items[state.palIdx]) { e.preventDefault(); closePalette(); items[state.palIdx].run(); }
  };
  $("permAllow").onclick = () => replyPerm("once");
  $("permAlways").onclick = () => replyPerm("always");
  $("permDeny").onclick = () => replyPerm("deny");
  $("topTitle").onclick = async () => {
    if (!state.current) return;
    const next = prompt("Rename session:", state.current.title || "");
    if (next && next.trim()) {
      state.current = await (await fetch("/api/session/" + encodeURIComponent(state.current.id) + "/rename", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: next.trim() }),
      })).json();
      await refreshSessions();
      renderTranscript();
    }
  };
  $("undoBtn").onclick = async () => {
    if (!state.current) return;
    const r = await (await fetch("/api/session/" + encodeURIComponent(state.current.id) + "/undo", { method: "POST" })).json();
    if (r.ok) { state.current = await (await fetch("/api/session/" + encodeURIComponent(state.current.id))).json(); renderTranscript(); }
  };
  $("redoBtn").onclick = async () => {
    if (!state.current) return;
    const r = await (await fetch("/api/session/" + encodeURIComponent(state.current.id) + "/redo", { method: "POST" })).json();
    if (r.ok) { state.current = await (await fetch("/api/session/" + encodeURIComponent(state.current.id))).json(); renderTranscript(); }
  };
  $("exportBtn").onclick = () => {
    if (!state.current) return;
    window.open("/api/session/" + encodeURIComponent(state.current.id) + "/export", "_blank");
  };
  document.querySelectorAll(".insp-tab").forEach((b) => { b.onclick = () => { state.inspTab = b.dataset.tab; renderInspector(); }; });
  document.querySelectorAll(".hint-chip").forEach((b) => { b.onclick = () => sendPrompt(b.dataset.prompt); });

  $("sesList").onclick = async (e) => {
    const open = e.target.closest("[data-open]");
    const pin = e.target.closest("[data-pin]");
    const del = e.target.closest("[data-del]");
    if (pin) {
      e.stopPropagation();
      await fetch("/api/session/" + encodeURIComponent(pin.dataset.pin) + "/pin", { method: "POST" });
      return refreshSessions();
    }
    if (del) {
      e.stopPropagation();
      await fetch("/api/session/" + encodeURIComponent(del.dataset.del), { method: "DELETE" });
      if (state.current?.id === del.dataset.del) state.current = null;
      await refreshSessions();
      return renderTranscript();
    }
    if (open) openSession(open.dataset.open);
  };

  document.addEventListener("click", (e) => {
    const cb = e.target.closest("[data-copy]");
    if (cb) {
      navigator.clipboard?.writeText(decodeURIComponent(cb.dataset.copy));
      cb.textContent = "Copied";
      setTimeout(() => { cb.textContent = "Copy"; }, 1200);
    }
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); state.palOpen ? closePalette() : openPalette(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") { e.preventDefault(); newSession(); }
    else if (e.key === "Escape" && state.palOpen) closePalette();
  });

  const ta = $("promptInput");
  ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(168, ta.scrollHeight) + "px"; };
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendPrompt(); } };
  $("sendBtn").onclick = () => sendPrompt();

  window.addEventListener("resize", applyLayoutClasses);

  async function init() {
    applyLayoutClasses();
    const [health, modRes, agRes, thRes, mcpRes] = await Promise.all([
      fetch("/api/health").then((r) => r.json()).catch(() => null),
      fetch("/api/model").then((r) => r.json()).catch(() => ({ models: [] })),
      fetch("/api/agent").then((r) => r.json()).catch(() => ({ agents: [] })),
      fetch("/api/theme").then((r) => r.json()).catch(() => ({ themes: ["opencode", "victorcode"] })),
      fetch("/api/mcp").then((r) => r.json()).catch(() => ({ servers: [], tools: 0 })),
    ]);
    state.health = health;
    state.models = modRes.models || [];
    state.agents = agRes.agents || [];
    state.themes = thRes.themes || ["opencode", "victorcode"];
    state.mcp = mcpRes;

    $("archLabel").textContent = health ? (health.platform + "/" + health.arch + " · 0 deps") : "0 deps";
    $("modelCountLabel").textContent = state.models.length + " models";

    $("themeSelect").innerHTML = state.themes.map((t) => '<option value="' + esc(t) + '">' + esc(t) + "</option>").join("");
    await loadTheme(state.themes.includes(state.themeName) ? state.themeName : "opencode", state.themeMode);

    $("agentSelect").innerHTML = state.agents.map((a) => '<option value="' + esc(a.id) + '">' + esc(a.name) + "</option>").join("");
    const free = state.models.filter((m) => m.free);
    const paid = state.models.filter((m) => !m.free);
    $("modelSelect").innerHTML =
      '<optgroup label="Free & Local (' + free.length + ')">' +
      free.map((m) => '<option value="' + esc(m.ref) + '">' + esc(m.name || m.id) + " (" + esc(m.providerID) + ")</option>").join("") +
      "</optgroup>" +
      '<optgroup label="BYOK Providers (' + paid.length + ')">' +
      paid.map((m) => '<option value="' + esc(m.ref) + '">' + esc(m.name || m.id) + " (" + esc(m.providerID) + ")</option>").join("") +
      "</optgroup>";

    await refreshSessions();
    renderTranscript();
    connectEvents();
  }
  init();
})();
</script>
</body>
</html>`;
}
