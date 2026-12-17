import { loadAgents } from "./agents.js";
import { discoverInstructions } from "./config.js";
import { PermissionManager } from "./permissions.js";
import { generateCompletion } from "./providers.js";
import { BUILTIN_TOOL_DEFS, executeTool } from "./tools.js";
import { loadMemoryStore } from "./memory.js";
import { RepetitionGuard, REPETITION_LOOP_INTERRUPTED } from "./security.js";
import { saveTrajectory } from "./trajectory.js";

function buildSystemPrompt(agent, session, instructions, config) {
  const parts = [agent.system || ""];
  parts.push(
    `\nEnvironment:\n- Working directory: ${session.cwd}\n- Platform: ${process.platform} (${process.arch})\n- Date: ${new Date().toISOString().slice(0, 10)}`
  );
  // Frozen session-start curated memory snapshot (prefix cache stays intact mid-session)
  if (session.memorySnapshot?.block) {
    parts.push(`\n${session.memorySnapshot.block}`);
  }
  if (session.todos?.length) {
    parts.push(`\nCurrent Todo List:\n${session.todos.map((t) => `- [${t.status}] ${t.content}`).join("\n")}`);
  }
  for (const ins of instructions) {
    parts.push(`\n--- Instructions from ${ins.path} ---\n${ins.content}`);
  }
  if (Array.isArray(config.instructions) && config.instructions.length) {
    parts.push(`\n--- Configured Instructions ---\n${config.instructions.join("\n")}`);
  }
  return parts.filter(Boolean).join("\n");
}

function compactMessages(messages) {
  if (messages.length <= 16) return messages;
  const head = messages.slice(0, 2);
  const dropped = messages.slice(2, -10);
  const tail = messages.slice(-10);
  const summaryLines = dropped
    .filter((m) => m.role === "user" || (m.role === "assistant" && m.content))
    .slice(-10)
    .map((m) => `[${m.role}] ${String(m.content || "").replace(/\s+/g, " ").slice(0, 140)}`);
  return [
    ...head,
    {
      role: "user",
      content: `[Compacted context — ${dropped.length} earlier messages summarized]\n${summaryLines.join("\n")}`,
    },
    ...tail,
  ];
}

