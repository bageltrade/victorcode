// Ported from NousResearch/hermes-agent:
//   - tools/skill_manager_tool.py  (agent-managed procedural memory / SKILL.md CRUD)
//   - agent/learning_graph.py      ("learning made visible" graph of skills + memory)
// Pure Node.js ESM, zero dependencies, 32-bit Termux safe.

import fs from "node:fs";
import path from "node:path";
import { ensureDir, getConfigDir, getDataDir } from "./brand.js";
import { formatSkillScanReport, scanSkillContent } from "./security.js";
import { loadMemoryStore } from "./memory.js";

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function getUsagePath() {
  return path.join(getDataDir(), "skill-usage.json");
}

export function getUserSkillsDir() {
  return path.join(getConfigDir(), "skills");
}

function readUsage() {
  try {
    const p = getUsagePath();
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, "utf8")) || {};
  } catch {
    return {};
  }
}

function writeUsage(data) {
  const p = getUsagePath();
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}

export function recordSkillUsage(name, event = "used") {
  if (!name) return;
  const usage = readUsage();
  const key = String(name);
  const prev = usage[key] || { useCount: 0, createdAt: null, lastUsedAt: null, lastPatchedAt: null };
  const now = new Date().toISOString();
  if (event === "used") {
    prev.useCount = (prev.useCount || 0) + 1;
    prev.lastUsedAt = now;
  } else if (event === "created") {
    prev.createdAt = now;
    prev.lastPatchedAt = now;
  } else if (event === "patched") {
    prev.lastPatchedAt = now;
  }
  usage[key] = prev;
  try { writeUsage(usage); } catch { /* ignore */ }
}

export function parseFrontmatter(content) {
  const raw = String(content || "");
  if (!raw.startsWith("---\n") && !raw.startsWith("---\r\n")) {
    return { meta: {}, body: raw };
  }
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return { meta: {}, body: raw };
  const fmText = raw.slice(4, end);
  const body = raw.slice(end + 4).replace(/^\r?\n/, "");
  const meta = {};
  for (const line of fmText.split(/\r?\n/)) {
    const m = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    } else if (val.startsWith("[") && val.endsWith("]")) {
      val = val.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    }
    meta[m[1]] = val;
  }
  return { meta, body };
}

function buildSkillMarkdown({ name, description, body, category, relatedSkills }) {
  const lines = ["---", `name: ${name}`];
  if (description) lines.push(`description: ${JSON.stringify(String(description))}`);
  if (category) lines.push(`category: ${category}`);
  if (Array.isArray(relatedSkills) && relatedSkills.length) {
    lines.push(`related_skills: [${relatedSkills.join(", ")}]`);
  }
  lines.push("created_by: agent", "---", "", String(body || "").trim(), "");
  return lines.join("\n");
}

function walkSkillFiles(rootDir, source, out = []) {
  if (!fs.existsSync(rootDir)) return out;
  let entries;
  try { entries = fs.readdirSync(rootDir, { withFileTypes: true }); } catch { return out; }
  for (const ent of entries) {
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) {
      const skillFile = path.join(full, "SKILL.md");
      if (fs.existsSync(skillFile)) {
        out.push({ name: ent.name, path: skillFile, dir: full, source });
      } else {
        walkSkillFiles(full, source, out);
      }
    }
  }
  return out;
}

