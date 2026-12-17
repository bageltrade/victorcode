import { spawn } from "node:child_process";
import readline from "node:readline";
import { APP_NAME, APP_VERSION, USER_AGENT } from "./brand.js";

const PROTOCOL_VERSION = "2025-06-18";

class StdioMcpConnection {
  constructor(name, spec) {
    this.name = name;
    this.spec = spec;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
    this.closed = false;
  }

  async connect() {
    const [cmd, ...args] = Array.isArray(this.spec.command)
      ? this.spec.command
      : [this.spec.command, ...(this.spec.args || [])];
    this.proc = spawn(cmd, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...(this.spec.env || {}) },
    });
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on("line", (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
    this.proc.on("exit", () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error(`MCP server "${this.name}" exited`));
      }
      this.pending.clear();
    });

    await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: APP_NAME.toLowerCase(), version: APP_VERSION },
    });
    this.notify("notifications/initialized", {});
    const list = await this.request("tools/list", {});
    this.tools = (list?.tools || []).map((t) => ({ ...t, server: this.name }));
    return this.tools;
  }

  notify(method, params) {
    if (this.closed || !this.proc?.stdin.writable) return;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  request(method, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      if (this.closed || !this.proc?.stdin.writable) {
        return reject(new Error(`MCP server "${this.name}" is closed`));
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`MCP request "${method}" timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args || {} });
    const text = (res?.content || [])
      .map((c) => (c.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n");
    return { isError: Boolean(res?.isError), text: text || JSON.stringify(res) };
  }

  async close() {
    this.closed = true;
    try { this.proc?.kill(); } catch { /* ignore */ }
  }
}

class HttpMcpConnection {
  constructor(name, spec) {
    this.name = name;
    this.spec = spec;
    this.nextId = 1;
    this.sessionId = null;
    this.tools = [];
  }

  async rpc(method, params) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": USER_AGENT,
      ...(this.spec.headers || {}),
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const res = await fetch(this.spec.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${await res.text()}`);
    const body = await res.text();
    let msg;
    if (body.trim().startsWith("{")) {
      msg = JSON.parse(body);
    } else {
      const line = body.split(/\r?\n/).find((l) => l.startsWith("data:"));
      if (!line) throw new Error("Empty SSE response from MCP server");
      msg = JSON.parse(line.slice(5).trim());
    }
    if (msg.error) throw new Error(msg.error.message || JSON.stringify(msg.error));
    return msg.result;
  }

  async connect() {
    await this.rpc("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: APP_NAME.toLowerCase(), version: APP_VERSION },
    });
    const list = await this.rpc("tools/list", {});
    this.tools = (list?.tools || []).map((t) => ({ ...t, server: this.name }));
    return this.tools;
  }

  async callTool(name, args) {
    const res = await this.rpc("tools/call", { name, arguments: args || {} });
    const text = (res?.content || [])
      .map((c) => (c.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n");
    return { isError: Boolean(res?.isError), text: text || JSON.stringify(res) };
  }

  async close() {
    // stateless HTTP close
  }
}

export class McpManager {
  constructor(mcpConfig = {}) {
    this.mcpConfig = mcpConfig || {};
    this.connections = new Map();
    this.errors = new Map();
  }

  async connectAll() {
    const entries = Object.entries(this.mcpConfig).filter(([, spec]) => spec && spec.enabled !== false);
    await Promise.all(
      entries.map(async ([name, spec]) => {
        try {
          const conn = spec.type === "remote" || spec.url ? new HttpMcpConnection(name, spec) : new StdioMcpConnection(name, spec);
          await conn.connect();
          this.connections.set(name, conn);
          this.errors.delete(name);
        } catch (err) {
          this.errors.set(name, err.message);
        }
      })
    );
    return this.status();
  }

  getToolDefs() {
    const defs = [];
    for (const [server, conn] of this.connections) {
      for (const t of conn.tools) {
        const safeServer = server.replace(/[^a-zA-Z0-9_]/g, "_");
        const safeName = t.name.replace(/[^a-zA-Z0-9_]/g, "_");
        defs.push({
          name: `mcp_${safeServer}_${safeName}`,
          mcpServer: server,
          mcpTool: t.name,
          description: `[MCP ${server}] ${t.description || t.name}`,
          parameters: t.inputSchema || { type: "object", properties: {} },
        });
      }
    }
    return defs;
  }

  async callTool(fullName, args) {
    const def = this.getToolDefs().find((d) => d.name === fullName);
    if (!def) throw new Error(`Unknown MCP tool: ${fullName}`);
    const conn = this.connections.get(def.mcpServer);
    if (!conn) throw new Error(`MCP server not connected: ${def.mcpServer}`);
    return conn.callTool(def.mcpTool, args);
  }

  status() {
    return Object.entries(this.mcpConfig).map(([name, spec]) => ({
      name,
      type: spec.url || spec.type === "remote" ? "remote" : "stdio",
      enabled: spec.enabled !== false,
      connected: this.connections.has(name),
      toolCount: this.connections.get(name)?.tools.length || 0,
      error: this.errors.get(name) || null,
    }));
  }

  async closeAll() {
    await Promise.all(Array.from(this.connections.values()).map((c) => c.close()));
    this.connections.clear();
  }
}
