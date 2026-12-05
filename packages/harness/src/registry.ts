import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Agent, Env, TaskSpec } from "@wag/shared";
import {
  AxOracleAgent, CheaterAgent, CssOracleAgent, HeuristicAgent, LlmAgent, RandomAgent, calibratePlan,
  type AxPlans, type SolutionTable,
} from "@wag/agents";
import { fingerprintDirs } from "./cache.js";
import type { RunnerDeps } from "./runner.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const PKG = (p: string) => path.join(ROOT, "packages", p);

export function codeFingerprint(): string {
  return fingerprintDirs(["agents/src", "harness/src", "driver/src", "envs/src"].map(PKG));
}

export async function loadRealDeps(): Promise<RunnerDeps & { solutions: SolutionTable; cssSelectors: SolutionTable }> {
  if (process.env.WAG_DRIVER === "stub") {
    process.stderr.write("WARNING: WAG_DRIVER=stub (no browser). Agent success numbers are NOT meaningful.\n");
    const { StubSession } = await import("./stub-driver.js");
    const e = (await import("@wag/envs")) as unknown as { createEnv: () => Promise<Env>; solutions: SolutionTable; cssSelectors: SolutionTable };
    return { createEnv: e.createEnv, launchSession: async () => new StubSession(), solutions: e.solutions, cssSelectors: e.cssSelectors };
  }
  const driver = (await import("@wag/driver")) as unknown as { launchSession: RunnerDeps["launchSession"]; launchBrowser: NonNullable<RunnerDeps["launchBrowser"]> };
  const envs = (await import("@wag/envs")) as unknown as { createEnv: () => Promise<Env>; solutions: SolutionTable; cssSelectors: SolutionTable };
  return { createEnv: envs.createEnv, launchSession: driver.launchSession, launchBrowser: driver.launchBrowser, solutions: envs.solutions, cssSelectors: envs.cssSelectors };
}

/** Build (or load cached) role+name plans by replaying the hand-written solutions on the unperturbed site. */
export async function loadAxPlans(deps: Awaited<ReturnType<typeof loadRealDeps>>, tasks: TaskSpec[], resultsDir: string, launchOpts?: Record<string, unknown>, log = console.error): Promise<AxPlans> {
  const file = path.join(resultsDir, "ax-plans.json");
  const fp = fingerprintDirs([PKG("envs/src"), PKG("driver/src")]);
  let existing: AxPlans = {};
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as { fingerprint: string; plans: AxPlans };
    if (j.fingerprint === fp) {
      if (tasks.every((t) => j.plans[t.id])) return j.plans;
      existing = j.plans; // keep plans for other tasks: a subset run must not discard them
    }
  }
  log(`calibrating AX plans for ${tasks.length} tasks (replaying hand-written solutions on the unperturbed site)...`);
  const env = await deps.createEnv();
  const plans: AxPlans = { ...existing };
  try {
    for (const t of tasks) {
      const steps = deps.cssSelectors[t.id]?.steps;
      if (!steps) throw new Error(`no selector table for ${t.id}`);
      await env.reset(1, { seed: 1 });
      const s = await deps.launchSession(launchOpts);
      try {
        await s.act({ type: "goto", url: env.baseUrl + t.startPath });
        plans[t.id] = await calibratePlan(s, steps, env.baseUrl);
        if (!(await env.verify(t.id))) throw new Error(`calibration replay did not satisfy verifier for ${t.id}`);
      } finally { await s.close(); }
    }
  } finally { await env.close(); }
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ fingerprint: fp, plans }, null, 2));
  return plans;
}

export const ALL_AGENTS = ["random", "css-oracle", "ax-oracle", "ax-oracle-nodismiss", "heuristic", "cheater", "llm"];

export function makeAgents(names: string[], deps: { cssSelectors: SolutionTable }, plans: AxPlans | undefined): Record<string, Agent> {
  const out: Record<string, Agent> = {};
  for (const n of names) {
    switch (n) {
      case "random": out[n] = new RandomAgent(); break;
      case "css-oracle": out[n] = new CssOracleAgent(deps.cssSelectors); break;
      case "ax-oracle": out[n] = new AxOracleAgent(plans!); break;
      case "ax-oracle-nodismiss": out[n] = new AxOracleAgent(plans!, { dismissOverlays: false, name: n }); break;
      case "heuristic": out[n] = new HeuristicAgent(); break;
      case "cheater": out[n] = new CheaterAgent(); break;
      case "llm": {
        const baseUrl = process.env.WAG_LLM_BASE_URL, model = process.env.WAG_LLM_MODEL;
        if (!baseUrl || !model) throw new Error("llm agent needs WAG_LLM_BASE_URL and WAG_LLM_MODEL (and WAG_LLM_API_KEY); not run by default");
        out[n] = new LlmAgent({ baseUrl, model, apiKey: process.env.WAG_LLM_API_KEY, tokenBudget: Number(process.env.WAG_LLM_TOKEN_BUDGET ?? 500000) });
        break;
      }
      default: throw new Error(`unknown agent ${n}`);
    }
  }
  return out;
}
