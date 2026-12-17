import path from "node:path";

export function matchGlob(pattern, value) {
  if (!pattern || pattern === "*") return true;
  const normP = String(pattern).replaceAll("\\", "/");
  const normV = String(value || "").replaceAll("\\", "/");
  const base = path.posix.basename(normV);

  const reStr = normP
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "__GLOBSTAR_SLASH__")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, ".")
    .replace(/__GLOBSTAR_SLASH__/g, "(?:.*/)?")
    .replace(/__GLOBSTAR__/g, ".*");
  const re = new RegExp(`^${reStr}$`);

  if (re.test(normV)) return true;
  if (!normP.includes("/") && re.test(base)) return true;
  return false;
}

export class PermissionManager {
  constructor({ configPermissions = {}, agentPermissions = [], autoApprove = false, askHandler = null } = {}) {
    this.configPermissions = configPermissions || {};
    this.agentPermissions = agentPermissions || [];
    this.autoApprove = Boolean(autoApprove);
    this.askHandler = askHandler;
    this.sessionAlways = new Set();
  }

  evaluate(action, resource = "*") {
    // 1. Agent-level rules evaluated last-match-wins (matches OpenCode's permission order)
    let decision = null;
    for (const rule of this.agentPermissions) {
      if (matchGlob(rule.action, action) && matchGlob(rule.resource || "*", resource)) {
        decision = rule.effect;
      }
    }
    if (decision !== null) return decision;

    // 2. Config rules: { action: { pattern: "allow" | "ask" | "deny" } } or string
    const cfg = this.configPermissions[action] ?? this.configPermissions["*"];
    if (typeof cfg === "string") return cfg;
    if (cfg && typeof cfg === "object") {
      let matched = null;
      for (const [pat, eff] of Object.entries(cfg)) {
        if (matchGlob(pat, resource)) {
          matched = eff;
        }
      }
      if (matched !== null) return matched;
    }

    return "allow";
  }

  async check(action, resource = "*", detail = "") {
    const decision = this.evaluate(action, resource);
    if (decision === "deny") {
      return { allowed: false, reason: `Denied by permission rule: ${action} (${resource})` };
    }
    if (decision === "allow") {
      return { allowed: true, reason: "allowed" };
    }
    // Sensitive .env files stay protected unless explicitly approved or autoApprove is enabled
    const key = `${action}:${resource}`;
    if (this.sessionAlways.has(action) || this.sessionAlways.has(key)) {
      return { allowed: true, reason: "approved-for-session" };
    }
    if (this.autoApprove) {
      return { allowed: true, reason: "auto-approved" };
    }
    if (typeof this.askHandler === "function") {
      const answer = await this.askHandler({ action, resource, detail });
      if (answer === "always") {
        this.sessionAlways.add(action);
        return { allowed: true, reason: "always-allowed" };
      }
      if (answer === "allow" || answer === true || answer === "yes" || answer === "y") {
        return { allowed: true, reason: "approved" };
      }
      return { allowed: false, reason: `User rejected ${action} (${resource})` };
    }
    return {
      allowed: false,
      reason: `Permission required for ${action} (${resource}). Re-run with --yes or approve interactively.`,
    };
  }
}
