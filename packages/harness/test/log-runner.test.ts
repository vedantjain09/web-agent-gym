import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { Agent, BrowserSession, Env, TaskSpec } from "@wag/shared";
import { TrialLog, FileLock, keyOf } from "../src/log.js";
import { TrialCache } from "../src/cache.js";
import { runTrials, type RunnerDeps } from "../src/runner.js";
import { buildReport } from "../src/report.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wag-"));
const rec = (i: number, agent = "a") => ({ taskId: `t${i}`, agent, severity: 0, seed: 1, success: i % 2 === 0, steps: 1, wallMs: 1, claimedDone: true, ts: 0 });

describe("TrialLog", () => {
  it("rejects duplicates and survives a torn tail line", async () => {
    const f = path.join(tmp(), "l.jsonl");
    const log = new TrialLog(f);
    expect(await log.append(rec(1))).toBe(true);
    expect(await log.append(rec(1))).toBe(false);
    fs.appendFileSync(f, '{"taskId":"t9","agent":"a","sev'); // simulated SIGKILL mid-write
    const log2 = new TrialLog(f);
    expect(log2.has({ taskId: "t1", agent: "a", severity: 0, seed: 1 })).toBe(true);
    expect(await log2.append(rec(2))).toBe(true);
    const { records, torn, duplicates } = TrialLog.readAll(f);
    expect(records.map((r) => r.taskId)).toEqual(["t1", "t2"]);
    expect(torn).toBe(1);
    expect(duplicates).toBe(0);
  });

  it("is safe under concurrent writers in separate processes", async () => {
    const dir = tmp(); const f = path.join(dir, "l.jsonl");
    const script = path.resolve(__dirname, `.writer-${process.pid}.mjs`);
    const logPath = path.resolve(__dirname, "../src/log.ts");
    fs.writeFileSync(script, `
      import { register } from "tsx/esm/api"; register();
      const { TrialLog } = await import(${JSON.stringify(logPath)});
      const log = new TrialLog(${JSON.stringify(f)});
      const w = Number(process.argv[2]);
      // every writer tries ids 0..39: each key must land exactly once overall
      for (let i = 0; i < 40; i++) await log.append({ taskId: "t" + i, agent: "a", severity: 0, seed: 1, success: true, steps: w, wallMs: 1, claimedDone: true, ts: 0 });
    `);
    const run = (w: number) => new Promise<number>((res) => {
      const p = spawn(process.execPath, [script, String(w)], { cwd: path.resolve(__dirname, ".."), stdio: "inherit" });
      p.on("exit", (c) => res(c ?? -1));
    });
    const codes = await Promise.all([1, 2, 3, 4].map(run));
    fs.rmSync(script, { force: true });
    expect(codes).toEqual([0, 0, 0, 0]);
    const { records, duplicates, torn } = TrialLog.readAll(f);
    expect(records.length).toBe(40);
    expect(duplicates).toBe(0);
    expect(torn).toBe(0);
    expect(fs.existsSync(f + ".lock")).toBe(false);
  }, 60000);

  it("breaks a lock whose owner is dead", async () => {
    const f = path.join(tmp(), "x.lock");
    fs.writeFileSync(f, "999999"); // not a live pid
    const l = new FileLock(f);
    await l.acquire();
    expect(fs.readFileSync(f, "utf8")).toBe(String(process.pid));
    l.release();
  });
});

// ---- runner with fake env/session ----
const tasks: TaskSpec[] = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, site: "shop", instruction: "i", difficulty: "easy", maxSteps: 5, startPath: "/" }));
function fakeDeps(opts: { delayMs?: number; hang?: Set<string> } = {}): RunnerDeps & { launched: number } {
  const d = {
    launched: 0,
    async createEnv(): Promise<Env> {
      let done = new Set<string>();
      return {
        baseUrl: "http://x", tasks,
        async reset() { done = new Set(); },
        async verify(id: string) { return done.has(id); },
        async close() {},
        // test-only backdoor
        ...{ _mark: (id: string) => done.add(id) },
      } as Env;
    },
    async launchSession(): Promise<BrowserSession> {
      d.launched++;
      return {
        observe: async () => ({ url: "", title: "", hash: "", nodes: [] }),
        act: async () => { if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs)); return { ok: true, pageChanged: false }; },
        extract: async () => ({}), trace: () => [], cdp: async () => ({}), close: async () => {},
      };
    },
  };
  return d;
}
// agent "solver" marks task done by calling env backdoor: we emulate by making verify true via closure over a global
const cheater: Agent = { name: "cheater", next: async () => ({ action: { type: "done", claim: "ok" } }) };

