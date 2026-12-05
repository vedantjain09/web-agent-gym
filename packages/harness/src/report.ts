import fs from "node:fs";
import path from "node:path";
import type { TrialResult } from "@wag/shared";
import { TrialLog } from "./log.js";
import { pairedCompare, pairedSeverity, robustnessCurve, successRate, wilson, type PairedResult, type Rate } from "./stats.js";

export interface Report {
  generatedAt: string;
  trials: number;
  duplicatesInLog: number;
  tornLines: number;
  agents: Record<string, {
    overall: Rate;
    bySeverity: Record<number, Rate>;
    meanSteps: number;
    meanWallMs: number;
    claimedDoneRate: number;
    falsePasses: number; // claimed done AND verifier passed with zero actions: only meaningful for the cheater
    timeouts: number;
    errors: number;
    tokens?: { in: number; out: number };
  }>;
  verifierValidity?: { agent: string; n: number; falsePasses: number; rate: Rate };
  paired: (PairedResult & { severity: number | "all" })[];
  degradation: PairedResult[];
  curves: Record<string, { severity: number; rate: Rate }[]>;
  byTask: Record<string, Record<string, Rate>>; // agent -> taskId -> sev0 rate (across seeds)
}

export const DEFAULT_PAIRS: [string, string][] = [
  ["ax-oracle", "css-oracle"], ["ax-oracle", "heuristic"], ["css-oracle", "heuristic"],
  ["ax-oracle", "random"], ["heuristic", "random"], ["ax-oracle", "ax-oracle-nodismiss"],
];

export function buildReport(rs: TrialResult[], meta: { duplicates?: number; torn?: number } = {}): Report {
  const agents = [...new Set(rs.map((r) => r.agent))].sort();
  const sevs = [...new Set(rs.map((r) => r.severity))].sort((a, b) => a - b);
  const rep: Report = {
    generatedAt: new Date().toISOString(), trials: rs.length, duplicatesInLog: meta.duplicates ?? 0, tornLines: meta.torn ?? 0,
    agents: {}, paired: [], degradation: [], curves: {}, byTask: {},
  };
  for (const a of agents) {
    const ar = rs.filter((r) => r.agent === a);
    const bySeverity: Record<number, Rate> = {};
    for (const s of sevs) { const x = ar.filter((r) => r.severity === s); if (x.length) bySeverity[s] = successRate(x); }
    const tok = ar.reduce((acc, r) => ({ in: acc.in + (r.tokens?.in ?? 0), out: acc.out + (r.tokens?.out ?? 0) }), { in: 0, out: 0 });
    rep.agents[a] = {
      overall: successRate(ar), bySeverity,
      meanSteps: ar.reduce((s, r) => s + r.steps, 0) / ar.length,
      meanWallMs: ar.reduce((s, r) => s + r.wallMs, 0) / ar.length,
      claimedDoneRate: ar.filter((r) => r.claimedDone).length / ar.length,
      falsePasses: ar.filter((r) => r.success && r.steps === 0).length,
      timeouts: ar.filter((r) => r.error?.startsWith("timeout")).length,
      errors: ar.filter((r) => r.error && !r.error.startsWith("timeout")).length,
      ...(tok.in || tok.out ? { tokens: tok } : {}),
    };
    rep.curves[a] = robustnessCurve(rs, a);
    rep.byTask[a] = {};
    for (const id of [...new Set(ar.map((r) => r.taskId))].sort()) {
      rep.byTask[a][id] = successRate(ar.filter((r) => r.taskId === id));
    }
    if (a === "ax-oracle" || a === "css-oracle" || a === "heuristic" || a === "random") {
      for (const s of sevs) if (s > 0) {
        const d = pairedSeverity(rs, a, 0, s);
        if (d.n > 0) rep.degradation.push(d);
      }
    }
  }
  if (agents.includes("cheater")) {
    const cr = rs.filter((r) => r.agent === "cheater");
    const fp = cr.filter((r) => r.success).length;
    rep.verifierValidity = { agent: "cheater", n: cr.length, falsePasses: fp, rate: wilson(fp, cr.length) };
  }
  for (const [a, b] of DEFAULT_PAIRS) {
    if (!agents.includes(a) || !agents.includes(b)) continue;
    for (const s of sevs) {
      const p = pairedCompare(rs, a, b, (r) => r.severity === s);
      if (p.n > 0) rep.paired.push({ ...p, severity: s });
    }
    rep.paired.push({ ...pairedCompare(rs, a, b), severity: "all" });
  }
  return rep;
}

