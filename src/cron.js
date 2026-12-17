// Ported from NousResearch/hermes-agent:
//   - cron/jobs.py + cron/scheduler.py + tools/cronjob_tools.py
// Pure-JS interval, natural-language, 5-field cron, and one-shot ISO scheduler
// (no croniter dependency, zero native addons, 32-bit Termux safe).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureDir, getDataDir } from "./brand.js";
import { firstThreatMessage } from "./security.js";

const DAY_NAMES = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const MONTH_NAMES = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function getCronDir() {
  return path.join(getDataDir(), "cron");
}
function getJobsPath() {
  return path.join(getCronDir(), "jobs.json");
}
function getExecutionsPath() {
  return path.join(getCronDir(), "executions.json");
}

function readJson(p, fallback) {
  try {
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(p, data) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

export function parseDurationMs(text) {
  const s = String(text || "").trim().toLowerCase();
  const m = /^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = m[2];
  if (u.startsWith("s")) return n * 1000;
  if (u.startsWith("m")) return n * 60_000;
  if (u.startsWith("h")) return n * 3_600_000;
  if (u.startsWith("d")) return n * 86_400_000;
  if (u.startsWith("w")) return n * 7 * 86_400_000;
  return null;
}

function parseClockTime(text) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(String(text || "").trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  const ampm = (m[3] || "").toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function parseCronField(field, min, max, nameMap = null) {
  const allowed = new Set();
  const parts = String(field || "").toLowerCase().split(",");
  for (const part of parts) {
    const [rangePart, stepStr] = part.split("/");
    const step = stepStr ? Number(stepStr) : 1;
    if (!Number.isInteger(step) || step <= 0) throw new Error(`Invalid cron step "${part}"`);

    const toNum = (tok) => {
      if (nameMap && tok in nameMap) return nameMap[tok];
      const v = Number(tok);
      if (!Number.isInteger(v)) throw new Error(`Invalid cron value "${tok}"`);
      return v;
    };

    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-");
        start = toNum(a);
        end = toNum(b);
      } else {
        start = toNum(rangePart);
        end = stepStr ? max : start;
      }
    }
    if (min === 0 && max === 6) {
      if (start === 7) start = 0;
      if (end === 7) end = 0;
    }
    if (start < min || end > max || start > end) {
      throw new Error(`Cron field out of range (${min}-${max}): "${part}"`);
    }
    for (let v = start; v <= end; v += step) allowed.add(v);
  }
  return allowed;
}

export function computeNextCronRun(expr, fromDate = new Date()) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`Expected 5-field cron expression, got "${expr}"`);
  const mins = parseCronField(parts[0], 0, 59);
  const hours = parseCronField(parts[1], 0, 23);
  const doms = parseCronField(parts[2], 1, 31);
  const months = parseCronField(parts[3], 1, 12, MONTH_NAMES);
  const dows = parseCronField(parts[4], 0, 6, DAY_NAMES);

  const cur = new Date(fromDate.getTime());
  cur.setSeconds(0, 0);
  cur.setMinutes(cur.getMinutes() + 1);

  const domWild = parts[2] === "*";
  const dowWild = parts[4] === "*";

  // Scan up to 366 days ahead
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const mon = cur.getMonth() + 1;
    if (!months.has(mon)) {
      cur.setMonth(cur.getMonth() + 1, 1);
      cur.setHours(0, 0, 0, 0);
      continue;
    }
    const dayMatch = domWild && dowWild
      ? true
      : domWild
        ? dows.has(cur.getDay())
        : dowWild
          ? doms.has(cur.getDate())
          : doms.has(cur.getDate()) || dows.has(cur.getDay());
    if (!dayMatch) {
      cur.setDate(cur.getDate() + 1);
      cur.setHours(0, 0, 0, 0);
      continue;
    }
    if (!hours.has(cur.getHours())) {
      cur.setHours(cur.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!mins.has(cur.getMinutes())) {
      cur.setMinutes(cur.getMinutes() + 1, 0, 0);
      continue;
    }
    return cur.toISOString();
  }
  throw new Error(`No matching run date within 366 days for cron "${expr}"`);
}