export function listSkillsDetailed(cwd = process.cwd()) {
  const usage = readUsage();
  const raw = [];
  walkSkillFiles(path.join(cwd, ".victorcode", "skills"), "project", raw);
  walkSkillFiles(path.join(cwd, ".opencode", "skills"), "project", raw);
  walkSkillFiles(getUserSkillsDir(), "user", raw);

  const seen = new Set();
  const skills = [];
  for (const item of raw) {
    if (seen.has(item.name)) continue;
    seen.add(item.name);
    let content = "";
    try { content = fs.readFileSync(item.path, "utf8"); } catch { continue; }
    const { meta, body } = parseFrontmatter(content);
    const u = usage[item.name] || {};
    const rel = Array.isArray(meta.related_skills)
      ? meta.related_skills
      : typeof meta.related_skills === "string"
        ? meta.related_skills.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
    skills.push({
      name: meta.name || item.name,
      dirName: item.name,
      path: item.path,
      dir: item.dir,
      source: item.source,
      category: meta.category || path.basename(path.dirname(item.dir)),
      description: meta.description || body.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#"))?.slice(0, 140) || "",
      relatedSkills: rel,
      createdBy: meta.created_by || null,
      useCount: u.useCount || 0,
      lastUsedAt: u.lastUsedAt || null,
      createdAt: u.createdAt || null,
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function validateSkillName(name) {
  const n = String(name || "").trim();
  if (!n || !SLUG_RE.test(n) || n.includes("..") || n.includes("/") || n.includes("\\")) {
    throw new Error(`Invalid skill name "${name}". Use letters, digits, '-', '_', or '.'.`);
  }
  return n;
}

export function createSkill({ name, description = "", content = "", category = "", relatedSkills = [], scope = "user", cwd = process.cwd(), trustLevel = "agent-created" }) {
  const safeName = validateSkillName(name);
  const safeCat = category ? validateSkillName(category) : "";
  const root = scope === "project" ? path.join(cwd, ".victorcode", "skills") : getUserSkillsDir();
  const dir = safeCat ? path.join(root, safeCat, safeName) : path.join(root, safeName);
  const targetFile = path.join(dir, "SKILL.md");

  const fullText = String(content || "").startsWith("---\n")
    ? String(content)
    : buildSkillMarkdown({ name: safeName, description, body: content, category: safeCat, relatedSkills });

  const scan = scanSkillContent([{ file: "SKILL.md", content: fullText }], { skillName: safeName, source: trustLevel, trustLevel });
  if (scan.decision === "block" || scan.decision === "ask") {
    return {
      ok: false,
      blocked: true,
      scan,
      error: `Skill rejected by skills-guard:\n${formatSkillScanReport(scan)}`,
    };
  }

  ensureDir(dir);
  fs.writeFileSync(targetFile, fullText, "utf8");
  recordSkillUsage(safeName, "created");
  return { ok: true, name: safeName, path: targetFile, scan };
}

export function patchSkill({ name, oldText, newText, cwd = process.cwd(), trustLevel = "agent-created" }) {
  const skills = listSkillsDetailed(cwd);
  const found = skills.find((s) => s.name === name || s.dirName === name);
  if (!found) return { ok: false, error: `Skill not found: ${name}` };

  const current = fs.readFileSync(found.path, "utf8");
  if (!current.includes(oldText)) {
    return { ok: false, error: `old_text not found inside skill "${name}".` };
  }
  const updated = current.replace(oldText, newText);
  const scan = scanSkillContent([{ file: "SKILL.md", content: updated }], { skillName: found.name, source: trustLevel, trustLevel });
  if (scan.decision === "block" || scan.decision === "ask") {
    return { ok: false, blocked: true, scan, error: `Skill patch rejected by skills-guard:\n${formatSkillScanReport(scan)}` };
  }
  fs.writeFileSync(found.path, updated, "utf8");
  recordSkillUsage(found.name, "patched");
  return { ok: true, name: found.name, path: found.path, scan };
}

export function editSkill({ name, content, cwd = process.cwd(), trustLevel = "agent-created" }) {
  const skills = listSkillsDetailed(cwd);
  const found = skills.find((s) => s.name === name || s.dirName === name);
  if (!found) return { ok: false, error: `Skill not found: ${name}` };
  const scan = scanSkillContent([{ file: "SKILL.md", content }], { skillName: found.name, source: trustLevel, trustLevel });
  if (scan.decision === "block" || scan.decision === "ask") {
    return { ok: false, blocked: true, scan, error: `Skill edit rejected by skills-guard:\n${formatSkillScanReport(scan)}` };
  }
  fs.writeFileSync(found.path, String(content), "utf8");
  recordSkillUsage(found.name, "patched");
  return { ok: true, name: found.name, path: found.path, scan };
}

export function deleteSkill(name, cwd = process.cwd()) {
  const skills = listSkillsDetailed(cwd);
  const found = skills.find((s) => s.name === name || s.dirName === name);
  if (!found) return { ok: false, error: `Skill not found: ${name}` };
  const resolved = path.resolve(found.dir);
  const allowedRoots = [path.resolve(getUserSkillsDir()), path.resolve(cwd, ".victorcode", "skills"), path.resolve(cwd, ".opencode", "skills")];
  if (!allowedRoots.some((r) => resolved.startsWith(r + path.sep))) {
    return { ok: false, error: `Refusing to delete skill outside managed skills roots: ${resolved}` };
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  return { ok: true, name: found.name, deletedDir: resolved };
}

export function scanAllSkills(cwd = process.cwd()) {
  return listSkillsDetailed(cwd).map((s) => {
    const content = fs.readFileSync(s.path, "utf8");
    const trust = s.createdBy === "agent" ? "agent-created" : s.source === "project" ? "community" : "community";
    return scanSkillContent([{ file: "SKILL.md", content }], { skillName: s.name, source: s.source, trustLevel: trust });
  });
}

function tokenizeWords(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !["this", "that", "with", "from", "have", "will", "your", "when", "then", "into"].includes(w)),
  );
}

// Learning graph: skills + MEMORY.md + USER.md nodes with lexical/declared links
export function buildLearningGraph(cwd = process.cwd(), config = {}) {
  const skills = listSkillsDetailed(cwd);
  const mem = loadMemoryStore(config).list();
  const nodes = [];
  const edges = [];

  const skillTokens = new Map();
  for (const s of skills) {
    nodes.push({ id: `skill:${s.name}`, type: "skill", label: s.name, category: s.category, useCount: s.useCount, source: s.source });
    skillTokens.set(s.name, tokenizeWords(`${s.name} ${s.description} ${s.category}`));
    for (const rel of s.relatedSkills || []) {
      edges.push({ from: `skill:${s.name}`, to: `skill:${rel}`, kind: "related_skill" });
    }
  }

  for (const target of ["memory", "user"]) {
    const entries = mem[target]?.entries || [];
    entries.forEach((entry, idx) => {
      const id = `${target}:${idx}`;
      nodes.push({ id, type: target, label: entry.slice(0, 72) });
      const etok = tokenizeWords(entry);
      for (const [sname, stok] of skillTokens.entries()) {
        let overlap = 0;
        for (const w of etok) if (stok.has(w)) overlap++;
        if (overlap >= 2) {
          edges.push({ from: id, to: `skill:${sname}`, kind: "lexical_overlap", weight: overlap });
        }
      }
    });
  }

  return { generatedAt: new Date().toISOString(), nodes, edges };
}
