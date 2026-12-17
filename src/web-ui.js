// Self-contained responsive Web UI for VictorCode (zero external CDNs, works 100% offline on Termux phones)
export function renderWebUiHtml({ appName = "VictorCode", version = "1.0.0" } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${appName} — AI Coding Agent</title>
<style>
  :root {
    --primary: #22d3ee;
    --secondary: #a78bfa;
    --accent: #f59e0b;
    --error: #f87171;
    --warning: #fbbf24;
    --success: #34d399;
    --info: #38bdf8;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --bg: #0b1120;
    --panel: #111a2e;
    --el: #1a2540;
    --border: #263452;
    --add: #10b981;
    --del: #ef4444;
    --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: var(--font-sans); font-size: 14px; line-height: 1.5; }
  button, select, input, textarea { font-family: inherit; font-size: inherit; color: inherit; }
  .app { display: grid; grid-template-columns: 268px 1fr; height: 100vh; overflow: hidden; }
  .sidebar { background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; }
  .brand { padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .brand-left { display: flex; align-items: center; gap: 10px; }
  .logo { width: 28px; height: 28px; border-radius: 7px; background: var(--el); border: 1px solid var(--primary); display: grid; place-items: center; font-weight: 800; color: var(--primary); font-family: var(--font-mono); font-size: 13px; }
  .brand-name { font-weight: 700; font-size: 15px; letter-spacing: -0.01em; }
  .brand-ver { font-size: 11px; color: var(--muted); }
  .new-btn { margin: 12px 12px 8px; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--primary); background: transparent; color: var(--primary); font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; transition: background 0.15s; }
  .new-btn:hover { background: var(--el); }
  .search-wrap { padding: 0 12px 8px; }
  .search-input { width: 100%; background: var(--bg); border: 1px solid var(--border); border-radius: 7px; padding: 7px 10px; outline: none; font-size: 13px; }
  .search-input:focus { border-color: var(--primary); }
  .sessions { flex: 1; overflow-y: auto; padding: 4px 8px 12px; }
  .ses-item { width: 100%; text-align: left; background: transparent; border: 1px solid transparent; border-radius: 7px; padding: 8px 10px; margin-bottom: 3px; cursor: pointer; display: block; }
  .ses-item:hover { background: var(--el); }
  .ses-item.active { background: var(--el); border-color: var(--primary); }
  .ses-title { font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ses-meta { font-size: 11px; color: var(--muted); margin-top: 2px; display: flex; justify-content: space-between; }
  .sidebar-footer { padding: 12px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 8px; background: var(--panel); }
  .field-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 3px; display: block; }
  select { width: 100%; background: var(--bg); border: 1px solid var(--border); border-radius: 7px; padding: 6px 8px; font-size: 12px; outline: none; }
  select:focus { border-color: var(--primary); }
  .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
  .topbar { padding: 10px 16px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 10px; background: var(--panel); flex-wrap: wrap; }
  .topbar-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .menu-btn { display: none; background: var(--el); border: 1px solid var(--border); border-radius: 7px; padding: 5px 9px; cursor: pointer; }
  .top-title { font-weight: 700; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
  .badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .pill { font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--el); color: var(--text); white-space: nowrap; }
  .pill.free { border-color: var(--success); color: var(--success); }
  .pill.agent { border-color: var(--secondary); color: var(--secondary); }
  .pill.arch { border-color: var(--info); color: var(--info); }
  .top-actions { display: flex; align-items: center; gap: 6px; }
  .icon-btn { background: var(--el); border: 1px solid var(--border); border-radius: 7px; padding: 5px 9px; font-size: 12px; cursor: pointer; }
  .icon-btn:hover { border-color: var(--primary); }
  .chat { flex: 1; overflow-y: auto; padding: 20px 18px; display: flex; flex-direction: column; gap: 14px; }
  .chat-inner { width: 100%; max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .empty { text-align: center; padding: 38px 16px; border: 1px dashed var(--border); border-radius: 12px; background: var(--panel); }
  .empty h1 { margin: 0 0 8px; font-size: 22px; letter-spacing: -0.02em; }
  .empty p { margin: 0 auto 18px; max-width: 520px; color: var(--muted); font-size: 14px; }
  .starter-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; max-width: 680px; margin: 0 auto; }
  .starter { text-align: left; padding: 11px 12px; border-radius: 9px; border: 1px solid var(--border); background: var(--el); cursor: pointer; }
  .starter:hover { border-color: var(--primary); }
  .starter b { display: block; font-size: 13px; margin-bottom: 3px; color: var(--primary); }
  .starter span { font-size: 12px; color: var(--muted); }
  .msg { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--panel); }
  .msg.user { background: var(--el); border-color: var(--border); align-self: flex-end; max-width: 86%; }
  .msg.assistant { width: 100%; }
  .msg-role { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 6px; display: flex; justify-content: space-between; }
  .msg-body { white-space: pre-wrap; word-break: break-word; font-size: 14px; }
  .msg-body code { font-family: var(--font-mono); font-size: 12px; background: var(--bg); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--border); }
  .msg-body pre { font-family: var(--font-mono); font-size: 12px; background: var(--bg); padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); overflow-x: auto; }
  details.reasoning { margin-bottom: 8px; font-size: 12px; color: var(--muted); border-left: 2px solid var(--secondary); padding-left: 10px; }
  details.reasoning summary { cursor: pointer; color: var(--secondary); font-weight: 600; }
  .tool-card { margin-top: 8px; padding: 9px 11px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border); font-family: var(--font-mono); font-size: 12px; }
  .tool-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 700; color: var(--info); }
  .tool-ok { color: var(--success); }
  .tool-err { color: var(--error); }
  .tool-out { margin-top: 6px; white-space: pre-wrap; max-height: 180px; overflow-y: auto; color: var(--muted); }
  .perm-banner { margin: 0 18px 10px; padding: 11px 14px; border-radius: 10px; background: var(--panel); border: 1px solid var(--warning); display: none; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .perm-banner.show { display: flex; }
  .perm-actions { display: flex; gap: 6px; }
  .btn-allow { background: var(--success); color: #052e16; border: none; border-radius: 6px; padding: 6px 12px; font-weight: 700; cursor: pointer; }
  .btn-always { background: var(--el); color: var(--primary); border: 1px solid var(--primary); border-radius: 6px; padding: 6px 10px; font-weight: 600; cursor: pointer; }
  .btn-deny { background: transparent; color: var(--error); border: 1px solid var(--error); border-radius: 6px; padding: 6px 10px; font-weight: 600; cursor: pointer; }
  .composer-wrap { padding: 12px 18px 16px; border-top: 1px solid var(--border); background: var(--panel); }
  .composer { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 8px; }
  .composer-box { display: flex; gap: 8px; align-items: flex-end; }
  .composer textarea { flex: 1; resize: none; min-height: 46px; max-height: 140px; padding: 10px 12px; border-radius: 9px; border: 1px solid var(--border); background: var(--bg); outline: none; }
  .composer textarea:focus { border-color: var(--primary); }
  .send-btn { background: var(--primary); color: #082f49; border: none; border-radius: 9px; padding: 0 18px; height: 46px; font-weight: 800; cursor: pointer; white-space: nowrap; }
  .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .composer-foot { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--muted); gap: 8px; flex-wrap: wrap; }
  .drawer-backdrop { display: none; }
  @media (max-width: 820px) {
    .app { grid-template-columns: 1fr; }
    .menu-btn { display: inline-block; }
    .sidebar { position: fixed; top: 0; left: 0; bottom: 0; width: 276px; z-index: 40; transform: translateX(-100%); transition: transform 0.2s ease; }
    .sidebar.open { transform: translateX(0); }
    .drawer-backdrop.open { display: block; position: fixed; inset: 0; background: rgba(0,0,0,0.55); z-index: 30; }
    .starter-grid { grid-template-columns: 1fr; }
    .top-title { max-width: 150px; }
  }
</style>
</head>
<body>
<div class="drawer-backdrop" id="backdrop"></div>
<div class="app">
  <aside class="sidebar" id="sidebar">
    <div class="brand">
      <div class="brand-left">
        <div class="logo">VC</div>
        <div>
          <div class="brand-name">${appName}</div>
          <div class="brand-ver">v${version} · 32-bit Termux ready</div>
        </div>
      </div>
    </div>
    <button class="new-btn" id="newBtn">+ New Session</button>
    <div class="search-wrap">
      <input class="search-input" id="searchInput" placeholder="Search sessions...">
    </div>
    <div class="sessions" id="sessionList"></div>
    <div class="sidebar-footer">
      <div>
        <label class="field-label" for="agentSelect">Agent</label>
        <select id="agentSelect"></select>
      </div>
      <div>
        <label class="field-label" for="modelSelect">Model (Free + BYOK + Local)</label>
        <select id="modelSelect"></select>
      </div>
      <div>
        <label class="field-label" for="themeSelect">Theme (35 OpenCode + VictorCode = 36)</label>
        <select id="themeSelect"></select>
      </div>
    </div>
  </aside>
  <main class="main">
    <header class="topbar">
      <div class="topbar-left">
        <button class="menu-btn" id="menuBtn" aria-label="Open menu">☰</button>
        <div class="top-title" id="topTitle">New session</div>
      </div>
      <div class="badges">
        <span class="pill agent" id="agentPill">build</span>
        <span class="pill free" id="freePill">FREE</span>
        <span class="pill arch" id="archPill">loading…</span>
      </div>
      <div class="top-actions">
        <button class="icon-btn" id="undoBtn" title="Undo last file edit">Undo</button>
        <button class="icon-btn" id="diffBtn" title="View diff">Diff</button>
        <button class="icon-btn" id="exportBtn" title="Export Markdown">Export</button>
      </div>
    </header>
    <section class="chat" id="chat">
      <div class="chat-inner" id="chatInner">
        <div class="empty">
          <h1>Code anywhere with ${appName}</h1>
          <p>Zero native dependencies. Runs natively on 32-bit Android Termux, ARM64, Linux, macOS, and Windows. Includes the 75+ free-model catalog, multi-provider streaming, 16 built-in tools, MCP client, and 33 themes.</p>
          <div class="starter-grid">
            <button class="starter" data-prompt="list files in this project">
              <b>Explore codebase</b>
              <span>Inspect files, layout, and structure with glob &amp; grep</span>
            </button>
            <button class="starter" data-prompt="read package.json">
              <b>Read a file</b>
              <span>Check dependencies, scripts, and runtime targets</span>
            </button>
            <button class="starter" data-prompt="Explain how to configure free models on 32-bit Termux">
              <b>Free models setup</b>
              <span>OpenCode free, OpenRouter :free, Gemini, Groq, Ollama</span>
            </button>
          </div>
        </div>
      </div>
    </section>
    <div class="perm-banner" id="permBanner">
      <div id="permText">Permission requested</div>
      <div class="perm-actions">
        <button class="btn-allow" id="permAllow">Allow</button>
        <button class="btn-always" id="permAlways">Always</button>
        <button class="btn-deny" id="permDeny">Deny</button>
      </div>
    </div>
    <footer class="composer-wrap">
      <div class="composer">
        <div class="composer-box">
          <textarea id="promptInput" rows="1" placeholder="Ask VictorCode to inspect, edit, patch, or run commands…"></textarea>
          <button class="send-btn" id="sendBtn">Send</button>
        </div>
        <div class="composer-foot">
          <span id="statusText">Ready</span>
          <span id="statsText">0 tokens · $0.0000</span>
        </div>
      </div>
    </footer>
  </main>
</div>
<script>
const state = { session: null, sessions: [], models: [], agents: [], themes: [], busy: false, pendingPerm: null };
const el = (id) => document.getElementById(id);

function applyTheme(colors) {
  const r = document.documentElement.style;
  if (!colors) return;
  r.setProperty('--primary', colors.primary);
  r.setProperty('--secondary', colors.secondary);
  r.setProperty('--accent', colors.accent);
  r.setProperty('--error', colors.error);
  r.setProperty('--warning', colors.warning);
  r.setProperty('--success', colors.success);
  r.setProperty('--info', colors.info);
  r.setProperty('--text', colors.text);
  r.setProperty('--muted', colors.textMuted);
  r.setProperty('--bg', colors.background);
  r.setProperty('--panel', colors.backgroundPanel);
  r.setProperty('--el', colors.backgroundElement);
  r.setProperty('--border', colors.border);
  r.setProperty('--add', colors.diffAdded);
  r.setProperty('--del', colors.diffRemoved);
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

function renderSessions() {
  const q = el('searchInput').value.toLowerCase();
  const list = state.sessions.filter((s) => !q || (s.title || '').toLowerCase().includes(q));
  el('sessionList').innerHTML = list.length
    ? list.map((s) => '<button class="ses-item ' + (state.session?.id === s.id ? 'active' : '') + '" data-id="' + escapeHtml(s.id) + '">' +
        '<div class="ses-title">' + escapeHtml(s.title) + '</div>' +
        '<div class="ses-meta"><span>' + escapeHtml(s.agent) + '</span><span>' + (s.messageCount || 0) + ' msgs</span></div></button>').join('')
    : '<div style="padding:12px;color:var(--muted);font-size:12px">No sessions yet</div>';
  el('sessionList').querySelectorAll('.ses-item').forEach((btn) => {
    btn.onclick = () => selectSession(btn.dataset.id);
  });
}

function renderMessages(msgs = []) {
  const container = el('chatInner');
  if (!msgs.length) return;
  let html = '';
  for (const m of msgs) {
    if (m.role === 'user') {
      html += '<div class="msg user"><div class="msg-role"><span>You</span></div><div class="msg-body">' + escapeHtml(m.content) + '</div></div>';
    } else if (m.role === 'assistant') {
      html += '<div class="msg assistant"><div class="msg-role"><span>${appName}</span><span>' + escapeHtml(m.model || '') + '</span></div>';
      if (m.reasoning) html += '<details class="reasoning"><summary>Reasoning</summary><div class="msg-body">' + escapeHtml(m.reasoning) + '</div></details>';
      if (m.content) html += '<div class="msg-body">' + escapeHtml(m.content) + '</div>';
      for (const tc of m.toolCalls || []) {
        html += '<div class="tool-card"><div class="tool-head"><span>⚙ ' + escapeHtml(tc.name) + '</span></div><div class="tool-out">' + escapeHtml(JSON.stringify(tc.arguments)) + '</div></div>';
      }
      html += '</div>';
    } else if (m.role === 'tool') {
      const cls = m.ok === false ? 'tool-err' : 'tool-ok';
      html += '<div class="tool-card"><div class="tool-head"><span>↳ ' + escapeHtml(m.name || 'tool') + '</span><span class="' + cls + '">' + (m.ok === false ? 'error' : 'ok') + '</span></div><div class="tool-out">' + escapeHtml(String(m.content || '').slice(0, 1200)) + '</div></div>';
    }
  }
  container.innerHTML = html;
  el('chat').scrollTop = el('chat').scrollHeight;
}

function updateHeader() {
  const s = state.session;
  el('topTitle').textContent = s?.title || 'New session';
  el('agentPill').textContent = s?.agent || el('agentSelect').value || 'build';
  const modelRef = s?.model || el('modelSelect').value;
  const mod = state.models.find((m) => m.ref === modelRef);
  el('freePill').textContent = mod?.free ? 'FREE' : 'BYOK';
  el('freePill').className = 'pill ' + (mod?.free ? 'free' : '');
  const st = s?.stats || {};
  el('statsText').textContent = ((st.inputTokens || 0) + (st.outputTokens || 0)) + ' tokens · $' + Number(st.costUsd || 0).toFixed(4);
}

async function selectSession(id) {
  const s = await api('/api/session/' + encodeURIComponent(id));
  state.session = s;
  el('agentSelect').value = s.agent;
  el('modelSelect').value = s.model;
  renderSessions();
  if (s.messages?.length) renderMessages(s.messages);
  updateHeader();
  el('sidebar').classList.remove('open');
  el('backdrop').classList.remove('open');
}

async function createSession() {
  const s = await api('/api/session', {
    method: 'POST',
    body: JSON.stringify({ agent: el('agentSelect').value || 'build', model: el('modelSelect').value || 'opencode/big-pickle' }),
  });
  state.session = s;
  state.sessions.unshift({ id: s.id, title: s.title, agent: s.agent, model: s.model, messageCount: 0 });
  renderSessions();
  updateHeader();
}

async function sendPrompt(text) {
  const prompt = (text ?? el('promptInput').value).trim();
  if (!prompt || state.busy) return;
  if (!state.session) await createSession();
  el('promptInput').value = '';
  state.busy = true;
  el('sendBtn').disabled = true;
  el('statusText').textContent = 'Running…';

  state.session.messages = state.session.messages || [];
  state.session.messages.push({ role: 'user', content: prompt });
  renderMessages(state.session.messages);

  try {
    const res = await fetch('/api/session/' + encodeURIComponent(state.session.id) + '/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        agent: el('agentSelect').value,
        model: el('modelSelect').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    state.session = data.session;
    renderMessages(state.session.messages);
    updateHeader();
    const listData = await api('/api/session');
    state.sessions = listData.sessions || [];
    renderSessions();
    el('statusText').textContent = 'Ready';
  } catch (err) {
    el('statusText').textContent = 'Error: ' + err.message;
    state.session.messages.push({ role: 'assistant', content: 'Error: ' + err.message, model: el('modelSelect').value });
    renderMessages(state.session.messages);
  } finally {
    state.busy = false;
    el('sendBtn').disabled = false;
  }
}

async function init() {
  const [health, agentsRes, modelsRes, themeRes, sesRes] = await Promise.all([
    api('/api/health'),
    api('/api/agent'),
    api('/api/model'),
    api('/api/theme'),
    api('/api/session'),
  ]);
  el('archPill').textContent = health.platform + '/' + health.arch + (health.is32Bit ? ' (32-bit)' : '');

  state.agents = agentsRes.agents || [];
  el('agentSelect').innerHTML = state.agents.map((a) => '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.name) + ' (' + escapeHtml(a.mode) + ')</option>').join('');

  state.models = modelsRes.models || [];
  const free = state.models.filter((m) => m.free);
  const paid = state.models.filter((m) => !m.free);
  el('modelSelect').innerHTML =
    '<optgroup label="Free & Local (' + free.length + ')">' + free.map((m) => '<option value="' + escapeHtml(m.ref) + '">' + escapeHtml(m.ref) + ' ★</option>').join('') + '</optgroup>' +
    '<optgroup label="BYOK Providers (' + paid.length + ')">' + paid.map((m) => '<option value="' + escapeHtml(m.ref) + '">' + escapeHtml(m.ref) + '</option>').join('') + '</optgroup>';

  state.themes = themeRes.themes || [];
  el('themeSelect').innerHTML = state.themes.map((t) => '<option value="' + escapeHtml(t) + '">' + escapeHtml(t) + '</option>').join('');
  el('themeSelect').value = themeRes.current?.name || 'victorcode';
  applyTheme(themeRes.current?.colors);

  state.sessions = sesRes.sessions || [];
  renderSessions();
  updateHeader();

  // SSE stream for live permission prompts
  try {
    const es = new EventSource('/api/event');
    es.onmessage = (e) => {
      try {
        const evt = JSON.parse(e.data);
        if (evt.type === 'permission_request') {
          state.pendingPerm = evt;
          el('permText').textContent = 'Allow ' + evt.action + ' (' + evt.resource + ')?';
          el('permBanner').classList.add('show');
        }
      } catch {}
    };
  } catch {}
}

const answerPerm = async (decision) => {
  if (!state.pendingPerm) return;
  await api('/api/permission/' + encodeURIComponent(state.pendingPerm.id), {
    method: 'POST',
    body: JSON.stringify({ decision }),
  });
  state.pendingPerm = null;
  el('permBanner').classList.remove('show');
};

el('permAllow').onclick = () => answerPerm('allow');
el('permAlways').onclick = () => answerPerm('always');
el('permDeny').onclick = () => answerPerm('deny');
el('newBtn').onclick = createSession;
el('sendBtn').onclick = () => sendPrompt();
el('searchInput').oninput = renderSessions;
el('promptInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendPrompt(); }
});
el('themeSelect').onchange = async () => {
  const res = await api('/api/theme/' + encodeURIComponent(el('themeSelect').value));
  applyTheme(res.colors);
};
el('agentSelect').onchange = updateHeader;
el('modelSelect').onchange = updateHeader;
el('menuBtn').onclick = () => { el('sidebar').classList.toggle('open'); el('backdrop').classList.toggle('open'); };
el('backdrop').onclick = () => { el('sidebar').classList.remove('open'); el('backdrop').classList.remove('open'); };
el('undoBtn').onclick = async () => {
  if (!state.session) return;
  const r = await api('/api/session/' + encodeURIComponent(state.session.id) + '/undo', { method: 'POST' });
  el('statusText').textContent = r.ok ? 'Undid edit: ' + r.file : r.message;
};
el('diffBtn').onclick = async () => {
  if (!state.session) return;
  const r = await api('/api/session/' + encodeURIComponent(state.session.id) + '/diff');
  alert(String(r.diff || 'No diffs').slice(0, 2000));
};
el('exportBtn').onclick = () => {
  if (!state.session) return;
  window.open('/api/session/' + encodeURIComponent(state.session.id) + '/export', '_blank');
};
document.querySelectorAll('.starter').forEach((b) => {
  b.onclick = () => sendPrompt(b.dataset.prompt);
});
init().catch((e) => { el('statusText').textContent = 'Init error: ' + e.message; });
</script>
</body>
</html>`;
}
