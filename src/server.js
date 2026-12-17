import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { APP_NAME, APP_VERSION, getRuntimeSummary } from "./brand.js";
import { listVisibleAgents } from "./agents.js";
import { getCatalog } from "./models-catalog.js";
import { getTheme, listThemes } from "./themes.js";
import { runAgentTurn } from "./agent-loop.js";
import { executeTool } from "./tools.js";
import { renderWebUiHtml } from "./web-ui.js";
import { loadMemoryStore } from "./memory.js";
import { buildLearningGraph, listSkillsDetailed, scanAllSkills } from "./skills-manager.js";
import { createJob, CronScheduler, listExecutions, listJobs, pauseJob, removeJob, resumeJob, runJobNow } from "./cron.js";
import { exportTrajectoryJsonl } from "./trajectory.js";
import { getGatewayConfig, getGatewayStatus, sendNotification, verifyWebhookSignature, WEBHOOK_SAFE_TOOLS } from "./gateway.js";

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c.toString("utf8");
      if (data.length > 5 * 1024 * 1024) reject(new Error("Body too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

async function readBody(req) {
  const data = await readRawBody(req);
  if (!data.trim()) return {};
  try { return JSON.parse(data); } catch { throw new Error("Invalid JSON body"); }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function authorized(req, password) {
  if (!password) return true;
  const auth = req.headers.authorization || "";
  if (auth === `Bearer ${password}`) return true;
  if (auth.startsWith("Basic ")) {
    const decoded = Buffer.from(auth.slice(6), "base64").toString("utf8");
    const pass = decoded.split(":").slice(1).join(":");
    return pass === password;
  }
  return false;
}

export function startServer({
  store,
  config,
  auth,
  mcp,
  host = "0.0.0.0",
  port = 4096,
  password = process.env.VICTORCODE_PASSWORD || "",
  autoApprove = false,
}) {
  const sseClients = new Set();
  const pendingPerms = new Map();
  const aborts = new Map();

  const broadcast = (event) => {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try { res.write(line); } catch { sseClients.delete(res); }
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = decodeURIComponent(urlObj.pathname);
      const method = req.method || "GET";

      // Basic CORS for local tooling
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      if (method === "OPTIONS") { res.writeHead(204); return res.end(); }

      if (pathname === "/" || pathname === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(renderWebUiHtml({ appName: APP_NAME, version: APP_VERSION }));
      }

      if (pathname === "/api/health" && method === "GET") {
        return sendJson(res, 200, { ok: true, ...getRuntimeSummary() });
      }

      if (!authorized(req, password)) {
        res.setHeader("WWW-Authenticate", 'Basic realm="VictorCode"');
        return sendJson(res, 401, { error: "Unauthorized" });
      }

      if (pathname === "/api/event" && method === "GET") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`data: ${JSON.stringify({ type: "connected", app: APP_NAME })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      if (pathname === "/api/config" && method === "GET") {
        return sendJson(res, 200, { config });
      }

      if (pathname === "/api/agent" && method === "GET") {
        return sendJson(res, 200, { agents: listVisibleAgents(config, process.cwd()) });
      }

      if (pathname === "/api/model" && method === "GET") {
        const cat = getCatalog({ config, auth });
        return sendJson(res, 200, cat);
      }

      if (pathname === "/api/provider" && method === "GET") {
        const cat = getCatalog({ config, auth });
        return sendJson(res, 200, { providers: cat.providers, configured: cat.configuredProviders });
      }

      if (pathname === "/api/theme" && method === "GET") {
        return sendJson(res, 200, {
          themes: listThemes(),
          current: getTheme(config.theme || "victorcode", config.themeMode || "dark"),
        });
      }

      const themeMatch = pathname.match(/^\/api\/theme\/([^/]+)$/);
      if (themeMatch && method === "GET") {
        return sendJson(res, 200, getTheme(themeMatch[1], urlObj.searchParams.get("mode") || config.themeMode || "dark"));
      }

      if (pathname === "/api/mcp" && method === "GET") {
        return sendJson(res, 200, { servers: mcp ? mcp.status() : [], tools: mcp ? mcp.getToolDefs().length : 0 });
      }

      if (pathname === "/api/stats" && method === "GET") {
        return sendJson(res, 200, store.getGlobalStats());
      }

      if (pathname === "/api/command" && method === "GET") {
        return sendJson(res, 200, {
          commands: ["help", "build", "plan", "agent", "model", "free", "refresh", "theme", "new", "sessions", "fork", "undo", "diff", "todos", "mcp", "stats", "export", "memory", "cron", "trajectory", "security", "gateway"],
        });
      }

      // Hermes Agent REST endpoints (Memory, Skills Guard & Graph, Cron, Trajectory, Gateway & Safe Webhook)
      if (pathname === "/api/memory" && method === "GET") {
        return sendJson(res, 200, loadMemoryStore(config).list());
      }
      if (pathname === "/api/memory" && method === "POST") {
        const body = await readBody(req);
        const mem = loadMemoryStore(config);
        const target = body.target === "user" ? "user" : "memory";
        let r;
        if (body.action === "remove") r = mem.remove(target, body.old_text || body.content);
        else if (body.action === "patch") r = mem.patch(target, body.old_text, body.new_text);
        else r = mem.add(target, body.content);
        return sendJson(res, r.success ? 200 : 400, r);
      }

      if (pathname === "/api/skills" && method === "GET") {
        return sendJson(res, 200, { skills: listSkillsDetailed(process.cwd()) });
      }
      if (pathname === "/api/skills/graph" && method === "GET") {
        return sendJson(res, 200, buildLearningGraph(process.cwd(), config));
      }
      if (pathname === "/api/skills/scan" && method === "GET") {
        return sendJson(res, 200, { results: scanAllSkills(process.cwd()) });
      }

      if (pathname === "/api/cron" && method === "GET") {
        return sendJson(res, 200, { jobs: listJobs(), executions: listExecutions(30) });
      }
      if (pathname === "/api/cron" && method === "POST") {
        const body = await readBody(req);
        const job = createJob({ name: body.name, schedule: body.schedule, prompt: body.prompt, deliver: body.deliver || "local", cwd: body.cwd || process.cwd() });
        return sendJson(res, 201, job);
      }
      const cronMatch = pathname.match(/^\/api\/cron\/([^/]+)(?:\/([^/]+))?$/);
      if (cronMatch) {
        const [, cid, csub] = cronMatch;
        if (!csub && method === "DELETE") return sendJson(res, 200, { removed: removeJob(cid) });
        if (csub === "pause" && method === "POST") return sendJson(res, 200, pauseJob(cid) || { error: "not found" });
        if (csub === "resume" && method === "POST") return sendJson(res, 200, resumeJob(cid) || { error: "not found" });
        if (csub === "run" && method === "POST") {
          const r = await runJobNow(cid, async (job) => {
            const s = store.create({ title: `[cron] ${job.name}`, agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: job.cwd || process.cwd() });
            const out = await runAgentTurn({ session: s, userPrompt: job.prompt, store, config, auth, mcp, autoApprove: false });
            if (job.deliver && job.deliver !== "local") await sendNotification(out.text, { target: job.deliver, title: `Cron: ${job.name}`, config });
            return out;
          });
          return sendJson(res, r.ok ? 200 : 500, r);
        }
      }

      const trajMatch = pathname.match(/^\/api\/trajectory\/([^/]+)$/);
      if (trajMatch && method === "GET") {
        const s = store.get(trajMatch[1]);
        if (!s) return sendJson(res, 404, { error: "Session not found" });
        const fmt = urlObj.searchParams.get("format") === "sharegpt" ? "sharegpt" : "openai";
        res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(exportTrajectoryJsonl(s, { format: fmt }));
      }

      if (pathname === "/api/gateway/status" && method === "GET") {
        return sendJson(res, 200, getGatewayStatus(process.env, config));
      }

      if (pathname === "/api/webhook" && method === "POST") {
        const raw = await readRawBody(req);
        const gwCfg = getGatewayConfig(process.env, config);
        if (gwCfg.webhookSecret && !verifyWebhookSignature(raw, req.headers["x-hub-signature-256"], gwCfg.webhookSecret)) {
          return sendJson(res, 401, { error: "Invalid webhook signature" });
        }
        const body = raw.trim() ? JSON.parse(raw) : {};
        const prompt = String(body.prompt || body.text || body.message || "").trim();
        if (!prompt) return sendJson(res, 400, { error: "prompt/text/message required" });
        const s = store.create({ title: `[webhook] ${prompt.slice(0, 32)}`, agent: "explore", model: config.defaultModel || "opencode/big-pickle", cwd: process.cwd() });
        // Untrusted webhook payloads only get read/web tools (Hermes _HERMES_WEBHOOK_SAFE_TOOLS)
        const out = await runAgentTurn({ session: s, userPrompt: prompt, store, config, auth, mcp, autoApprove: false, allowedTools: WEBHOOK_SAFE_TOOLS });
        return sendJson(res, 200, { sessionId: s.id, text: out.text, safeTools: WEBHOOK_SAFE_TOOLS });
      }

      if (pathname === "/api/fs/list" && method === "GET") {
        const dir = path.resolve(process.cwd(), urlObj.searchParams.get("path") || ".");
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return sendJson(res, 404, { error: "Directory not found" });
        const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 200).map((e) => ({
          name: e.name,
          type: e.isDirectory() ? "dir" : "file",
        }));
        return sendJson(res, 200, { path: dir, entries });
      }

      if (pathname === "/api/session" && method === "GET") {
        return sendJson(res, 200, { sessions: store.list() });
      }

      if (pathname === "/api/session" && method === "POST") {
        const body = await readBody(req);
        const s = store.create({
          title: body.title || "New session",
          agent: body.agent || config.defaultAgent || "build",
          model: body.model || config.defaultModel || "opencode/big-pickle",
          cwd: body.cwd || process.cwd(),
        });
        broadcast({ type: "session_created", session: { id: s.id, title: s.title } });
        return sendJson(res, 201, s);
      }

      const sesMatch = pathname.match(/^\/api\/session\/([^/]+)(?:\/([^/]+))?$/);
      if (sesMatch) {
        const [, sid, sub] = sesMatch;
        const s = store.get(sid);
        if (!s) return sendJson(res, 404, { error: `Session not found: ${sid}` });

        if (!sub && method === "GET") return sendJson(res, 200, s);
        if (!sub && method === "DELETE") {
          store.delete(sid);
          return sendJson(res, 200, { deleted: true, id: sid });
        }
        if (sub === "undo" && method === "POST") {
          return sendJson(res, 200, store.undoLast(s));
        }
        if (sub === "redo" && method === "POST") {
          return sendJson(res, 200, store.redoLast(s));
        }
        if (sub === "rename" && method === "POST") {
          const body = await readBody(req);
          return sendJson(res, 200, store.rename(sid, body.title));
        }
        if (sub === "pin" && method === "POST") {
          return sendJson(res, 200, store.togglePin(sid));
        }
        if (sub === "archive" && method === "POST") {
          return sendJson(res, 200, store.toggleArchive(sid));
        }
        if (sub === "fork" && method === "POST") {
          return sendJson(res, 201, store.fork(sid));
        }
        if (sub === "diff" && method === "GET") {
          const r = await executeTool({ name: "file_diff", args: {}, ctx: { session: s, store, permissions: { check: async () => ({ allowed: true }) } } });
          return sendJson(res, 200, { diff: r.output });
        }
        if (sub === "export" && method === "GET") {
          res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
          return res.end(store.exportMarkdown(sid) || "");
        }
        if (sub === "abort" && method === "POST") {
          aborts.get(sid)?.abort();
          return sendJson(res, 200, { aborted: true });
        }
        if (sub === "message" && method === "POST") {
          const body = await readBody(req);
          if (!body.prompt) return sendJson(res, 400, { error: "prompt is required" });
          if (body.agent) s.agent = body.agent;
          if (body.model) s.model = body.model;
          const ac = new AbortController();
          aborts.set(sid, ac);

          const askPermission = async ({ action, resource, detail }) => {
            if (!sseClients.size) return "deny";
            const pid = `perm_${crypto.randomBytes(4).toString("hex")}`;
            return new Promise((resolve) => {
              const timer = setTimeout(() => { pendingPerms.delete(pid); resolve("deny"); }, 60000);
              pendingPerms.set(pid, (decision) => { clearTimeout(timer); resolve(decision); });
              broadcast({ type: "permission_request", id: pid, sessionId: sid, action, resource, detail });
            });
          };

          try {
            const out = await runAgentTurn({
              session: s,
              userPrompt: String(body.prompt),
              store,
              config,
              auth,
              mcp,
              autoApprove: Boolean(autoApprove || config.autoApprove),
              askPermission,
              signal: ac.signal,
              onEvent: (evt) => broadcast({ ...evt, sessionId: sid }),
            });
            return sendJson(res, 200, { text: out.text, session: out.session });
          } finally {
            aborts.delete(sid);
          }
        }
      }

      const permMatch = pathname.match(/^\/api\/permission\/([^/]+)$/);
      if (permMatch && method === "POST") {
        const body = await readBody(req);
        const cb = pendingPerms.get(permMatch[1]);
        if (!cb) return sendJson(res, 404, { error: "Permission prompt not found or expired" });
        pendingPerms.delete(permMatch[1]);
        cb(body.decision || "deny");
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  });

  const scheduler = new CronScheduler({
    intervalMs: 30_000,
    runner: async (job) => {
      const s = store.create({ title: `[cron] ${job.name}`, agent: config.defaultAgent || "build", model: config.defaultModel || "opencode/big-pickle", cwd: job.cwd || process.cwd() });
      const out = await runAgentTurn({ session: s, userPrompt: job.prompt, store, config, auth, mcp, autoApprove: false });
      if (job.deliver && job.deliver !== "local") await sendNotification(out.text, { target: job.deliver, title: `Cron: ${job.name}`, config });
      broadcast({ type: "cron_ran", jobId: job.id, name: job.name, ok: true });
      return out;
    },
  });
  server.on("close", () => scheduler.stop());

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, host, () => {
      scheduler.start();
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({ server, scheduler, host, port: actualPort, url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}` });
    });
  });
}
