import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "vc-cdp-test-"));
process.env.VICTORCODE_CONFIG_DIR = path.join(tmpBase, "cfg");
process.env.VICTORCODE_DATA_DIR = path.join(tmpBase, "data");

const { redactCdpUrl, cdpSession } = await import("../src/browser-cdp.js");
const { executeTool } = await import("../src/tools.js");
const { SessionStore } = await import("../src/session.js");

function encodeWsText(str) {
  const payload = Buffer.from(str, "utf8");
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  const hdr = Buffer.alloc(4);
  hdr[0] = 0x81;
  hdr[1] = 126;
  hdr.writeUInt16BE(payload.length, 2);
  return Buffer.concat([hdr, payload]);
}

function startMockCdpServer() {
  const tinyPng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  let lastTyped = "";
  let dialogAccepted = null;
  let port = 0;

  const server = http.createServer((req, res) => {
    if (req.url === "/json/list") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify([{ id: "tab1", type: "page", title: "Mock", url: "https://example.test", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/tab1` }]));
      return;
    }
    if (req.url === "/json/version") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ Browser: "MockChrome/130", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/1` }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        }
        const mlen = masked ? 4 : 0;
        if (buf.length < off + mlen + len) return;
        const raw = Buffer.from(buf.subarray(off + mlen, off + mlen + len));
        if (masked) {
          const m = buf.subarray(off, off + 4);
          for (let i = 0; i < len; i++) raw[i] ^= m[i & 3];
        }
        buf = buf.subarray(off + mlen + len);
        if (op === 0x08) { socket.end(); return; }
        if (op !== 0x01) continue;

        const msg = JSON.parse(raw.toString("utf8"));
        let result = {};
        if (msg.method === "Page.navigate") {
          result = { frameId: "F1" };
          socket.write(encodeWsText(JSON.stringify({ id: msg.id, result })));
          // Emit a native JS confirm dialog event right after navigate
          socket.write(encodeWsText(JSON.stringify({
            method: "Page.javascriptDialogOpening",
            params: { type: "confirm", message: "Proceed?", url: msg.params.url },
          })));
          continue;
        }
        if (msg.method === "Runtime.evaluate") {
          const expr = msg.params.expression || "";
          if (expr.includes("document.body")) result = { result: { value: JSON.stringify({ url: "https://example.test", title: "Mock", text: "Hello CDP" }) } };
          else if (expr.includes(".click()")) result = { result: { value: { ok: true, tag: "BUTTON" } } };
          else if (expr.includes(".focus()")) result = { result: { value: true } };
          else result = { result: { value: 42 } };
        } else if (msg.method === "Input.insertText") {
          lastTyped = msg.params.text;
          result = {};
        } else if (msg.method === "Page.captureScreenshot") {
          result = { data: tinyPng.toString("base64") };
        } else if (msg.method === "Page.handleJavaScriptDialog") {
          dialogAccepted = msg.params.accept;
          result = {};
        } else if (msg.method === "Browser.getVersion") {
          result = { product: "MockChrome/130", token: "nvapi-1234567890abcdefghijklmn" };
        }
        socket.write(encodeWsText(JSON.stringify({ id: msg.id, result })));
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        getLastTyped: () => lastTyped,
        getDialogAccepted: () => dialogAccepted,
        getTinyPng: () => tinyPng,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("browser_cdp, browser_exec, browser_dialog & encrypted browser_vault work end-to-end over RFC 6455 WS", async () => {
  assert.ok(!redactCdpUrl("ws://user:secret@127.0.0.1:9222/devtools?token=abc").includes("secret"));
  assert.ok(!redactCdpUrl("ws://user:secret@127.0.0.1:9222/devtools?token=abc").includes("abc"));

  const mock = await startMockCdpServer();
  const store = new SessionStore();
  const session = store.create({ cwd: tmpBase });
  const ctx = { session, store, config: {}, permissions: { check: async () => ({ allowed: true }) } };

  try {
    const conn = JSON.parse((await executeTool({ name: "browser_exec", args: { action: "connect", url: mock.url }, ctx })).output);
    assert.equal(conn.connected, true);

    const tabs = JSON.parse((await executeTool({ name: "browser_exec", args: { action: "tabs" }, ctx })).output);
    assert.equal(tabs[0].id, "tab1");

    await executeTool({ name: "browser_exec", args: { action: "navigate", url: "https://example.test/app" }, ctx });
    await new Promise((r) => setTimeout(r, 40));

    // Pending dialog captured automatically
    const dlgs = JSON.parse((await executeTool({ name: "browser_dialog", args: { action: "list" }, ctx })).output);
    assert.equal(dlgs.length, 1);
    assert.equal(dlgs[0].message, "Proceed?");
    const acc = await executeTool({ name: "browser_dialog", args: { action: "accept" }, ctx });
    assert.equal(acc.ok, true);
    assert.equal(mock.getDialogAccepted(), true);

    const ev = JSON.parse((await executeTool({ name: "browser_exec", args: { action: "eval", expression: "21*2" }, ctx })).output);
    assert.equal(ev, 42);

    const ct = JSON.parse((await executeTool({ name: "browser_exec", args: { action: "content" }, ctx })).output);
    assert.equal(ct.text, "Hello CDP");

    assert.equal((await executeTool({ name: "browser_exec", args: { action: "click", selector: "#go" }, ctx })).ok, true);
    assert.equal((await executeTool({ name: "browser_exec", args: { action: "type", selector: "#name", text: "Termux" }, ctx })).ok, true);
    assert.equal(mock.getLastTyped(), "Termux");

    // Screenshot binary round-trips cleanly without corruption
    const shotPath = path.join(tmpBase, "shot.png");
    const shot = await executeTool({ name: "browser_exec", args: { action: "screenshot", outPath: shotPath }, ctx });
    assert.equal(shot.ok, true);
    assert.deepEqual(fs.readFileSync(shotPath), mock.getTinyPng());

    // Raw CDP redacts secrets in text methods and skips redaction on binary methods
    const rawVer = await executeTool({ name: "browser_cdp", args: { method: "Browser.getVersion" }, ctx });
    assert.ok(!rawVer.output.includes("1234567890abcdefghijklmn"));
    const rawShot = JSON.parse((await executeTool({ name: "browser_cdp", args: { method: "Page.captureScreenshot" }, ctx })).output);
    assert.equal(rawShot.dataBytes, mock.getTinyPng().length);

    // Encrypted AES-256-GCM vault never reveals password
    const saved = await executeTool({ name: "browser_vault", args: { action: "save", domain: "example.test", username: "alice", password: "vault-password-999" }, ctx });
    assert.ok(!saved.output.includes("vault-password-999"));
    const vaultRaw = fs.readFileSync(path.join(process.env.VICTORCODE_DATA_DIR, "browser-vault.json"), "utf8");
    assert.ok(!vaultRaw.includes("vault-password-999"));
    const filled = await executeTool({ name: "browser_vault", args: { action: "fill", domain: "example.test" }, ctx });
    assert.equal(filled.ok, true);
    assert.ok(!filled.output.includes("vault-password-999"));
    assert.equal(mock.getLastTyped(), "vault-password-999");

    assert.equal((await executeTool({ name: "browser_vault", args: { action: "delete", domain: "example.test" }, ctx })).ok, true);
    await cdpSession.close();
  } finally {
    await cdpSession.close();
    await mock.close();
  }
});

test("machine status & text_to_speech handle missing binaries cleanly", async () => {
  const store = new SessionStore();
  const session = store.create({ cwd: tmpBase });
  const ctx = { session, store, config: {}, permissions: { check: async () => ({ allowed: true }) } };
  const m = JSON.parse((await executeTool({ name: "machine", args: { action: "status" }, ctx })).output);
  assert.equal(typeof m.sshAvailable, "boolean");
  const tts = await executeTool({ name: "text_to_speech", args: { text: "hello", provider: "local" }, ctx });
  assert.equal(typeof tts.ok, "boolean");
});

test("live Chromium launch() connects with keepProc=true when a local binary is present", async (t) => {
  const { findChromiumBinary } = await import("../src/browser-cdp.js");
  const bin = findChromiumBinary();
  if (!bin) return t.skip("No local Chromium binary installed");
  const store = new SessionStore();
  const session = store.create({ cwd: tmpBase });
  const ctx = { session, store, config: {}, permissions: { check: async () => ({ allowed: true }) } };
  try {
    const st = await cdpSession.launch({ port: 9341, headless: true, url: "data:text/html,<title>KeepProc</title><h1>OK</h1>" });
    assert.equal(st.connected, true);
    assert.ok(st.launchedPid > 0);
    const ver = JSON.parse((await executeTool({ name: "browser_cdp", args: { method: "Browser.getVersion" }, ctx })).output);
    assert.ok(ver.product);
  } finally {
    await cdpSession.close();
  }
});