export function parseSchedule(schedule, { now = new Date() } = {}) {
  const original = String(schedule || "").trim();
  const lower = original.toLowerCase();
  if (!original) throw new Error("Schedule cannot be empty.");

  // Natural phrases: "every monday 9am", "weekdays at 9am", "daily at 08:30"
  const rest = lower.startsWith("every ") ? lower.slice(6).trim() : lower;
  let m;
  if ((m = /^(?:weekday|weekdays)\s+(?:at\s+)?(.+)$/.exec(rest))) {
    const t = parseClockTime(m[1]);
    if (t) {
      const expr = `${t.minute} ${t.hour} * * 1-5`;
      return { kind: "cron", expr, display: `weekdays at ${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`, nextRunAt: computeNextCronRun(expr, now) };
    }
  }
  if ((m = /^(?:day|daily)\s+(?:at\s+)?(.+)$/.exec(rest))) {
    const t = parseClockTime(m[1]);
    if (t) {
      const expr = `${t.minute} ${t.hour} * * *`;
      return { kind: "cron", expr, display: `daily at ${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`, nextRunAt: computeNextCronRun(expr, now) };
    }
  }
  if ((m = /^(sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday)\s+(?:at\s+)?(.+)$/.exec(rest))) {
    const t = parseClockTime(m[2]);
    if (t) {
      const dow = DAY_NAMES[m[1]];
      const expr = `${t.minute} ${t.hour} * * ${dow}`;
      return { kind: "cron", expr, display: `every ${m[1]} ${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`, nextRunAt: computeNextCronRun(expr, now) };
    }
  }

  // Intervals: "30m", "every 30m", "every 2 hours"
  const dur = parseDurationMs(rest);
  if (dur !== null) {
    return {
      kind: "interval",
      intervalMs: dur,
      display: `every ${rest}`,
      nextRunAt: new Date(now.getTime() + dur).toISOString(),
    };
  }

  // 5-field cron expression
  const parts = original.split(/\s+/);
  if (parts.length === 5 && parts.every((p) => /^[A-Za-z\d*,/-]+$/.test(p))) {
    return {
      kind: "cron",
      expr: original,
      display: `cron ${original}`,
      nextRunAt: computeNextCronRun(original, now),
    };
  }

  // One-shot ISO timestamp
  if (original.includes("T") || /^\d{4}-\d{2}-\d{2}/.test(original)) {
    const d = new Date(original);
    if (Number.isNaN(d.getTime())) throw new Error(`Invalid ISO timestamp: "${original}"`);
    return { kind: "once", runAt: d.toISOString(), display: `once at ${d.toISOString()}`, nextRunAt: d.toISOString() };
  }

  throw new Error(`Unrecognized schedule "${original}". Use e.g. "30m", "every 2h", "daily at 9am", "weekdays at 9am", "0 9 * * *", or ISO timestamp.`);
}

export function listJobs() {
  return readJson(getJobsPath(), []);
}

export function getJob(ref) {
  const jobs = listJobs();
  return jobs.find((j) => j.id === ref || j.name === ref) || null;
}

export function createJob({ name = "", schedule, prompt, deliver = "local", cwd = process.cwd() }) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) throw new Error("Cron job prompt cannot be empty.");
  const threat = firstThreatMessage(cleanPrompt, { scope: "context" });
  if (threat) throw new Error(`Cron prompt rejected: ${threat}`);

  const parsed = parseSchedule(schedule);
  const jobs = listJobs();
  const id = `cron_${crypto.randomBytes(4).toString("hex")}`;
  const job = {
    id,
    name: String(name || id).trim(),
    schedule: String(schedule).trim(),
    parsed,
    prompt: cleanPrompt,
    deliver: String(deliver || "local"),
    cwd,
    paused: false,
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    nextRunAt: parsed.nextRunAt,
    runCount: 0,
    lastStatus: null,
  };
  jobs.push(job);
  writeJsonAtomic(getJobsPath(), jobs);
  return job;
}

