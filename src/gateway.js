// Ported from NousResearch/hermes-agent:
//   - gateway/platforms/ (pure-fetch HTTP messaging adapters: Telegram, Discord, Slack, ntfy)
//   - gateway/pairing.py + toolsets.py (_HERMES_WEBHOOK_SAFE_TOOLS)
// Pure Node.js ESM, zero npm dependencies, zero native addons, 32-bit Termux safe.

import crypto from "node:crypto";
import { loadMemoryStore } from "./memory.js";
import { listJobs } from "./cron.js";
import { redactSensitiveText } from "./security.js";

// Untrusted inbound webhook payloads only ever receive read/web/clarify tools.
export const WEBHOOK_SAFE_TOOLS = Object.freeze(["read", "glob", "grep", "webfetch", "websearch", "session_search", "file_diff"]);

export function getGatewayConfig(env = process.env, config = {}) {
  const gw = config.gateway || {};
  const allowedRaw = env.TELEGRAM_ALLOWED_CHATS || gw.telegramAllowedChats || "";
  const allowedChatIds = (Array.isArray(allowedRaw) ? allowedRaw : String(allowedRaw).split(","))
    .map((s) => String(s).trim())
    .filter(Boolean);
  return {
    telegramToken: env.TELEGRAM_BOT_TOKEN || gw.telegramToken || "",
    telegramAllowedChats: allowedChatIds,
    ntfyUrl: env.NTFY_URL || gw.ntfyUrl || "https://ntfy.sh",
    ntfyTopic: env.NTFY_TOPIC || gw.ntfyTopic || "",
    discordWebhookUrl: env.DISCORD_WEBHOOK_URL || gw.discordWebhookUrl || "",
    slackWebhookUrl: env.SLACK_WEBHOOK_URL || gw.slackWebhookUrl || "",
    webhookSecret: env.GATEWAY_WEBHOOK_SECRET || gw.webhookSecret || "",
  };
}

export function getGatewayStatus(env = process.env, config = {}) {
  const c = getGatewayConfig(env, config);
  return {
    telegram: { configured: Boolean(c.telegramToken), allowedChats: c.telegramAllowedChats.length },
    ntfy: { configured: Boolean(c.ntfyTopic), topic: c.ntfyTopic || null },
    discordWebhook: { configured: Boolean(c.discordWebhookUrl) },
    slackWebhook: { configured: Boolean(c.slackWebhookUrl) },
    inboundWebhook: { secretConfigured: Boolean(c.webhookSecret), safeTools: WEBHOOK_SAFE_TOOLS },
  };
}

export function chunkText(text, maxLen = 4000) {
  const s = String(text || "");
  if (s.length <= maxLen) return [s];
  const parts = [];
  for (let i = 0; i < s.length; i += maxLen) parts.push(s.slice(i, i + maxLen));
  return parts;
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret) return true;
  if (!signatureHeader) return false;
  const sig = String(signatureHeader).trim();
  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const expected = `sha256=${expectedHex}`;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function sendNtfy(message, { title = "VictorCode", topic, url = "https://ntfy.sh" } = {}) {
  if (!topic) return { ok: false, error: "NTFY_TOPIC not configured." };
  const target = `${url.replace(/\/$/, "")}/${encodeURIComponent(topic)}`;
  const res = await fetch(target, {
    method: "POST",
    headers: { Title: title },
    body: redactSensitiveText(String(message || "")).slice(0, 4000),
  });
  return { ok: res.ok, status: res.status };
}

export async function sendDiscordWebhook(message, webhookUrl) {
  if (!webhookUrl) return { ok: false, error: "DISCORD_WEBHOOK_URL not configured." };
  const safe = redactSensitiveText(String(message || ""));
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: safe.slice(0, 1950) }),
  });
  return { ok: res.ok, status: res.status };
}

export async function sendSlackWebhook(message, webhookUrl) {
  if (!webhookUrl) return { ok: false, error: "SLACK_WEBHOOK_URL not configured." };
  const safe = redactSensitiveText(String(message || ""));
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: safe.slice(0, 3900) }),
  });
  return { ok: res.ok, status: res.status };
}

export async function sendNotification(message, { target = "all", title = "VictorCode", env = process.env, config = {} } = {}) {
  const c = getGatewayConfig(env, config);
  const results = {};
  if ((target === "all" || target === "ntfy") && c.ntfyTopic) {
    results.ntfy = await sendNtfy(message, { title, topic: c.ntfyTopic, url: c.ntfyUrl }).catch((e) => ({ ok: false, error: e.message }));
  }
  if ((target === "all" || target === "discord") && c.discordWebhookUrl) {
    results.discord = await sendDiscordWebhook(message, c.discordWebhookUrl).catch((e) => ({ ok: false, error: e.message }));
  }
  if ((target === "all" || target === "slack") && c.slackWebhookUrl) {
    results.slack = await sendSlackWebhook(message, c.slackWebhookUrl).catch((e) => ({ ok: false, error: e.message }));
  }
  return results;
}

export async function telegramApi(token, method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
  return data.result;
}

export async function startTelegramGateway({ token, allowedChats = [], onMessage, log = console.log, signal = null, config = {} }) {
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required to start the Telegram gateway.");
  const allowSet = new Set(allowedChats.map(String));
  let offset = 0;
  let stopped = false;

  if (signal) signal.addEventListener("abort", () => { stopped = true; }, { once: true });

  const sendReply = async (chatId, text) => {
    for (const part of chunkText(redactSensitiveText(text || "(empty response)"), 3950)) {
      await telegramApi(token, "sendMessage", { chat_id: chatId, text: part });
    }
  };

  log(`Telegram gateway polling started (${allowSet.size ? `${allowSet.size} allowed chat(s)` : "open — set TELEGRAM_ALLOWED_CHATS to restrict"})`);

  while (!stopped) {
    try {
      const updates = await telegramApi(token, "getUpdates", { offset, timeout: 25 });
      for (const u of updates || []) {
        offset = u.update_id + 1;
        const msg = u.message || u.edited_message;
        if (!msg?.text) continue;
        const chatId = String(msg.chat.id);
        if (allowSet.size > 0 && !allowSet.has(chatId)) {
          await sendReply(chatId, `Unauthorized chat_id=${chatId}. Add it to TELEGRAM_ALLOWED_CHATS.`);
          continue;
        }
        const text = msg.text.trim();
        if (text === "/help" || text === "/start") {
          await sendReply(chatId, "VictorCode Gateway\n/new — reset session\n/status — show runtime info\n/memory — show curated memory\n/cron — list scheduled jobs\nSend any prompt to run VictorCode.");
          continue;
        }
        if (text === "/memory") {
          const m = loadMemoryStore(config).list();
          await sendReply(chatId, `MEMORY (${m.memory.chars}/${m.memory.limit})\n${m.memory.entries.join("\n§\n") || "(empty)"}\n\nUSER (${m.user.chars}/${m.user.limit})\n${m.user.entries.join("\n§\n") || "(empty)"}`);
          continue;
        }
        if (text === "/cron") {
          const jobs = listJobs();
          await sendReply(chatId, jobs.length ? jobs.map((j) => `${j.id} [${j.paused ? "paused" : "active"}] ${j.parsed?.display || j.schedule} — ${j.prompt.slice(0, 60)}`).join("\n") : "No cron jobs scheduled.");
          continue;
        }
        const reply = await onMessage({ chatId, text, user: msg.from?.username || String(msg.from?.id || "") });
        await sendReply(chatId, reply);
      }
    } catch (err) {
      if (stopped) break;
      log(`Telegram poll warning: ${redactSensitiveText(err.message)}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
