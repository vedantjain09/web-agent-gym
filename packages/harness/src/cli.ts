import fs from "node:fs";
import path from "node:path";
import type { TaskSpec } from "@wag/shared";
import { TrialCache } from "./cache.js";
import { TrialLog, keyOf } from "./log.js";
import { runTrials } from "./runner.js";
import { buildReport, writeReport } from "./report.js";
import { ALL_AGENTS, ROOT, codeFingerprint, loadAxPlans, loadRealDeps, makeAgents } from "./registry.js";

interface Flags { _: string[]; [k: string]: string | boolean | string[] }
function parse(argv: string[]): Flags {
  const f: Flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const nx = argv[i + 1];
      if (nx === undefined || nx.startsWith("--")) f[k] = true; else { f[k] = nx; i++; }
    } else f._.push(a);
  }
  return f;
}
const list = (v: unknown, d: string[]) => (typeof v === "string" ? v.split(",").filter(Boolean) : d);
const nums = (v: unknown, d: number[]) => (typeof v === "string" ? v.split(",").map(Number) : d);

const USAGE = `wag <command>
  run                 --suite smoke|full  [--agents a,b] [--tasks id,id|site] [--severities 0,1,2] [--seeds N]
                      [--concurrency N] [--timeout ms] [--results dir] [--log file] [--no-cache] [--headed]
  report              [--log file] [--results dir]
  validate-verifiers  [--concurrency N]   (CheaterAgent over all tasks x severities; must be 0 false passes)
  calibrate           rebuild results/ax-plans.json
  meta resume-test | throughput           (meta-evaluation helpers)
`;

function selectTasks(all: TaskSpec[], spec: unknown, perSite?: number): TaskSpec[] {
  let t = all;
  if (typeof spec === "string") {
    const ids = spec.split(",");
    t = all.filter((x) => ids.includes(x.id) || ids.includes(x.site));
  }
  if (perSite) {
    const c: Record<string, number> = {};
    t = t.filter((x) => (c[x.site] = (c[x.site] ?? 0) + 1) <= perSite);
  }
  return t;
}

