import type { Action, ActionResult, Agent, BrowserSession, Env, TaskSpec, TrialKey, TrialResult } from "@wag/shared";
import { TrialCache, trialHash } from "./cache.js";
import { keyOf, TrialLog, type LogRecord } from "./log.js";
import { perturbationFor } from "./perturb.js";

export interface RunnerDeps {
  createEnv(): Promise<Env>;
  launchSession(opts?: Record<string, unknown>): Promise<BrowserSession>;
  /** Optional: one browser per worker, one fresh context per trial (passed to launchSession as opts.browser). */
  launchBrowser?(opts?: Record<string, unknown>): Promise<{ close(): Promise<void> }>;
}

export interface RunOptions {
  agents: Record<string, Agent>;
  taskIds?: string[];
  severities: number[];
  seeds: number[];
  concurrency: number;
  timeoutMs: number;
  log: TrialLog;
  cache?: TrialCache;
  fingerprint?: string;
  launchOpts?: Record<string, unknown>;
  onProgress?: (done: number, total: number, last: LogRecord) => void;
  /** test hook: stop after this many fresh (non-skipped) trials, simulating a crash */
  abortAfter?: number;
}

export interface RunSummary { total: number; skipped: number; ran: number; cacheHits: number; wallMs: number; trialsPerMin: number }

export function enumerateKeys(tasks: TaskSpec[], agents: string[], severities: number[], seeds: number[]): TrialKey[] {
  const out: TrialKey[] = [];
  for (const seed of seeds) for (const severity of severities) for (const t of tasks) for (const agent of agents)
    out.push({ taskId: t.id, agent, severity, seed });
  return out;
}

export async function executeTrial(
  env: Env, deps: RunnerDeps, agent: Agent, task: TaskSpec, key: TrialKey, timeoutMs: number, launchOpts?: Record<string, unknown>,
): Promise<TrialResult> {
  const t0 = Date.now();
  let steps = 0, claimedDone = false, error: string | undefined;
  const tokens = { in: 0, out: 0 };
  let session: BrowserSession | undefined;
  let cancelled = false;
  const history: { action: Action; result: ActionResult }[] = [];

  const body = async () => {
    await env.reset(key.seed, perturbationFor(key.severity, key.seed));
    const s = await deps.launchSession(launchOpts);
    session = s;
    if (cancelled) { await s.close().catch(() => undefined); return; } // timed out while launching: do not leak the session
    const g = await session.act({ type: "goto", url: env.baseUrl + task.startPath });
    if (!g.ok) throw new Error(`initial goto failed: ${g.error?.message}`);
    for (let step = 0; step < task.maxSteps && !cancelled; step++) {
      const out = await agent.next({ task, session, step, history });
      if (out.tokens) { tokens.in += out.tokens.in; tokens.out += out.tokens.out; }
      if (out.action.type === "done") { claimedDone = true; break; }
      const result = await session.act(out.action);
      history.push({ action: out.action, result });
      steps++;
    }
  };

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((r) => { timer = setTimeout(() => r("timeout"), timeoutMs); });
  try {
    const r = await Promise.race([body().then(() => "ok" as const), timeout]);
    if (r === "timeout") { cancelled = true; error = `timeout after ${timeoutMs}ms`; }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
    cancelled = true;
    try { await session?.close(); } catch { /* ignore */ }
  }
  let success = false;
  try { success = await env.verify(task.id); } catch (e) { error = (error ? error + "; " : "") + `verify threw: ${e}`; }
  const res: TrialResult = { ...key, success, steps, wallMs: Date.now() - t0, claimedDone };
  if (error) res.error = error;
  if (tokens.in || tokens.out) res.tokens = tokens;
  return res;
}

/** Parallel runner: `concurrency` workers, each owning one Env (server state is per-env) and a fresh browser session per trial. */
export async function runTrials(deps: RunnerDeps, tasks: TaskSpec[], o: RunOptions): Promise<RunSummary> {
  const sel = o.taskIds ? tasks.filter((t) => o.taskIds!.includes(t.id)) : tasks;
  const byId = new Map(sel.map((t) => [t.id, t]));
  const all = enumerateKeys(sel, Object.keys(o.agents), o.severities, o.seeds);
  const pending = all.filter((k) => !o.log.has(k));
  const skipped = all.length - pending.length;
  const t0 = Date.now();
  let ran = 0, cacheHits = 0, finished = skipped, next = 0, aborted = false;

  const worker = async () => {
    let env: Env | undefined;
    let browser: { close(): Promise<void> } | undefined;
    try {
      while (!aborted) {
        const i = next++;
        if (i >= pending.length) return;
        const key = pending[i];
        const task = byId.get(key.taskId)!;
        let rec: LogRecord | undefined;
        const h = o.cache && o.fingerprint ? trialHash(key, task, o.fingerprint) : undefined;
        const hit = h ? o.cache!.get(h) : null;
        if (hit) {
          rec = { ...hit, ...key, ts: Date.now(), cached: true, fingerprint: o.fingerprint };
          cacheHits++;
        } else {
          env ??= await deps.createEnv();
          if (deps.launchBrowser && !browser) browser = await deps.launchBrowser(o.launchOpts);
          const r = await executeTrial(env, deps, o.agents[key.agent], task, key, o.timeoutMs, browser ? { ...o.launchOpts, browser } : o.launchOpts);
          rec = { ...r, ts: Date.now(), fingerprint: o.fingerprint };
          // a crashed/disconnected browser would poison every later trial of this worker: relaunch it
          const br = browser as { isConnected?: () => boolean } | undefined;
          if (browser && deps.launchBrowser && br?.isConnected && !br.isConnected()) {
            await browser.close().catch(() => undefined);
            browser = await deps.launchBrowser(o.launchOpts);
          }
          // infrastructure failures (timeouts, launch errors) are not cached: they are not a property of the trial's inputs
          if (h && !r.error) o.cache!.put(h, r);
        }
        const written = await o.log.append(rec);
        if (written) ran++;
        finished++;
        o.onProgress?.(finished, all.length, rec);
        if (o.abortAfter !== undefined && ran >= o.abortAfter) aborted = true;
      }
    } finally {
      await env?.close();
      await browser?.close().catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency) }, worker));
  const wallMs = Date.now() - t0;
  return { total: all.length, skipped, ran, cacheHits, wallMs, trialsPerMin: wallMs > 0 ? (ran / wallMs) * 60000 : 0 };
}
export { keyOf };