const pct = (r: Rate) => (Number.isNaN(r.rate) ? "n/a" : `${(100 * r.rate).toFixed(1)}% [${(100 * r.lo).toFixed(1)}, ${(100 * r.hi).toFixed(1)}] (${r.k}/${r.n})`);
const fmtP = (p: number) => (p < 0.001 ? "<0.001" : p.toFixed(3));

export function renderMarkdown(rep: Report): string {
  const L: string[] = [];
  const sevs = [...new Set(Object.values(rep.agents).flatMap((a) => Object.keys(a.bySeverity).map(Number)))].sort((a, b) => a - b);
  L.push(`# web-agent-gym report`, ``, `Generated ${rep.generatedAt}. ${rep.trials} trials (duplicates in log: ${rep.duplicatesInLog}, torn lines skipped: ${rep.tornLines}).`, ``);
  L.push(`Severity k enables the first k knobs of: classRename, layoutShuffle, labelParaphrase, overlay, latencyMs=250. Intervals are 95% Wilson.`, ``);
  if (rep.verifierValidity) {
    const v = rep.verifierValidity;
    L.push(`## Verifier validity`, ``, `CheaterAgent (immediately claims success, takes no action): **${v.falsePasses} false passes out of ${v.n} trials** (rate ${pct(v.rate)}).`, ``);
  }
  L.push(`## Success rate by agent and severity`, ``);
  L.push(`| agent | overall | ${sevs.map((s) => `sev ${s}`).join(" | ")} |`, `|---|---|${sevs.map(() => "---").join("|")}|`);
  for (const [a, v] of Object.entries(rep.agents)) {
    L.push(`| ${a} | ${pct(v.overall)} | ${sevs.map((s) => (v.bySeverity[s] ? pct(v.bySeverity[s]) : "-")).join(" | ")} |`);
  }
  L.push(``, `## Cost`, ``, `| agent | mean steps | mean wall ms | claimed done | timeouts | errors | tokens in/out |`, `|---|---|---|---|---|---|---|`);
  for (const [a, v] of Object.entries(rep.agents)) {
    L.push(`| ${a} | ${v.meanSteps.toFixed(1)} | ${v.meanWallMs.toFixed(0)} | ${(100 * v.claimedDoneRate).toFixed(0)}% | ${v.timeouts} | ${v.errors} | ${v.tokens ? `${v.tokens.in}/${v.tokens.out}` : "-"} |`);
  }
  if (rep.paired.length) {
    L.push(``, `## Paired comparisons (exact McNemar, two-sided)`, ``, `Pairs are identical (task, severity, seed). "A only" = A succeeded and B failed. "all" pools severities, so its trials are not independent (same tasks reused); treat that p-value as descriptive.`, ``);
    L.push(`| A vs B | severity | n | A only | B only | both ok | both fail | p |`, `|---|---|---|---|---|---|---|---|`);
    for (const p of rep.paired) L.push(`| ${p.a} vs ${p.b} | ${p.severity} | ${p.n} | ${p.aOnly} | ${p.bOnly} | ${p.bothOk} | ${p.bothFail} | ${fmtP(p.p)} |`);
  }
  if (rep.degradation.length) {
    L.push(``, `## Degradation vs severity 0 (within agent, paired on task and seed)`, ``, `| agent | n | solved at 0 only | solved at k only | p |`, `|---|---|---|---|---|`);
    for (const p of rep.degradation) L.push(`| ${p.a} vs ${p.b} | ${p.n} | ${p.aOnly} | ${p.bOnly} | ${fmtP(p.p)} |`);
  }
  L.push(``, `## Robustness curves (success rate vs severity)`, ``);
  for (const [a, c] of Object.entries(rep.curves)) {
    L.push(`- **${a}**: ${c.map((x) => `k=${x.severity}: ${(100 * x.rate.rate).toFixed(0)}%`).join(", ")}`);
  }
  L.push(``);
  return L.join("\n");
}

export function writeReport(logFile: string, outDir: string, name = "report"): Report {
  const { records, duplicates, torn } = TrialLog.readAll(logFile);
  const rep = buildReport(records, { duplicates, torn });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(rep, null, 2));
  fs.writeFileSync(path.join(outDir, `${name}.md`), renderMarkdown(rep));
  return rep;
}
