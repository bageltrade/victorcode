// Zero-dependency Chromium CDP client, RFC 6455 WebSocket, Browser Vault, TTS & SSH helper.
// Ported from NousResearch/hermes-agent:
//   - tools/browser_cdp_tool.py
//   - tools/browser_dialog_tool.py
//   - tools/browser_use_cli.py
//   - tools/browser_vault_tool.py
//   - tools/tts_tool.py
//   - OpenCode packages/core/src/tool/plugin/machine.ts
// Pure Node.js ESM (Node >= 18), zero npm deps, zero native addons, 32-bit ARMv7 Termux safe.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { ensureDir, getDataDir } from "./brand.js";
import { loadAuth } from "./config.js";
import { redactObject, redactSensitiveText } from "./security.js";

// Binary CDP payloads that must NOT pass through regex secret redaction
const BINARY_CDP_METHODS = new Set([
  "Page.captureScreenshot",
  "Page.printToPDF",
  "Network.streamResourceContent",
  "HeadlessExperimental.beginFrame",
  "CacheStorage.requestCachedResponse",
]);

export function redactCdpUrl(raw) {
  const s = String(raw || "");
  try {
    const u = new URL(s);
    if (u.username || u.password) {
      u.username = "***";
      u.password = "***";
    }
    if (u.search) u.search = "?***";
    return u.toString();
  } catch {
    return redactSensitiveText(s);
  }
}

export function findChromiumBinary(env = process.env) {
  const envCandidates = [env.CHROME_PATH, env.CHROMIUM_PATH, env.BROWSER_PATH].filter(Boolean);
  for (const c of envCandidates) {
    if (fs.existsSync(c)) return c;
  }
  const prefix = env.PREFIX || "/data/data/com.termux/files/usr";
  const pathCandidates = [
    path.join(prefix, "bin", "chromium"),
    path.join(prefix, "bin", "chromium-browser"),
    path.join(prefix, "bin", "chrome"),
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ];
  for (const p of pathCandidates) {
    try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
  }
  // Auto-discover Playwright-managed Chromium installs (sandboxes, CI, dev boxes)
  for (const pwRoot of ["/opt/playwright/browsers", path.join(env.HOME || "", ".cache", "ms-playwright")]) {
    try {
      if (!pwRoot || !fs.existsSync(pwRoot)) continue;
      const dirs = fs.readdirSync(pwRoot).filter((d) => d.startsWith("chromium-")).sort().reverse();
      for (const d of dirs) {
        for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-win/chrome.exe"]) {
          const cand = path.join(pwRoot, d, rel);
          if (fs.existsSync(cand)) return cand;
        }
      }
    } catch { /* ignore */ }
  }
  for (const bin of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    try {
      const cmd = process.platform === "win32" ? "where" : "which";
      const found = execFileSync(cmd, [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1500 }).trim().split(/\r?\n/)[0];
      if (found && fs.existsSync(found)) return found;
    } catch { /* ignore */ }
  }
  return null;
}

// ── Minimal RFC 6455 WebSocket client (pure node:http/https + node:crypto) ───
export class CdpWebSocket {
  constructor(url) {
    this.url = new URL(url);
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragOpcode = 0;
    this.open = false;
    this.onMessage = null;
    this.onClose = null;
    this.onError = null;
  }