export function updateJob(ref, patch) {
  const jobs = listJobs();
  const idx = jobs.findIndex((j) => j.id === ref || j.name === ref);
  if (idx === -1) return null;
  jobs[idx] = { ...jobs[idx], ...patch };
  writeJsonAtomic(getJobsPath(), jobs);
  return jobs[idx];
}

export function pauseJob(ref) {
  return updateJob(ref, { paused: true });
}

export function resumeJob(ref) {
  const job = getJob(ref);
  if (!job) return null;
  const parsed = parseSchedule(job.schedule);
  return updateJob(job.id, { paused: false, parsed, nextRunAt: parsed.nextRunAt });
}

export function removeJob(ref) {
  const jobs = listJobs();
  const idx = jobs.findIndex((j) => j.id === ref || j.name === ref);
  if (idx === -1) return false;
  jobs.splice(idx, 1);
  writeJsonAtomic(getJobsPath(), jobs);
  return true;
}

export function listExecutions(limit = 50) {
  const all = readJson(getExecutionsPath(), []);
  return all.slice(-limit);
}

function recordExecution(entry) {
  const all = readJson(getExecutionsPath(), []);
  all.push(entry);
  if (all.length > 250) all.splice(0, all.length - 250);
  writeJsonAtomic(getExecutionsPath(), all);
}

export function computeDueJobs(now = new Date()) {
  const ms = now.getTime();
  return listJobs().filter((j) => !j.paused && j.nextRunAt && new Date(j.nextRunAt).getTime() <= ms);
}

export function advanceJobAfterRun(job, { ok, output = "", error = null, now = new Date() }) {
  let nextRunAt = null;
  let paused = job.paused;
  if (job.parsed?.kind === "once") {
    paused = true;
  } else if (job.parsed?.kind === "interval") {
    nextRunAt = new Date(now.getTime() + (job.parsed.intervalMs || 3_600_000)).toISOString();
  } else if (job.parsed?.kind === "cron") {
    nextRunAt = computeNextCronRun(job.parsed.expr, now);
  }
  const updated = updateJob(job.id, {
    lastRunAt: now.toISOString(),
    nextRunAt,
    paused,
    runCount: (job.runCount || 0) + 1,
    lastStatus: ok ? "ok" : "error",
  });
  recordExecution({
    jobId: job.id,
    name: job.name,
    ranAt: now.toISOString(),
    ok,
    output: String(output || "").slice(0, 1200),
    error: error ? String(error).slice(0, 400) : null,
  });
  return updated;
}

export async function runJobNow(ref, runner) {
  const job = getJob(ref);
  if (!job) throw new Error(`Cron job not found: ${ref}`);
  try {
    const res = await runner(job);
    const out = typeof res === "string" ? res : res?.output || res?.text || "";
    const ok = typeof res === "object" && res !== null && "ok" in res ? Boolean(res.ok) : true;
    const updated = advanceJobAfterRun(job, { ok, output: out });
    return { ok, job: updated, output: out };
  } catch (err) {
    const updated = advanceJobAfterRun(job, { ok: false, error: err.message });
    return { ok: false, job: updated, error: err.message };
  }
}

export class CronScheduler {
  constructor({ runner, intervalMs = 30_000, onResult = null } = {}) {
    this.runner = runner;
    this.intervalMs = intervalMs;
    this.onResult = onResult;
    this.timer = null;
    this.running = false;
  }

  async tick() {
    if (this.running || typeof this.runner !== "function") return [];
    this.running = true;
    const results = [];
    try {
      const due = computeDueJobs();
      for (const job of due) {
        const res = await runJobNow(job.id, this.runner);
        results.push(res);
        if (typeof this.onResult === "function") {
          try { await this.onResult(res); } catch { /* ignore */ }
        }
      }
    } finally {
      this.running = false;
    }
    return results;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