export async function main(argv: string[]): Promise<void> {
  const f = parse(argv);
  const cmd = f._[0];
  const results = path.resolve(typeof f.results === "string" ? f.results : path.join(ROOT, "results"));
  const launchOpts = { headless: !f.headed };
  const log = (m: string) => process.stderr.write(m + "\n");

  switch (cmd) {
    case "run": {
      const suite = typeof f.suite === "string" ? f.suite : "smoke";
      const deps = await loadRealDeps();
      const env0 = await deps.createEnv();
      const allTasks = env0.tasks; await env0.close();
      const tasks = selectTasks(allTasks, f.tasks, suite === "smoke" && !f.tasks ? 2 : undefined);
      const defAgents = suite === "full" ? ["random", "css-oracle", "ax-oracle", "ax-oracle-nodismiss", "heuristic", "cheater"] : ["random", "css-oracle", "ax-oracle", "heuristic"];
      const names = list(f.agents, defAgents);
      const sev = nums(f.severities, suite === "full" ? [0, 1, 2, 3, 4] : [0, 2]);
      const nSeeds = typeof f.seeds === "string" ? Number(f.seeds) : suite === "full" ? 3 : 1;
      const seeds = Array.from({ length: nSeeds }, (_, i) => i + 1);
      const plans = names.some((n) => n.startsWith("ax-oracle")) ? await loadAxPlans(deps, tasks, results, launchOpts, log) : undefined;
      const agents = makeAgents(names, deps, plans);
      const logFile = path.resolve(typeof f.log === "string" ? f.log : path.join(results, `${suite}.jsonl`));
      const tl = new TrialLog(logFile);
      const cache = f["no-cache"] ? undefined : new TrialCache(path.join(results, "cache"));
      const concurrency = typeof f.concurrency === "string" ? Number(f.concurrency) : 4;
      log(`suite=${suite} tasks=${tasks.length} agents=${names.join(",")} severities=${sev} seeds=${nSeeds} concurrency=${concurrency} log=${logFile}`);
      const sum = await runTrials(deps, tasks, {
        agents, severities: sev, seeds, concurrency, timeoutMs: typeof f.timeout === "string" ? Number(f.timeout) : 60000,
        log: tl, cache, fingerprint: codeFingerprint(), launchOpts,
        onProgress: (d, t) => { if (d % 25 === 0 || d === t) log(`  ${d}/${t}`); },
      });
      log(`done: total=${sum.total} skipped(resumed)=${sum.skipped} ran=${sum.ran} cacheHits=${sum.cacheHits} wall=${(sum.wallMs / 1000).toFixed(1)}s ${sum.trialsPerMin.toFixed(1)} trials/min`);
      const rep = writeReport(logFile, results, suite === "full" ? "report" : `report-${suite}`);
      log(`wrote ${path.join(results, suite === "full" ? "report" : `report-${suite}`)}.{md,json} (${rep.trials} trials)`);
      return;
    }
    case "report": {
      const logFile = path.resolve(typeof f.log === "string" ? f.log : path.join(results, "full.jsonl"));
      const rep = writeReport(logFile, results, typeof f.name === "string" ? f.name : "report");
      log(`wrote report from ${logFile}: ${rep.trials} trials`);
      return;
    }
    case "validate-verifiers": {
      const deps = await loadRealDeps();
      const env0 = await deps.createEnv();
      const tasks = env0.tasks;
      // (a) untouched initial state must not verify, at every severity
      let initialPasses = 0, initialChecks = 0;
      for (const sev of [0, 1, 2, 3, 4]) {
        for (const t of tasks) {
          const { perturbationFor } = await import("./perturb.js");
          await env0.reset(1, perturbationFor(sev, 1));
          initialChecks++;
          if (await env0.verify(t.id)) initialPasses++;
        }
      }
      await env0.close();
      // (b) cheater through the full runner path (real browser, page visited), all tasks x severities x seeds
      const logFile = path.join(results, "validate-verifiers.jsonl");
      fs.rmSync(logFile, { force: true });
      const tl = new TrialLog(logFile);
      const nSeeds = typeof f.seeds === "string" ? Number(f.seeds) : 3;
      const sum = await runTrials(deps, tasks, {
        agents: makeAgents(["cheater"], deps, undefined), severities: [0, 1, 2, 3, 4], seeds: Array.from({ length: nSeeds }, (_, i) => i + 1),
        concurrency: typeof f.concurrency === "string" ? Number(f.concurrency) : 4, timeoutMs: 60000, log: tl, launchOpts,
      });
      const { records } = TrialLog.readAll(logFile);
      const fp = records.filter((r) => r.success);
      const out = {
        tasks: tasks.length, cheaterTrials: records.length, cheaterFalsePasses: fp.length,
        falsePassKeys: fp.map(keyOf), initialStateChecks: initialChecks, initialStateVerifiedTrue: initialPasses,
        runErrors: records.filter((r) => r.error).length, wallMs: sum.wallMs,
        wilson95: buildReport(records).verifierValidity?.rate,
      };
      fs.mkdirSync(results, { recursive: true });
      fs.writeFileSync(path.join(results, "verifier-validity.json"), JSON.stringify(out, null, 2));
      log(JSON.stringify(out, null, 2));
      if (out.cheaterFalsePasses > 0 || out.initialStateVerifiedTrue > 0) process.exitCode = 1;
      return;
    }
    case "calibrate": {
      const deps = await loadRealDeps();
      const e = await deps.createEnv(); const tasks = e.tasks; await e.close();
      fs.rmSync(path.join(results, "ax-plans.json"), { force: true });
      await loadAxPlans(deps, tasks, results, launchOpts, log);
      log("ok");
      return;
    }
    case "meta": {
      const { metaCommand } = await import("./meta.js");
      await metaCommand(f._[1], f, results, log);
      return;
    }
    default:
      process.stdout.write(USAGE);
      if (cmd && cmd !== "help") process.exitCode = 2;
  }
}