  connect(timeoutMs = 10_000) {
    return new Promise((resolve, reject) => {
      const isTls = this.url.protocol === "wss:";
      const key = crypto.randomBytes(16).toString("base64");
      const expectedAccept = crypto
        .createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");

      const req = (isTls ? https : http).request({
        hostname: this.url.hostname,
        port: this.url.port || (isTls ? 443 : 80),
        path: `${this.url.pathname}${this.url.search}`,
        method: "GET",
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
      });

      const timer = setTimeout(() => {
        req.destroy(new Error(`CDP WebSocket connect timeout (${timeoutMs}ms)`));
      }, timeoutMs);

      req.once("upgrade", (res, socket, head) => {
        clearTimeout(timer);
        const accept = String(res.headers["sec-websocket-accept"] || "");
        if (accept !== expectedAccept) {
          socket.destroy();
          return reject(new Error("Invalid Sec-WebSocket-Accept header from CDP server."));
        }
        this.socket = socket;
        this.open = true;
        socket.on("data", (chunk) => this._handleData(chunk));
        socket.on("close", () => {
          this.open = false;
          this.onClose?.();
        });
        socket.on("error", (err) => this.onError?.(err));
        if (head && head.length) this._handleData(head);
        resolve(this);
      });

      req.once("response", (res) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket upgrade refused with HTTP ${res.statusCode}`));
      });

      req.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      req.end();
    });
  }

  _sendFrame(opcode, payloadBuf = Buffer.alloc(0)) {
    if (!this.open || !this.socket || this.socket.destroyed) {
      throw new Error("CDP WebSocket is closed.");
    }
    const len = payloadBuf.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | (opcode & 0x0f);
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  sendText(text) {
    this._sendFrame(0x01, Buffer.from(String(text), "utf8"));
  }

  close() {
    if (!this.open) return;
    try { this._sendFrame(0x08, Buffer.alloc(0)); } catch { /* ignore */ }
    this.open = false;
    try { this.socket?.end(); } catch { /* ignore */ }
  }

  _handleData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;
      let payload = this.buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      this.buffer = this.buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x08) { // close
        this.open = false;
        try { this.socket?.end(); } catch { /* ignore */ }
        this.onClose?.();
        return;
      }
      if (opcode === 0x09) { // ping -> pong
        try { this._sendFrame(0x0a, payload); } catch { /* ignore */ }
        continue;
      }
      if (opcode === 0x0a) continue; // pong

      if (opcode === 0x00) {
        this.fragments.push(payload);
      } else {
        this.fragOpcode = opcode;
        this.fragments = [payload];
      }
      if (fin) {
        const full = Buffer.concat(this.fragments);
        this.fragments = [];
        if (this.fragOpcode === 0x01) {
          this.onMessage?.(full.toString("utf8"));
        }
      }
    }
  }
}

// ── CDP Session Manager (local Chromium OR remote/ADB Android Chrome) ────────
class CdpSessionManager {
  constructor() {
    this.ws = null;
    this.proc = null;
    this.httpBase = null;
    this.wsUrl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.dialogs = [];
    this.dialogCounter = 1;
    this.userDataDir = null;
  }

  isConnected() {
    return Boolean(this.ws && this.ws.open);
  }

  status() {
    return {
      connected: this.isConnected(),
      httpBase: this.httpBase ? redactCdpUrl(this.httpBase) : null,
      wsUrl: this.wsUrl ? redactCdpUrl(this.wsUrl) : null,
      launchedPid: this.proc?.pid || null,
      pendingDialogs: this.dialogs.length,
      chromiumBinary: findChromiumBinary(),
      termuxHint: "No ADB needed: run `bash install-termux.sh --with-browser` (installs tur-repo + chromium), OR set BROWSER_CDP_URL=http://<remote-host>:9222. Pure-JS webfetch/websearch work without any browser.",
    };
  }

  async _fetchJson(url, method = "GET") {
    const res = await fetch(url, { method });
    if (!res.ok) throw new Error(`CDP HTTP ${method} ${redactCdpUrl(url)} failed: ${res.status}`);
    return res.json();
  }

  async connect(endpointUrl, { timeoutMs = 10_000, keepProc = false } = {}) {
    if (keepProc) {
      if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } this.ws = null; }
      this.dialogs = [];
    } else {
      await this.close();
    }
    const raw = String(endpointUrl || process.env.BROWSER_CDP_URL || process.env.CDP_URL || "").trim();
    if (!raw) throw new Error("No CDP URL supplied (set BROWSER_CDP_URL, CDP_URL, or pass url).");

    let targetWs = raw;
    if (/^https?:\/\//i.test(raw)) {
      this.httpBase = raw.replace(/\/$/, "");
      // Prefer first page target; fall back to browser /json/version
      try {
        const list = await this._fetchJson(`${this.httpBase}/json/list`);
        const page = (Array.isArray(list) ? list : []).find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) targetWs = page.webSocketDebuggerUrl;
        else {
          const ver = await this._fetchJson(`${this.httpBase}/json/version`);
          targetWs = ver.webSocketDebuggerUrl;
        }
      } catch {
        const ver = await this._fetchJson(`${this.httpBase}/json/version`);
        targetWs = ver.webSocketDebuggerUrl;
      }
    }

    if (!/^wss?:\/\//i.test(targetWs)) {
      throw new Error(`Could not resolve a ws:// debugger URL from ${redactCdpUrl(raw)}`);
    }

    const ws = new CdpWebSocket(targetWs);
    ws.onMessage = (text) => this._handleMessage(text);
    ws.onClose = () => {
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket closed."));
      }
      this.pending.clear();
    };
    await ws.connect(timeoutMs);
    this.ws = ws;
    this.wsUrl = targetWs;

    // Best-effort enable Page & Runtime so native JS dialogs are captured automatically
    await this.send("Page.enable").catch(() => {});
    await this.send("Runtime.enable").catch(() => {});
    return this.status();
  }

  async launch({ port = 9222, headless = true, extraArgs = [], url = "about:blank", binary = null } = {}) {
    await this.close();
    const bin = binary || findChromiumBinary();
    if (!bin) {
      throw new Error(
        "No Chromium/Chrome binary found locally. Without ADB, you can:\n" +
        "  1. Install Termux Chromium: bash install-termux.sh --with-browser (or: pkg install tur-repo && pkg install chromium)\n" +
        "  2. Connect to a remote Chromium CDP endpoint: export BROWSER_CDP_URL=http://<host>:9222\n" +
        "  3. Use built-in zero-browser webfetch / websearch tools (always available)",
      );
    }
    this.userDataDir = path.join(getDataDir(), `cdp-profile-${process.pid}`);
    ensureDir(this.userDataDir);
    const flags = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${this.userDataDir}`,
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-software-rasterizer",
      "--no-first-run",
      "--no-default-browser-check",
      ...(headless ? ["--headless=new"] : []),
      ...extraArgs,
      url,
    ];
    this.proc = spawn(bin, flags, { stdio: "ignore" });
    this.proc.unref?.();

    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 12_000;
    let lastErr = null;
    while (Date.now() < deadline) {
      try {
        await this._fetchJson(`${base}/json/version`);
        return await this.connect(base, { keepProc: true });
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await this.close();
    throw new Error(`Chromium launched (${bin}) but CDP port ${port} did not respond: ${lastErr?.message || "timeout"}`);
  }

  _handleMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject, timer } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result || {});
      return;
    }
    // Capture native JS dialogs (alert/confirm/prompt/beforeunload)
    if (msg.method === "Page.javascriptDialogOpening") {
      this.dialogs.push({
        dialogId: `dlg_${this.dialogCounter++}`,
        type: msg.params?.type || "alert",
        message: msg.params?.message || "",
        defaultPrompt: msg.params?.defaultPrompt || "",
        url: msg.params?.url || "",
        openedAt: new Date().toISOString(),
      });
    } else if (msg.method === "Page.javascriptDialogClosed") {
      this.dialogs.shift();
    }
  }

  send(method, params = {}, timeoutMs = 15_000) {
    if (!this.isConnected()) throw new Error("Not connected to a CDP browser. Call browser_exec(action='connect' or 'launch') first.");
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.sendText(JSON.stringify({ id, method, params }));
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  async ensureConnected(config = {}) {
    if (this.isConnected()) return;
    const autoUrl = process.env.BROWSER_CDP_URL || process.env.CDP_URL || config.browser?.cdpUrl;
    if (autoUrl) await this.connect(autoUrl);
  }

  async close() {
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
    }
    if (this.proc) {
      try { this.proc.kill("SIGTERM"); } catch { /* ignore */ }
      this.proc = null;
    }
    this.httpBase = null;
    this.wsUrl = null;
    this.dialogs = [];
    return { closed: true };
  }
}

export const cdpSession = new CdpSessionManager();

// ── Encrypted local Browser Vault (0600 keyfile, zero native keychain deps) ──
function getVaultPath() { return path.join(getDataDir(), "browser-vault.json"); }
function getVaultKey() {
  if (process.env.VICTORCODE_VAULT_KEY) {
    return crypto.createHash("sha256").update(process.env.VICTORCODE_VAULT_KEY).digest();
  }
  const keyFile = path.join(getDataDir(), ".vault.key");
  ensureDir(getDataDir());
  if (!fs.existsSync(keyFile)) {
    fs.writeFileSync(keyFile, crypto.randomBytes(32), { mode: 0o600 });
  }
  return fs.readFileSync(keyFile).subarray(0, 32);
}

function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getVaultKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

function decryptSecret(blob) {
  const [ivB64, tagB64, encB64] = String(blob || "").split(":");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getVaultKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(encB64, "base64")), decipher.final()]).toString("utf8");
}

function readVault() {
  try {
    const p = getVaultPath();
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, "utf8")) || {};
  } catch { return {}; }
}

function saveVault(data) {
  const p = getVaultPath();
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export const BROWSER_TOOL_DEFS = [
  {
    name: "browser_exec",
    description: "Control Chromium/Chrome over pure-JS RFC 6455 CDP (32-bit Termux safe; supports local Chromium OR Android Chrome ADB/remote CDP via BROWSER_CDP_URL). Actions: status, launch, connect, close, navigate, eval, content, click, type, screenshot, pdf, tabs, new_tab, close_tab.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "launch", "connect", "close", "navigate", "eval", "content", "click", "type", "screenshot", "pdf", "tabs", "new_tab", "close_tab"] },
        url: { type: "string" },
        expression: { type: "string" },
        selector: { type: "string" },
        text: { type: "string" },
        outPath: { type: "string" },
        targetId: { type: "string" },
        port: { type: "number" },
        headless: { type: "boolean" },
      },
      required: ["action"],
    },
  },
  {
    name: "browser_cdp",
    description: "Send any raw Chrome DevTools Protocol command (e.g. DOM.getDocument, Network.enable, Performance.getMetrics, Accessibility.getFullAXTree). Preserves binary base64 payloads on screenshot/PDF.",
    parameters: {
      type: "object",
      properties: {
        method: { type: "string" },
        params: { type: "object" },
      },
      required: ["method"],
    },
  },
  {
    name: "browser_dialog",
    description: "List, accept, or dismiss native JS alert/confirm/prompt/beforeunload dialogs captured over CDP.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "accept", "dismiss"] },
        promptText: { type: "string" },
        dialogId: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "browser_vault",
    description: "Domain-scoped AES-256-GCM encrypted credential vault (0600 keyfile, zero native deps) for safe browser form fills. NEVER prints passwords.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "save", "delete", "fill"] },
        domain: { type: "string" },
        username: { type: "string" },
        password: { type: "string" },
        userSelector: { type: "string" },
        passSelector: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "text_to_speech",
    description: "Speak text or generate audio (32-bit Termux native `termux-tts-speak`, `espeak-ng`/`espeak`/`say`, OR BYOK OpenAI `/audio/speech`).",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        outPath: { type: "string" },
        voice: { type: "string" },
        provider: { type: "string", enum: ["auto", "local", "openai"] },
      },
      required: ["text"],
    },
  },
  {
    name: "machine",
    description: "Run non-interactive SSH commands or SCP file transfers to a remote host using system OpenSSH (zero native deps; OpenCode machine tool).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "exec", "copy_to", "copy_from"] },
        host: { type: "string" },
        command: { type: "string" },
        src: { type: "string" },
        dest: { type: "string" },
        port: { type: "number" },
      },
      required: ["action"],
    },
  },
];

export function hasBrowserTool(name) {
  return BROWSER_TOOL_DEFS.some((t) => t.name === name);
}

export async function executeBrowserTool({ name, args = {}, ctx, truncate }) {
  const { session, config = {} } = ctx;
  const cwd = session.cwd || process.cwd();
  const trunc = truncate || ((s) => String(s ?? ""));

  switch (name) {
    case "browser_exec": {
      if (args.action === "status") return { ok: true, output: JSON.stringify(cdpSession.status(), null, 2) };
      if (args.action === "close") return { ok: true, output: JSON.stringify(await cdpSession.close(), null, 2) };
      if (args.action === "launch") {
        const st = await cdpSession.launch({ port: Number(args.port || 9222), headless: args.headless !== false, url: args.url || "about:blank" });
        return { ok: true, output: JSON.stringify(st, null, 2) };
      }
      if (args.action === "connect") {
        const st = await cdpSession.connect(args.url);
        return { ok: true, output: JSON.stringify(st, null, 2) };
      }

      await cdpSession.ensureConnected(config);
      if (args.action === "tabs") {
        if (cdpSession.httpBase) {
          const list = await cdpSession._fetchJson(`${cdpSession.httpBase}/json/list`);
          return { ok: true, output: JSON.stringify(list.map((t) => ({ id: t.id, type: t.type, title: t.title, url: t.url })), null, 2) };
        }
        const res = await cdpSession.send("Target.getTargets");
        return { ok: true, output: JSON.stringify(res.targetInfos || [], null, 2) };
      }
      if (args.action === "new_tab") {
        const res = await cdpSession.send("Target.createTarget", { url: args.url || "about:blank" });
        return { ok: true, output: JSON.stringify(res, null, 2) };
      }
      if (args.action === "close_tab") {
        const res = await cdpSession.send("Target.closeTarget", { targetId: String(args.targetId || "") });
        return { ok: true, output: JSON.stringify(res, null, 2) };
      }
      if (args.action === "navigate") {
        const res = await cdpSession.send("Page.navigate", { url: String(args.url || "about:blank") });
        return { ok: true, output: JSON.stringify(res, null, 2) };
      }
      if (args.action === "eval") {
        const res = await cdpSession.send("Runtime.evaluate", { expression: String(args.expression || ""), returnByValue: true, awaitPromise: true });
        if (res.exceptionDetails) return { ok: false, output: trunc(redactSensitiveText(JSON.stringify(res.exceptionDetails))) };
        return { ok: true, output: trunc(redactSensitiveText(JSON.stringify(res.result?.value ?? res.result, null, 2))) };
      }
      if (args.action === "content") {
        const res = await cdpSession.send("Runtime.evaluate", {
          expression: "JSON.stringify({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 12000) })",
          returnByValue: true,
        });
        return { ok: true, output: trunc(redactSensitiveText(res.result?.value || "")) };
      }
      if (args.action === "click") {
        const sel = JSON.stringify(String(args.selector || ""));
        const res = await cdpSession.send("Runtime.evaluate", {
          expression: `(() => { const el = document.querySelector(${sel}); if (!el) return { ok: false, error: 'not found' }; el.click(); return { ok: true, tag: el.tagName }; })()`,
          returnByValue: true,
        });
        const v = res.result?.value;
        return { ok: Boolean(v?.ok), output: JSON.stringify(v || res) };
      }
      if (args.action === "type") {
        const sel = JSON.stringify(String(args.selector || ""));
        const focused = await cdpSession.send("Runtime.evaluate", {
          expression: `(() => { const el = document.querySelector(${sel}); if (!el) return false; el.focus(); return true; })()`,
          returnByValue: true,
        });
        if (!focused.result?.value) return { ok: false, output: `Element not found: ${args.selector}` };
        await cdpSession.send("Input.insertText", { text: String(args.text || "") });
        return { ok: true, output: `Typed ${String(args.text || "").length} char(s) into ${args.selector}` };
      }
      if (args.action === "screenshot") {
        const res = await cdpSession.send("Page.captureScreenshot", { format: "png" }, 20_000);
        const outFile = path.resolve(cwd, args.outPath || `cdp-shot-${Date.now()}.png`);
        ensureDir(path.dirname(outFile));
        const buf = Buffer.from(res.data || "", "base64");
        fs.writeFileSync(outFile, buf);
        return { ok: true, output: `Saved screenshot (${buf.length} bytes) -> ${outFile}` };
      }
      if (args.action === "pdf") {
        const res = await cdpSession.send("Page.printToPDF", {}, 25_000);
        const outFile = path.resolve(cwd, args.outPath || `cdp-page-${Date.now()}.pdf`);
        ensureDir(path.dirname(outFile));
        const buf = Buffer.from(res.data || "", "base64");
        fs.writeFileSync(outFile, buf);
        return { ok: true, output: `Saved PDF (${buf.length} bytes) -> ${outFile}` };
      }
      return { ok: false, output: `Unknown browser_exec action: ${args.action}` };
    }

    case "browser_cdp": {
      await cdpSession.ensureConnected(config);
      const method = String(args.method || "");
      const res = await cdpSession.send(method, args.params || {});
      if (BINARY_CDP_METHODS.has(method)) {
        return { ok: true, output: JSON.stringify({ method, keys: Object.keys(res), dataBytes: res.data ? Buffer.from(res.data, "base64").length : 0 }, null, 2) };
      }
      return { ok: true, output: trunc(JSON.stringify(redactObject(res), null, 2)) };
    }

    case "browser_dialog": {
      if (args.action === "list") return { ok: true, output: JSON.stringify(cdpSession.dialogs, null, 2) };
      await cdpSession.ensureConnected(config);
      if (!cdpSession.dialogs.length) return { ok: false, output: "No JS dialog is currently pending." };
      const target = args.dialogId ? cdpSession.dialogs.find((d) => d.dialogId === args.dialogId) : cdpSession.dialogs[0];
      if (!target) return { ok: false, output: `Dialog not found: ${args.dialogId}. Pending: ${cdpSession.dialogs.map((d) => d.dialogId).join(", ")}` };
      await cdpSession.send("Page.handleJavaScriptDialog", {
        accept: args.action === "accept",
        ...(args.promptText !== undefined ? { promptText: String(args.promptText) } : {}),
      });
      cdpSession.dialogs = cdpSession.dialogs.filter((d) => d.dialogId !== target.dialogId);
      return { ok: true, output: `${args.action === "accept" ? "Accepted" : "Dismissed"} ${target.type} dialog "${target.message}"` };
    }

    case "browser_vault": {
      const vault = readVault();
      if (args.action === "list") {
        return { ok: true, output: JSON.stringify(Object.entries(vault).map(([domain, v]) => ({ domain, username: v.username, updatedAt: v.updatedAt })), null, 2) };
      }
      const domain = String(args.domain || "").toLowerCase().trim();
      if (!domain) return { ok: false, output: "domain is required." };
      if (args.action === "save") {
        vault[domain] = { username: String(args.username || ""), passwordEnc: encryptSecret(args.password || ""), updatedAt: new Date().toISOString() };
        saveVault(vault);
        return { ok: true, output: `Saved encrypted credentials for ${domain} (username: ${vault[domain].username}).` };
      }
      if (args.action === "delete") {
        delete vault[domain];
        saveVault(vault);
        return { ok: true, output: `Deleted credentials for ${domain}.` };
      }
      if (args.action === "fill") {
        const entry = vault[domain];
        if (!entry) return { ok: false, output: `No vault credentials stored for ${domain}.` };
        await cdpSession.ensureConnected(config);
        const pw = decryptSecret(entry.passwordEnc);
        const uSel = JSON.stringify(args.userSelector || 'input[type="email"], input[name*="user" i], input[type="text"]');
        const pSel = JSON.stringify(args.passSelector || 'input[type="password"]');
        await cdpSession.send("Runtime.evaluate", {
          expression: `(() => { const u=document.querySelector(${uSel}); if(u){u.focus();} return Boolean(u); })()`,
        });
        await cdpSession.send("Input.insertText", { text: entry.username });
        await cdpSession.send("Runtime.evaluate", {
          expression: `(() => { const p=document.querySelector(${pSel}); if(p){p.focus();} return Boolean(p); })()`,
        });
        await cdpSession.send("Input.insertText", { text: pw });
        return { ok: true, output: `Filled credentials for ${domain} into page (password redacted).` };
      }
      return { ok: false, output: `Unknown browser_vault action: ${args.action}` };
    }

    case "text_to_speech": {
      const text = String(args.text || "").trim();
      if (!text) return { ok: false, output: "text is required." };
      const provider = args.provider || "auto";
      if (provider !== "openai") {
        for (const [bin, cmdArgs] of [
          ["termux-tts-speak", [text]],
          ["espeak-ng", [text]],
          ["espeak", [text]],
          ["spd-say", [text]],
          ["say", [text]],
        ]) {
          try {
            execFileSync(bin, cmdArgs, { stdio: "ignore", timeout: 15_000 });
            return { ok: true, output: `Spoke ${text.length} char(s) via ${bin}.` };
          } catch { /* try next */ }
        }
        if (provider === "local") return { ok: false, output: "No local TTS binary found (install termux-api, espeak-ng, or speech-dispatcher)." };
      }
      const auth = loadAuth();
      const apiKey = process.env.OPENAI_API_KEY || auth.openai?.apiKey;
      if (!apiKey) {
        return { ok: false, output: "No local TTS binary found and OPENAI_API_KEY is not set. On Termux install `termux-api` (termux-tts-speak) or set OPENAI_API_KEY." };
      }
      const res = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "tts-1", voice: args.voice || "alloy", input: text }),
      });
      if (!res.ok) return { ok: false, output: `TTS API failed (${res.status}).` };
      const buf = Buffer.from(await res.arrayBuffer());
      const outFile = path.resolve(cwd, args.outPath || `speech-${Date.now()}.mp3`);
      ensureDir(path.dirname(outFile));
      fs.writeFileSync(outFile, buf);
      return { ok: true, output: `Saved speech (${buf.length} bytes) -> ${outFile}` };
    }

    case "machine": {
      if (args.action === "status") {
        let hasSsh = false;
        let hasScp = false;
        try { execFileSync("which", ["ssh"], { stdio: "ignore", timeout: 1500 }); hasSsh = true; } catch { /* ignore */ }
        try { execFileSync("which", ["scp"], { stdio: "ignore", timeout: 1500 }); hasScp = true; } catch { /* ignore */ }
        return { ok: true, output: JSON.stringify({ sshAvailable: hasSsh, scpAvailable: hasScp }, null, 2) };
      }
      const host = String(args.host || "").trim();
      if (!host) return { ok: false, output: "host is required." };
      const portArgs = args.port ? ["-p", String(args.port)] : [];
      const scpPortArgs = args.port ? ["-P", String(args.port)] : [];
      if (args.action === "exec") {
        const out = execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", ...portArgs, host, String(args.command || "")], { encoding: "utf8", timeout: 25_000 });
        return { ok: true, output: trunc(redactSensitiveText(out)) };
      }
      if (args.action === "copy_to") {
        execFileSync("scp", ["-o", "BatchMode=yes", ...scpPortArgs, path.resolve(cwd, args.src), `${host}:${args.dest}`], { timeout: 25_000 });
        return { ok: true, output: `Copied ${args.src} -> ${host}:${args.dest}` };
      }
      if (args.action === "copy_from") {
        execFileSync("scp", ["-o", "BatchMode=yes", ...scpPortArgs, `${host}:${args.src}`, path.resolve(cwd, args.dest)], { timeout: 25_000 });
        return { ok: true, output: `Copied ${host}:${args.src} -> ${args.dest}` };
      }
      return { ok: false, output: `Unknown machine action: ${args.action}` };
    }

    default:
      return { ok: false, output: `Unknown browser/system tool: ${name}` };
  }
}
