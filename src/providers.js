import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { USER_AGENT } from "./brand.js";
import { resolveModel, resolveProviderKey, PROVIDER_META } from "./models-catalog.js";

function parseSseLines(buffer) {
  const events = [];
  const parts = buffer.split(/\r?\n\r?\n/);
  const remainder = parts.pop() ?? "";
  for (const part of parts) {
    let event = null;
    const dataLines = [];
    for (const line of part.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length) {
      events.push({ event, data: dataLines.join("\n") });
    }
  }
  return { events, remainder };
}

function normalizeErrorText(status, text, model) {
  let msg = text;
  try {
    const parsed = JSON.parse(text);
    msg = parsed?.error?.message || parsed?.message || text;
    if (status === 429 && (parsed?.error?.type === "FreeUsageLimitError" || /free usage limit/i.test(msg))) {
      return (
        `${msg}\n` +
        `Tip: Switch to another free provider in VictorCode:\n` +
        `  • OpenRouter free models: victorcode auth login openrouter  (then --model openrouter/<id>:free)\n` +
        `  • Google Gemini free tier: victorcode auth login google   (then --model google/gemini-2.5-flash)\n` +
        `  • Groq free tier:          victorcode auth login groq     (then --model groq/llama-3.3-70b-versatile)\n` +
        `  • Your OpenCode key:       victorcode auth login opencode\n` +
        `  • Local Ollama / llama.cpp: --model ollama/qwen2.5-coder:7b\n` +
        `  • Offline demo mode:       --model mock/victorcode-demo`
      );
    }
  } catch {
    // plain text
  }
  return `Provider ${model.providerID} (${model.id}) returned HTTP ${status}: ${String(msg).slice(0, 600)}`;
}

function toOpenAIMessages(system, messages) {
  const out = [];
  if (system) out.push({ role: "system", content: system });
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: String(m.content || "") });
    } else if (m.role === "assistant") {
      const msg = { role: "assistant", content: m.content || null };
      if (m.toolCalls?.length) {
        msg.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments || {}),
          },
        }));
      }
      out.push(msg);
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: String(m.content ?? ""),
      });
    }
  }
  return out;
}

function toOpenAITools(tools) {
  return (tools || []).map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters || { type: "object", properties: {} },
    },
  }));
}

