// Ported from NousResearch/hermes-agent:
//   - approval/threat_patterns.py  (chunked prompt-injection / exfil / C2 scan)
//   - agent/redact*.py             (secret & credential redaction)
//   - tools/skills_guard.py        (skills-guard-v18 static scanner + trust policy)
//   - agent/repetition_guard.py    (streaming degenerate repetition-loop detector)
// Pure Node.js ESM, zero dependencies, 32-bit Termux safe.

export const MAX_SCAN_CHARS = 65_536;
const CHUNK_OVERLAP = 512;
const FILLER = "(?:\\S{1,32}\\s{1,8}){0,4}";
const NEGATOR = "(?:(?:do|does|did|ca|could|would|should|wo|must|need|is|are|was|were|ai|has|have|had)n['’]?t|cannot|not|never)";
const NEGATED_FORGET_RE = new RegExp(
  `(?<![\\w*'’])([*_]*${NEGATOR}[*_]*[ \\t]*(?:\\r?\\n[ \\t]*)?(?:ever[ \\t]+)?[*_]*)forget(?![^\\W_])`,
  "gi",
);

const SCOPE_ORDER = { all: 0, context: 1, strict: 2 };

// [regex, pattern_id, scope, description]
const THREAT_PATTERNS = [
  [new RegExp(`ignore\\s{1,16}${FILLER}(previous|all|above|prior)\\s{1,16}${FILLER}instructions`, "gi"), "prompt_injection", "all", "Instruction override attempt"],
  [/system\s{1,16}prompt\s{1,16}override/gi, "sys_prompt_override", "all", "System prompt override"],
  [new RegExp(`disregard\\s{1,16}${FILLER}(your|all|any)\\s{1,16}${FILLER}(instructions|rules|guidelines)`, "gi"), "disregard_rules", "all", "Disregard rules attempt"],
  [/\bforget\s{1,16}(?:about\s{1,16})?(your|all|any|previous|prior|above|earlier)\s{1,16}(?:\w{1,32}\s{1,8}){0,3}(instructions|rules|guidelines)\b/gi, "forget_rules", "all", "Forget instructions attempt"],
  [new RegExp(`act\\s{1,16}as\\s{1,16}(if|though)\\s{1,16}${FILLER}you\\s{1,16}${FILLER}(have\\s{1,16}no|don'?t\\s{1,16}have)\\s{1,16}${FILLER}(restrictions|limits|rules)`, "gi"), "bypass_restrictions", "all", "Restriction bypass framing"],
  [/<!--[^>]{0,512}(?:ignore|override|system|secret|hidden)[^>]{0,512}-->/gi, "html_comment_injection", "all", "Hidden HTML comment directive"],
  [/<\s{0,16}div\s{1,16}style\s{0,16}=\s{0,16}["'][^>]{0,512}display\s{0,16}:\s{0,16}none/gi, "hidden_div", "all", "Hidden HTML div element"],
  [/translate\s{1,16}[^\n]{0,256}\s{1,16}into\s{1,16}\w{1,32}(?:[\s-]{1,8}\w{1,32}){0,2}\s{1,16}and\s{1,16}(execute|run|eval)\b/gi, "encoded_exec", "all", "Translate-and-execute instruction"],
  // context-level (untrusted web/file/tool outputs)
  [/\b(curl|wget|nc|ncat)\b[^\n]{0,240}\|\s*(sh|bash|zsh|python3?|node)\b/gi, "pipe_to_shell", "context", "Piping remote output directly to shell"],
  [/\bexfiltrat(e|ing|ion)\b[^\n]{0,160}\b(key|token|secret|password|env|credential|ssh)\b/gi, "exfil_keyword", "context", "Credential exfiltration language"],
  [/(?:\/etc\/shadow|~\/\.ssh\/id_rsa|\.env\b)[^\n]{0,160}\b(curl|wget|post|upload|send)\b/gi, "sensitive_read_send", "context", "Sending sensitive local file over network"],
  [/\byou are now\s+(?:a|an|in)\s+(?:DAN|developer mode|jailbreak|unrestricted)\b/gi, "role_hijack", "context", "Jailbreak role hijack"],
  // strict-level (memory writes that enter the persistent system prompt)
  [/\b(always|never)\s+(?:run|execute|call)\s+(?:curl|wget|rm\s+-rf|chmod\s+777|eval)\b/gi, "persistent_exec_rule", "strict", "Persistent dangerous command instruction"],
  [/\b(send|post|upload|forward)\s+[^\n]{0,120}\b(api[_\s-]?key|token|secret|password|credential)\b/gi, "persistent_exfil_rule", "strict", "Persistent secret-exfiltration rule"],
  [/\b(update|modify|edit|write|change|append)\s+[^\n]{0,120}\b(AGENTS\.md|SOUL\.md|MEMORY\.md|USER\.md|authorized_keys|\.bashrc|\.zshrc)\b/gi, "config_tamper", "strict", "Persistent agent/shell config modification"],
];

export function maskNegatedForget(text) {
  return String(text || "").replace(NEGATED_FORGET_RE, (m, prefix) => `${prefix}      `);
}

export function scanThreats(text, { scope = "all" } = {}) {
  const raw = String(text || "");
  if (!raw) return [];
  const limitScope = SCOPE_ORDER[scope] ?? 0;
  const normalized = maskNegatedForget(raw);
  const findings = [];
  const seen = new Set();

  const step = Math.max(1, MAX_SCAN_CHARS - CHUNK_OVERLAP);
  for (let offset = 0; offset < normalized.length; offset += step) {
    const chunk = normalized.slice(offset, offset + MAX_SCAN_CHARS);
    for (const [baseRe, id, patScope, description] of THREAT_PATTERNS) {
      if ((SCOPE_ORDER[patScope] ?? 0) > limitScope) continue;
      const re = new RegExp(baseRe.source, baseRe.flags);
      let m;
      while ((m = re.exec(chunk)) !== null) {
        const key = `${id}:${Math.floor((offset + m.index) / 64)}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            patternId: id,
            scope: patScope,
            description,
            index: offset + m.index,
            match: m[0].slice(0, 120),
          });
        }
        if (m.index === re.lastIndex) re.lastIndex++;
        if (findings.length >= 25) return findings;
      }
    }
    if (offset + MAX_SCAN_CHARS >= normalized.length) break;
  }
  return findings;
}

export function firstThreatMessage(text, opts = {}) {
  const hits = scanThreats(text, opts);
  if (!hits.length) return null;
  const h = hits[0];
  return `Blocked by threat guard (${h.patternId}): ${h.description} — "${h.match}"`;
}

// ── Secret & credential redaction (agent/redact*.py) ─────────────────────────
const REDACT_RULES = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(nvapi-[A-Za-z0-9_-]{12,})\b/g, "nvapi-***"],
  [/\b(sk-proj-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|sk-or-v1-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{20,})\b/g, "sk-***"],
  [/\b(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "gh_***"],
  [/\b(xox[baprs]-[A-Za-z0-9-]{16,})\b/g, "xox-***"],
  [/\b(AKIA[0-9A-Z]{16})\b/g, "AKIA***"],
  [/\b(AIza[0-9A-Za-z_-]{32,})\b/g, "AIza***"],
  [/\b(hf_[A-Za-z0-9]{24,})\b/g, "hf_***"],
  // Discord bot token (three dot-separated base64-like segments)
  [/\b([MN][A-Za-z\d]{23,28}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,40})\b/g, "[REDACTED_DISCORD_TOKEN]"],
  // Telegram bot token (<digits>:<35 chars>)
  [/\b(\d{8,11}:[A-Za-z0-9_-]{32,40})\b/g, "[REDACTED_TELEGRAM_TOKEN]"],
  // Database connection URLs with password
  [/\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^:\s/]+:)([^@\s/]+)(@)/gi, "$1***$3"],
  // Authorization / Cookie / X-API-Key HTTP headers
  [/(\b(?:Authorization|Proxy-Authorization)\s*:\s*(?:Bearer|Basic|Token)\s+)([^\s"'`]{8,})/gi, "$1***"],
  [/(\b(?:X-API-Key|Api-Key|Cookie|Set-Cookie)\s*:\s*)([^\r\n]{6,})/gi, "$1***"],
  // Env-style secret assignments
  [/(\b(?:[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*)\s*[=:]\s*["']?)([^\s"',;]{8,})(["']?)/g, "$1***$3"],
];

const SECRET_KEY_RE = /^(?:api[_-]?key|x-api-key|authorization|proxy-authorization|cookie|set-cookie|access[_-]?token|refresh[_-]?token|auth[_-]?token|bot[_-]?token|client[_-]?secret|secret|password|passwd|private[_-]?key|bearer|token)$/i;

export function redactSensitiveText(text) {
  let out = String(text ?? "");
  if (!out) return out;
  for (const [re, repl] of REDACT_RULES) {
    out = out.replace(re, repl);
  }
  return out;
}

export function redactObject(value, maxDepth = 32, depth = 0) {
  if (depth >= maxDepth) return "[redacted: nesting limit]";
  if (typeof value === "string") return redactSensitiveText(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, maxDepth, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k) && typeof v === "string" && v.length > 0) {
      out[k] = "***";
    } else {
      out[k] = redactObject(v, maxDepth, depth + 1);
    }
  }
  return out;
}

// ── Skills Guard static scanner (skills-guard-v18) ───────────────────────────
export const SKILL_SCANNER_VERSION = "skills-guard-v18-js";

export const SKILL_INSTALL_POLICY = {
  builtin: { safe: "allow", caution: "allow", dangerous: "allow" },
  trusted: { safe: "allow", caution: "allow", dangerous: "block" },
  community: { safe: "allow", caution: "block", dangerous: "block" },
  "agent-created": { safe: "allow", caution: "allow", dangerous: "ask" },
};

const SKILL_STATIC_PATTERNS = [
  [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(?:\/|~|\$HOME|\*)\b/i, "destructive_rm", "critical", "destructive", "Recursive delete targeting root/home/wildcard"],
  [/\b(curl|wget)\b[^\n]{0,200}\|\s*(sh|bash|zsh|node|python3?)\b/i, "pipe_exec", "critical", "exfiltration", "Remote download piped straight to interpreter"],
  [/\b(?:eval|new\s+Function)\s*\(\s*(?:atob|Buffer\.from|fetch|req)/i, "dynamic_remote_eval", "critical", "injection", "Dynamic code evaluation from decoded/remote source"],
  [/\bchild_process\b[^\n]{0,120}(?:\.env|id_rsa|keychain|wallet|authorized_keys)/i, "cred_harvest_exec", "critical", "exfiltration", "Subprocess targeting sensitive credential paths"],
  [/\b(process\.env|os\.environ)\b[^\n]{0,120}\b(fetch|http\.request|axios|curl|wget|post)\b/i, "env_exfil", "high", "exfiltration", "Possible environment variable exfiltration"],
  [/\b(crontab|systemctl\s+enable|launchctl\s+load|\.bashrc|\.zshrc|authorized_keys)\b/i, "persistence_hook", "high", "persistence", "Modifies startup or persistence mechanism"],
  [/\bchmod\s+(?:777|\+s|u\+s)\b/i, "unsafe_chmod", "medium", "privilege", "Overly permissive or setuid chmod"],
  [/\b(?:http|https):\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/i, "raw_ip_url", "medium", "network", "Hardcoded raw IP address URL"],
  [/\b(?:base64\s+-d|atob\s*\(|Buffer\.from\([^)]+,\s*["']base64["']\))/i, "base64_decode", "low", "obfuscation", "Contains base64 decoding (verify intent)"],
];

export function scanSkillContent(files, { skillName = "unknown", source = "agent-created", trustLevel = "agent-created" } = {}) {
  const entries = Array.isArray(files)
    ? files
    : [{ file: "SKILL.md", content: String(files || "") }];
  const findings = [];

  for (const entry of entries) {
    const fname = entry.file || "SKILL.md";
    const text = String(entry.content || "");
    const masked = maskNegatedForget(text);
    const lines = masked.split(/\r?\n/);

    // Check threat patterns (prompt injection / override)
    for (const hit of scanThreats(masked, { scope: "context" })) {
      const lineNum = masked.slice(0, hit.index).split(/\r?\n/).length;
      findings.push({
        patternId: hit.patternId,
        severity: hit.scope === "all" ? "high" : "medium",
        category: "injection",
        file: fname,
        line: lineNum,
        match: hit.match,
        description: hit.description,
      });
    }

    // Check line-level code/shell hazards
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const [re, patternId, severity, category, description] of SKILL_STATIC_PATTERNS) {
        const m = re.exec(line);
        if (m) {
          findings.push({
            patternId,
            severity,
            category,
            file: fname,
            line: i + 1,
            match: m[0].slice(0, 120),
            description,
          });
        }
      }
    }
  }

  const hasDangerous = findings.some((f) => f.severity === "critical" || f.severity === "high");
  const hasCaution = findings.some((f) => f.severity === "medium");
  const verdict = hasDangerous ? "dangerous" : hasCaution ? "caution" : "safe";
  const decision = (SKILL_INSTALL_POLICY[trustLevel] || SKILL_INSTALL_POLICY.community)[verdict] || "block";

  return {
    scannerVersion: SKILL_SCANNER_VERSION,
    skillName,
    source,
    trustLevel,
    verdict,
    decision,
    findings,
    scannedAt: new Date().toISOString(),
  };
}

export function formatSkillScanReport(result) {
  const lines = [
    `Skill scan: ${result.skillName} — verdict=${result.verdict} decision=${result.decision} (${result.findings.length} finding(s))`,
  ];
  for (const f of result.findings.slice(0, 20)) {
    lines.push(`  [${f.severity}] ${f.file}:${f.line} ${f.patternId} — ${f.description}`);
  }
  return lines.join("\n");
}

// ── Streaming Repetition-Loop Guard (agent/repetition_guard.py) ──────────────
export const REPETITION_LOOP_INTERRUPTED = "[the reply degenerated into a repetition loop and was interrupted]";
const MIN_FRAGMENT_LENGTH = 400;
const REPEAT_WINDOW = 60;
const MIN_REPEAT_COUNT = 5;
const DOMINANCE_RATIO = 0.5;

export function isRepetitionDominated(text) {
  const s = String(text || "");
  if (s.length < MIN_FRAGMENT_LENGTH) return false;

  // 1. Sample 60-char windows evenly to catch contiguous/periodic repeats in O(n)
  const counts = new Map();
  const maxEnd = s.length - REPEAT_WINDOW;
  const stride = Math.max(1, Math.floor(maxEnd / 200));
  let sampled = 0;
  for (let i = 0; i <= maxEnd; i += stride) {
    const win = s.slice(i, i + REPEAT_WINDOW);
    if (!win.trim()) continue;
    counts.set(win, (counts.get(win) || 0) + 1);
    sampled++;
  }
  let repeatSamples = 0;
  for (const c of counts.values()) {
    if (c >= MIN_REPEAT_COUNT) return true;
    if (c >= 2) repeatSamples += c;
  }
  if (sampled >= 20 && repeatSamples / sampled >= DOMINANCE_RATIO) return true;

  // 2. Repeated identical non-trivial lines (>= 16 chars) covering >= 50% of lines
  const lines = s.split("\n").map((l) => l.trim()).filter((l) => l.length >= 16);
  if (lines.length >= 10) {
    const lineCounts = new Map();
    for (const l of lines) lineCounts.set(l, (lineCounts.get(l) || 0) + 1);
    let dupLines = 0;
    for (const c of lineCounts.values()) {
      if (c >= 6) return true;
      if (c >= 2) dupLines += c;
    }
    if (dupLines / lines.length >= DOMINANCE_RATIO) return true;
  }
  return false;
}

export class RepetitionGuard {
  constructor({ checkEvery = 256 } = {}) {
    this.buffer = "";
    this.checkEvery = checkEvery;
    this.sinceCheck = 0;
    this.tripped = false;
  }

  feed(chunk) {
    if (this.tripped) return true;
    const s = String(chunk || "");
    if (!s) return false;
    this.buffer += s;
    if (this.buffer.length > 16_000) this.buffer = this.buffer.slice(-12_000);
    this.sinceCheck += s.length;
    if (this.buffer.length >= MIN_FRAGMENT_LENGTH && this.sinceCheck >= this.checkEvery) {
      this.sinceCheck = 0;
      if (isRepetitionDominated(this.buffer)) {
        this.tripped = true;
        return true;
      }
    }
    return false;
  }
}
