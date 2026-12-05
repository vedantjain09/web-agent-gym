import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Agent, BrowserSession, Env, TaskSpec } from "@wag/shared";
import { TrialLog } from "../src/log.js";
import { executeTrial, runTrials, type RunnerDeps } from "../src/runner.js";

const task: TaskSpec = { id: "t1", site: "shop", instruction: "x", difficulty: "easy", maxSteps: 3, startPath: "/" };
const key = { taskId: "t1", agent: "a", severity: 0, seed: 1 };
const sess = (closed: { n: number }): BrowserSession => ({
  observe: async () => ({ url: "", title: "", hash: "", nodes: [] }),
  act: async () => ({ ok: true, pageChanged: false }),
  extract: async () => ({}), trace: () => [], cdp: async () => ({}), close: async () => { closed.n++; },
});
const mkEnv = (): Env & { resets: number } => {
  const e = { resets: 0, baseUrl: "http://x", tasks: [task], async reset() { e.resets++; }, async verify() { return false; }, async close() {} };
  return e;
};

describe("runner seams", () => {
  it("closes a session that finishes launching after the trial already timed out", async () => {
    const closed = { n: 0 };
    const deps: RunnerDeps = { createEnv: async () => mkEnv(), launchSession: async () => { await new Promise((r) => setTimeout(r, 120)); return sess(closed); } };
    const agent: Agent = { name: "a", next: async () => ({ action: { type: "done" } }) };
    const r = await executeTrial(mkEnv(), deps, agent, task, key, 30);
    expect(r.error).toMatch(/timeout/);
    await new Promise((r) => setTimeout(r, 250));
    expect(closed.n).toBe(1);
  });

  it("gives every concurrent worker its own Env (no shared server state) and relaunches a dead browser", async () => {
    const envs: ReturnType<typeof mkEnv>[] = [];
    let launches = 0, connected = true;
    const deps: RunnerDeps = {
      createEnv: async () => { const e = mkEnv(); envs.push(e); return e; },
      launchSession: async () => sess({ n: 0 }),
      launchBrowser: async () => { launches++; return { close: async () => {}, isConnected: () => connected } as any; },
    };
    const agent: Agent = { name: "a", next: async () => { connected = false; return { action: { type: "done" } }; } };
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wag-")), "l.jsonl");
    const tasks = [1, 2, 3, 4].map((i) => ({ ...task, id: `t${i}` }));
    await runTrials(deps, tasks, { agents: { a: agent }, severities: [0], seeds: [1], concurrency: 2, timeoutMs: 5000, log: new TrialLog(f) });
    expect(envs.length).toBe(2);
    expect(envs.reduce((a, e) => a + e.resets, 0)).toBe(4);
    expect(launches).toBeGreaterThan(2); // relaunched after "crash"
  });
});