export async function runAgentTurn({
  session,
  userPrompt,
  store,
  config = {},
  auth = {},
  mcp = null,
  autoApprove = false,
  askPermission = null,
  askUser = null,
  onEvent = null,
  signal = null,
  depth = 0,
  allowedTools = null,
}) {
  const agents = loadAgents(config, session.cwd);
  const agent = agents[session.agent] || agents.build;
  const instructions = discoverInstructions(session.cwd);
  // Capture frozen MEMORY.md + USER.md snapshot once per session (Hermes prefix-cache invariant)
  if (!session.memorySnapshot) {
    try {
      session.memorySnapshot = loadMemoryStore(config).createFrozenSnapshot();
    } catch {
      session.memorySnapshot = { capturedAt: new Date().toISOString(), memory: "", user: "", block: "" };
    }
  }
  const permissions = new PermissionManager({
    configPermissions: config.permission,
    agentPermissions: agent.permissions,
    autoApprove: autoApprove || config.autoApprove,
    askHandler: askPermission,
  });

  // Append user message
  session.messages.push({
    role: "user",
    content: userPrompt,
    timestamp: new Date().toISOString(),
  });
  if (session.title === "New session" && userPrompt.trim()) {
    const clean = userPrompt.trim().replace(/\s+/g, " ").split(" ").slice(0, 6).join(" ");
    session.title = clean.length > 48 ? `${clean.slice(0, 45)}...` : clean;
  }
  store.save(session);
  onEvent?.({ type: "session", session: { id: session.id, title: session.title, agent: session.agent, model: session.model } });

  const mcpTools = mcp ? mcp.getToolDefs() : [];
  const allTools = [...BUILTIN_TOOL_DEFS, ...mcpTools];
  // Only offer tools permitted for this agent (keeps Plan/Explore crisp and saves tokens!)
  const allowSet = Array.isArray(allowedTools) ? new Set(allowedTools) : null;
  const visibleTools = allTools.filter((t) => {
    if (allowSet && !allowSet.has(t.name)) return false;
    return permissions.evaluate(t.name.startsWith("mcp_") ? "mcp" : t.name, "*") !== "deny" || t.name === "edit" || t.name === "write";
  });

  const maxSteps = Math.max(1, Number(config.maxSteps || 30));
  const recentToolSigs = [];
  let finalText = "";

  const runSubagent = async ({ agent: subAgentId, prompt: subPrompt, cwd: subCwd = null }) => {
    if (depth >= 2) return "Subagent depth limit reached (max 2).";
    const child = store.create({
      title: `[${subAgentId}] ${subPrompt.slice(0, 32)}`,
      agent: subAgentId,
      model: session.model,
      cwd: subCwd || session.cwd,
      parentId: session.id,
    });
    const out = await runAgentTurn({
      session: child,
      userPrompt: subPrompt,
      store,
      config,
      auth,
      mcp,
      autoApprove,
      askPermission,
      askUser,
      onEvent: (e) => onEvent?.({ ...e, subagent: subAgentId }),
      signal,
      depth: depth + 1,
      allowedTools,
    });
    return out.text || "(subagent returned no text)";
  };

  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) {
      onEvent?.({ type: "aborted" });
      break;
    }

    const threshold = Number(config.compactionThreshold || 24);
    const workingMessages = session.messages.length > threshold ? compactMessages(session.messages) : session.messages;
    const system = buildSystemPrompt(agent, session, instructions, config);

    onEvent?.({ type: "step_start", step: step + 1, agent: agent.id, model: session.model });

    const t0 = Date.now();
    const repGuard = new RepetitionGuard();
    const stepAbort = new AbortController();
    const onOuterAbort = () => stepAbort.abort();
    if (signal) {
      if (signal.aborted) stepAbort.abort();
      else signal.addEventListener("abort", onOuterAbort, { once: true });
    }
    let completion;
    try {
      completion = await generateCompletion({
        modelRef: session.model,
        system,
        messages: workingMessages,
        tools: visibleTools,
        config,
        auth,
        cwd: session.cwd,
        signal: stepAbort.signal,
        onDelta: (delta) => {
          if (delta.type === "text" && config.repetitionGuard !== false && repGuard.feed(delta.text)) {
            stepAbort.abort();
            return;
          }
          onEvent?.({ type: "delta", kind: delta.type, text: delta.text });
        },
      });
    } catch (err) {
      if (repGuard.tripped) {
        completion = { text: REPETITION_LOOP_INTERRUPTED, reasoning: "", toolCalls: [], usage: {}, model: { ref: session.model } };
      } else {
        throw err;
      }
    } finally {
      if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
    if (repGuard.tripped) {
      completion.text = REPETITION_LOOP_INTERRUPTED;
      completion.toolCalls = [];
      onEvent?.({ type: "warning", message: REPETITION_LOOP_INTERRUPTED });
    }
    const durationMs = Math.max(1, Date.now() - t0);
    const outTok = completion.usage?.outputTokens || 0;
    const tps = durationMs >= 100 && outTok > 0 ? Number((outTok / (durationMs / 1000)).toFixed(1)) : 0;

    session.stats.turns = (session.stats.turns || 0) + 1;
    session.stats.inputTokens = (session.stats.inputTokens || 0) + (completion.usage?.inputTokens || 0);
    session.stats.outputTokens = (session.stats.outputTokens || 0) + outTok;
    session.stats.costUsd = (session.stats.costUsd || 0) + (completion.usage?.costUsd || 0);

    const assistantMsg = {
      role: "assistant",
      agent: agent.id,
      content: completion.text || "",
      reasoning: completion.reasoning || "",
      toolCalls: completion.toolCalls || [],
      model: completion.model?.ref || session.model,
      durationMs,
      tps,
      usage: completion.usage,
      timestamp: new Date().toISOString(),
    };
    session.messages.push(assistantMsg);
    store.save(session);
    finalText = completion.text || finalText;

    onEvent?.({
      type: "assistant",
      text: assistantMsg.content,
      reasoning: assistantMsg.reasoning,
      toolCalls: assistantMsg.toolCalls,
      usage: completion.usage,
    });

    if (!assistantMsg.toolCalls.length) break;

    // Doom-loop protection (3 identical consecutive tool calls)
    for (const tc of assistantMsg.toolCalls) {
      const sig = `${tc.name}:${JSON.stringify(tc.arguments)}`;
      recentToolSigs.push(sig);
      if (recentToolSigs.length > 6) recentToolSigs.shift();
      const repeats = recentToolSigs.filter((x) => x === sig).length;

      let result;
      if (repeats >= 3) {
        result = { ok: false, output: `Doom-loop guard triggered: ${tc.name} called 3 times with identical arguments. Try a different approach.` };
      } else {
        onEvent?.({ type: "tool_start", id: tc.id, name: tc.name, arguments: tc.arguments });
        result = await executeTool({
          name: tc.name,
          args: tc.arguments,
          ctx: { session, store, permissions, mcp, askUser, runSubagent, signal, config },
        });
      }

      session.stats.toolCalls = (session.stats.toolCalls || 0) + 1;
      session.messages.push({
        role: "tool",
        toolCallId: tc.id,
        name: tc.name,
        content: result.output,
        ok: result.ok,
        timestamp: new Date().toISOString(),
      });
      store.save(session);
      onEvent?.({ type: "tool_end", id: tc.id, name: tc.name, ok: result.ok, output: result.output });
    }
  }

  if (config.saveTrajectories) {
    try { saveTrajectory(session); } catch { /* ignore */ }
  }
  onEvent?.({ type: "done", text: finalText, stats: session.stats });
  return { text: finalText, session };
}