describe("runner", () => {
  it("runs all keys, then resume skips everything; no duplicates", async () => {
    const dir = tmp();
    const log = new TrialLog(path.join(dir, "l.jsonl"));
    const deps = fakeDeps();
    const o = { agents: { cheater }, severities: [0, 1], seeds: [1, 2], concurrency: 4, timeoutMs: 5000, log };
    const s1 = await runTrials(deps, tasks, o);
    expect(s1).toMatchObject({ total: 24, ran: 24, skipped: 0 });
    const s2 = await runTrials(deps, tasks, { ...o, log: new TrialLog(log.file) });
    expect(s2).toMatchObject({ ran: 0, skipped: 24 });
    const { records, duplicates } = TrialLog.readAll(log.file);
    expect(records.length).toBe(24);
    expect(duplicates).toBe(0);
    expect(records.every((r) => r.success === false)).toBe(true); // fake verifier never passes the cheater
    const rep = buildReport(records);
    expect(rep.verifierValidity).toMatchObject({ n: 24, falsePasses: 0 });
  });

  it("aborted run + resume yields the same key set as an uninterrupted run", async () => {
    const dir = tmp();
    const base = { agents: { cheater }, severities: [0, 1], seeds: [1], concurrency: 3, timeoutMs: 5000 };
    const full = new TrialLog(path.join(dir, "full.jsonl"));
    await runTrials(fakeDeps(), tasks, { ...base, log: full });
    const part = new TrialLog(path.join(dir, "part.jsonl"));
    const s1 = await runTrials(fakeDeps(), tasks, { ...base, log: part, abortAfter: 5 });
    expect(s1.ran).toBeLessThan(12);
    const s2 = await runTrials(fakeDeps(), tasks, { ...base, log: new TrialLog(part.file) });
    expect(s1.ran + s2.ran).toBe(12);
    const keys = (f: string) => TrialLog.readAll(f).records.map(keyOf).sort();
    expect(keys(part.file)).toEqual(keys(full.file));
    expect(TrialLog.readAll(part.file).duplicates).toBe(0);
  });

  it("per-trial timeout records an error and does not hang", async () => {
    const dir = tmp();
    const slow: Agent = { name: "slow", next: async () => ({ action: { type: "wait", ms: 1 } }) };
    const log = new TrialLog(path.join(dir, "l.jsonl"));
    const t0 = Date.now();
    await runTrials(fakeDeps({ delayMs: 400 }), tasks.slice(0, 2), { agents: { slow }, severities: [0], seeds: [1], concurrency: 2, timeoutMs: 150, log });
    expect(Date.now() - t0).toBeLessThan(2000);
    const { records } = TrialLog.readAll(log.file);
    expect(records.length).toBe(2);
    expect(records.every((r) => r.error?.startsWith("timeout") && !r.success)).toBe(true);
  });

  it("cache serves identical trials under a fresh log, and a new fingerprint invalidates it", async () => {
    const dir = tmp();
    const cache = new TrialCache(path.join(dir, "cache"));
    const base = { agents: { cheater }, severities: [0], seeds: [1], concurrency: 2, timeoutMs: 5000, cache };
    const d1 = fakeDeps();
    await runTrials(d1, tasks, { ...base, log: new TrialLog(path.join(dir, "a.jsonl")), fingerprint: "v1" });
    const d2 = fakeDeps();
    const s = await runTrials(d2, tasks, { ...base, log: new TrialLog(path.join(dir, "b.jsonl")), fingerprint: "v1" });
    expect(s.cacheHits).toBe(6);
    expect(d2.launched).toBe(0);
    const d3 = fakeDeps();
    const s3 = await runTrials(d3, tasks, { ...base, log: new TrialLog(path.join(dir, "c.jsonl")), fingerprint: "v2" });
    expect(s3.cacheHits).toBe(0);
    expect(d3.launched).toBe(6);
  });
});