async function streamOpenAIChat({ model, apiKey, system, messages, tools, onDelta, signal }) {
  const url = `${model.baseURL.replace(/\/$/, "")}/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
    ...(model.headers || {}),
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (model.providerID === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/anomalyco/opencode";
    headers["X-Title"] = "VictorCode";
  }

  const body = {
    model: model.requestModel || model.id,
    messages: toOpenAIMessages(system, messages),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools?.length) body.tools = toOpenAITools(tools);

  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
  if (!res.ok) {
    throw new Error(normalizeErrorText(res.status, await res.text(), model));
  }

  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  // Fallback if server ignores stream:true and replies with JSON
  if (ctype.includes("application/json")) {
    const data = await res.json();
    const choice = data.choices?.[0]?.message || {};
    const text = choice.content || "";
    const reasoning = choice.reasoning_content || "";
    if (reasoning) onDelta?.({ type: "reasoning", text: reasoning });
    if (text) onDelta?.({ type: "text", text });
    const toolCalls = (choice.tool_calls || []).map((tc) => ({
      id: tc.id || `call_${crypto.randomBytes(4).toString("hex")}`,
      name: tc.function?.name || "",
      arguments: safeJsonParse(tc.function?.arguments),
    }));
    return {
      text,
      reasoning,
      toolCalls,
      usage: {
        inputTokens: data.usage?.prompt_tokens || 0,
        outputTokens: data.usage?.completion_tokens || 0,
      },
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let reasoning = "";
  const tcMap = new Map();
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseLines(buf);
    buf = remainder;
    for (const evt of events) {
      if (evt.data === "[DONE]") continue;
      let chunk;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens || inputTokens;
        outputTokens = chunk.usage.completion_tokens || outputTokens;
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.reasoning_content) {
        reasoning += delta.reasoning_content;
        onDelta?.({ type: "reasoning", text: delta.reasoning_content });
      }
      if (typeof delta.content === "string" && delta.content) {
        text += delta.content;
        onDelta?.({ type: "text", text: delta.content });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const prev = tcMap.get(idx) || { id: "", name: "", args: "" };
          if (tc.id) prev.id = tc.id;
          if (tc.function?.name) prev.name += tc.function.name;
          if (tc.function?.arguments) prev.args += tc.function.arguments;
          tcMap.set(idx, prev);
        }
      }
    }
  }

  const toolCalls = Array.from(tcMap.values())
    .filter((tc) => tc.name)
    .map((tc) => ({
      id: tc.id || `call_${crypto.randomBytes(4).toString("hex")}`,
      name: tc.name,
      arguments: safeJsonParse(tc.args),
    }));

  return { text, reasoning, toolCalls, usage: { inputTokens, outputTokens } };
}

async function streamOpenAIResponses({ model, apiKey, system, messages, tools, onDelta, signal }) {
  const url = `${model.baseURL.replace(/\/$/, "")}/responses`;
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
    ...(model.headers || {}),
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const input = [];
  for (const m of messages) {
    if (m.role === "user") {
      input.push({ role: "user", content: String(m.content || "") });
    } else if (m.role === "assistant") {
      if (m.content) input.push({ role: "assistant", content: m.content });
      for (const tc of m.toolCalls || []) {
        input.push({
          type: "function_call",
          call_id: tc.id,
          name: tc.name,
          arguments: JSON.stringify(tc.arguments || {}),
        });
      }
    } else if (m.role === "tool") {
      input.push({ type: "function_call_output", call_id: m.toolCallId, output: String(m.content ?? "") });
    }
  }

  const body = {
    model: model.id,
    instructions: system || undefined,
    input,
    stream: true,
  };
  if (tools?.length) {
    body.tools = tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters || { type: "object", properties: {} },
    }));
  }

  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(normalizeErrorText(res.status, await res.text(), model));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let reasoning = "";
  const toolCalls = [];
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseLines(buf);
    buf = remainder;
    for (const evt of events) {
      if (evt.data === "[DONE]") continue;
      let chunk;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.type === "response.output_text.delta" && chunk.delta) {
        text += chunk.delta;
        onDelta?.({ type: "text", text: chunk.delta });
      } else if (chunk.type === "response.reasoning_summary_text.delta" && chunk.delta) {
        reasoning += chunk.delta;
        onDelta?.({ type: "reasoning", text: chunk.delta });
      } else if (chunk.type === "response.output_item.done" && chunk.item?.type === "function_call") {
        toolCalls.push({
          id: chunk.item.call_id || chunk.item.id || `call_${crypto.randomBytes(4).toString("hex")}`,
          name: chunk.item.name,
          arguments: safeJsonParse(chunk.item.arguments),
        });
      } else if (chunk.type === "response.completed" && chunk.response?.usage) {
        inputTokens = chunk.response.usage.input_tokens || 0;
        outputTokens = chunk.response.usage.output_tokens || 0;
      }
    }
  }
  return { text, reasoning, toolCalls, usage: { inputTokens, outputTokens } };
}

async function streamAnthropicMessages({ model, apiKey, system, messages, tools, onDelta, signal }) {
  const url = `${model.baseURL.replace(/\/$/, "")}/messages`;
  const headers = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
    "User-Agent": USER_AGENT,
    ...(model.headers || {}),
  };
  if (apiKey) headers["x-api-key"] = apiKey;

  const antMsgs = [];
  for (const m of messages) {
    if (m.role === "user") {
      antMsgs.push({ role: "user", content: [{ type: "text", text: String(m.content || "") }] });
    } else if (m.role === "assistant") {
      const blocks = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls || []) {
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments || {} });
      }
      if (blocks.length) antMsgs.push({ role: "assistant", content: blocks });
    } else if (m.role === "tool") {
      const prev = antMsgs[antMsgs.length - 1];
      const block = { type: "tool_result", tool_use_id: m.toolCallId, content: String(m.content ?? "") };
      if (prev && prev.role === "user" && prev.content.some((b) => b.type === "tool_result")) {
        prev.content.push(block);
      } else {
        antMsgs.push({ role: "user", content: [block] });
      }
    }
  }

  const body = {
    model: model.id,
    max_tokens: Math.min(model.outputLimit || 8192, 8192),
    system: system || undefined,
    messages: antMsgs,
    stream: true,
  };
  if (tools?.length) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters || { type: "object", properties: {} },
    }));
  }

  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(normalizeErrorText(res.status, await res.text(), model));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let reasoning = "";
  const blocks = new Map();
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseLines(buf);
    buf = remainder;
    for (const evt of events) {
      let chunk;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.type === "message_start" && chunk.message?.usage) {
        inputTokens = chunk.message.usage.input_tokens || 0;
      } else if (chunk.type === "message_delta" && chunk.usage) {
        outputTokens = chunk.usage.output_tokens || outputTokens;
      } else if (chunk.type === "content_block_start") {
        if (chunk.content_block?.type === "tool_use") {
          blocks.set(chunk.index, { id: chunk.content_block.id, name: chunk.content_block.name, args: "" });
        }
      } else if (chunk.type === "content_block_delta") {
        if (chunk.delta?.type === "text_delta" && chunk.delta.text) {
          text += chunk.delta.text;
          onDelta?.({ type: "text", text: chunk.delta.text });
        } else if (chunk.delta?.type === "thinking_delta" && chunk.delta.thinking) {
          reasoning += chunk.delta.thinking;
          onDelta?.({ type: "reasoning", text: chunk.delta.thinking });
        } else if (chunk.delta?.type === "input_json_delta" && blocks.has(chunk.index)) {
          blocks.get(chunk.index).args += chunk.delta.partial_json || "";
        }
      }
    }
  }

  const toolCalls = Array.from(blocks.values()).map((b) => ({
    id: b.id || `call_${crypto.randomBytes(4).toString("hex")}`,
    name: b.name,
    arguments: safeJsonParse(b.args),
  }));

  return { text, reasoning, toolCalls, usage: { inputTokens, outputTokens } };
}

async function streamGoogleGemini({ model, apiKey, system, messages, tools, onDelta, signal }) {
  if (!apiKey) throw new Error("Google Gemini requires GEMINI_API_KEY (run: victorcode auth login google)");
  const base = (model.baseURL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
  const url = `${base}/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  for (const m of messages) {
    if (m.role === "user") {
      contents.push({ role: "user", parts: [{ text: String(m.content || "") }] });
    } else if (m.role === "assistant") {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls || []) {
        parts.push({ functionCall: { name: tc.name, args: tc.arguments || {} } });
      }
      if (parts.length) contents.push({ role: "model", parts });
    } else if (m.role === "tool") {
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: m.name || "tool", response: { result: String(m.content ?? "") } } }],
      });
    }
  }

  const body = { contents };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (tools?.length) {
    body.tools = [{
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters || { type: "object", properties: {} },
      })),
    }];
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(normalizeErrorText(res.status, await res.text(), model));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  const toolCalls = [];
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseLines(buf);
    buf = remainder;
    for (const evt of events) {
      let chunk;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.usageMetadata) {
        inputTokens = chunk.usageMetadata.promptTokenCount || inputTokens;
        outputTokens = chunk.usageMetadata.candidatesTokenCount || outputTokens;
      }
      for (const part of chunk.candidates?.[0]?.content?.parts || []) {
        if (typeof part.text === "string" && part.text) {
          text += part.text;
          onDelta?.({ type: "text", text: part.text });
        } else if (part.functionCall) {
          toolCalls.push({
            id: `call_${crypto.randomBytes(4).toString("hex")}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args || {},
          });
        }
      }
    }
  }
  return { text, reasoning: "", toolCalls, usage: { inputTokens, outputTokens } };
}

// Deterministic offline demo backend for testing tool loops, UI, and CI without network/keys
async function streamMock({ messages, onDelta, cwd }) {
  const last = messages[messages.length - 1];
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const prompt = String(lastUser?.content || "");

  if (last?.role === "tool") {
    const snippet = String(last.content || "").slice(0, 320);
    const out = `[Offline Demo Mode] I ran \`${last.name}\` and got:\n\n\`\`\`\n${snippet}\n\`\`\`\n\nEverything in VictorCode's tool loop, permissions, and session persistence is working. Connect a real provider or free API key (OpenRouter :free, Google Gemini, Groq, OpenCode, or local Ollama/llama.cpp) to code with a live LLM.`;
    onDelta?.({ type: "reasoning", text: "Summarizing tool execution result in offline demo mode." });
    onDelta?.({ type: "text", text: out });
    return { text: out, reasoning: "Summarizing tool execution result in offline demo mode.", toolCalls: [], usage: { inputTokens: 60, outputTokens: 55 } };
  }

  // Trigger a harmless tool call if the prompt asks to list/glob/read files
  const readMatch = prompt.match(/read\s+([^\s]+)/i);
  if (readMatch) {
    onDelta?.({ type: "reasoning", text: `Offline demo mode: calling read on ${readMatch[1]}` });
    return {
      text: "",
      reasoning: `Offline demo mode: calling read on ${readMatch[1]}`,
      toolCalls: [{ id: `mock_${crypto.randomBytes(3).toString("hex")}`, name: "read", arguments: { filePath: readMatch[1] } }],
      usage: { inputTokens: 30, outputTokens: 15 },
    };
  }
  if (/\b(list|files|glob|explore|dir)\b/i.test(prompt)) {
    onDelta?.({ type: "reasoning", text: "Offline demo mode: inspecting workspace files with glob." });
    return {
      text: "",
      reasoning: "Offline demo mode: inspecting workspace files with glob.",
      toolCalls: [{ id: `mock_${crypto.randomBytes(3).toString("hex")}`, name: "glob", arguments: { pattern: "*" } }],
      usage: { inputTokens: 30, outputTokens: 15 },
    };
  }

  const targetDir = cwd || process.cwd();
  const entries = (() => {
    try { return fs.readdirSync(targetDir).slice(0, 8).join(", "); } catch { return "(unavailable)"; }
  })();
  const out = `[Offline Demo Mode — VictorCode v1.0.0]\n\nYou asked: "${prompt.slice(0, 200)}"\nWorking directory: \`${path.basename(targetDir)}\` (entries: ${entries})\n\nTry:\n- Ask me to \`list files\` or \`read package.json\` to watch live tool execution\n- Run \`victorcode models --free\` to inspect the 75+ free models catalog\n- Run \`victorcode auth login openrouter\` or \`google\` or \`groq\` for live free-tier coding`;
  onDelta?.({ type: "reasoning", text: "Offline demo mode responding without network access." });
  onDelta?.({ type: "text", text: out });
  return { text: out, reasoning: "Offline demo mode responding without network access.", toolCalls: [], usage: { inputTokens: 25, outputTokens: 70 } };
}

function safeJsonParse(str) {
  if (!str) return {};
  if (typeof str === "object") return str;
  try { return JSON.parse(str); } catch { return { raw: str }; }
}

export async function generateCompletion({ modelRef, system, messages, tools, onDelta, signal, config = {}, auth = {}, cwd }) {
  const model = resolveModel(modelRef, { config, auth });
  const apiKey = resolveProviderKey(model.providerID, config, auth);

  if (model.api === "mock" || model.providerID === "mock") {
    return streamMock({ messages, onDelta, cwd });
  }
  if (!model.baseURL) {
    throw new Error(`No baseURL configured for provider "${model.providerID}". Configure it in victorcode.json or choose a built-in provider.`);
  }
  if (!apiKey && !PROVIDER_META[model.providerID]?.local) {
    const envHint = PROVIDER_META[model.providerID]?.env?.[0] || `${model.providerID.toUpperCase()}_API_KEY`;
    throw new Error(
      `Missing API key for provider "${model.providerID}". Run: victorcode auth login ${model.providerID} (or set ${envHint}).`
    );
  }

  let res;
  if (model.api === "messages") {
    res = await streamAnthropicMessages({ model, apiKey, system, messages, tools, onDelta, signal });
  } else if (model.api === "responses") {
    res = await streamOpenAIResponses({ model, apiKey, system, messages, tools, onDelta, signal });
  } else if (model.api === "google" || model.api === "generate-content") {
    res = await streamGoogleGemini({ model, apiKey, system, messages, tools, onDelta, signal });
  } else {
    res = await streamOpenAIChat({ model, apiKey, system, messages, tools, onDelta, signal });
  }

  const costUsd =
    ((res.usage?.inputTokens || 0) / 1_000_000) * (model.costInput || 0) +
    ((res.usage?.outputTokens || 0) / 1_000_000) * (model.costOutput || 0);

  return { ...res, model, usage: { ...(res.usage || {}), costUsd } };
}
