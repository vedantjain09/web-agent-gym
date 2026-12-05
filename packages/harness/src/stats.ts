import type { TrialResult } from "@wag/shared";

export interface Rate { k: number; n: number; rate: number; lo: number; hi: number }

/** Wilson score interval (default 95%). */
export function wilson(k: number, n: number, z = 1.959963984540054): Rate {
  if (n === 0) return { k, n, rate: NaN, lo: 0, hi: 1 };
  const p = k / n, z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { k, n, rate: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

function logChoose(n: number, k: number): number {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/** P(X <= k) for X ~ Binomial(n, 1/2), computed in log space. */
export function binomCdfHalf(k: number, n: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  let p = 0;
  for (let i = 0; i <= k; i++) p += Math.exp(logChoose(n, i) - n * Math.LN2);
  return Math.min(1, p);
}

/** Exact two-sided McNemar test on discordant counts b (A+,B-) and c (A-,B+). */
export function mcnemarExact(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  return Math.min(1, 2 * binomCdfHalf(Math.min(b, c), n));
}

export interface PairedResult { a: string; b: string; n: number; aOnly: number; bOnly: number; bothOk: number; bothFail: number; p: number }

const pairKey = (r: TrialResult) => `${r.taskId}|${r.severity}|${r.seed}`;

/** Paired comparison on identical (task, severity, seed). Only keys present for both agents count. */
export function pairedCompare(rs: TrialResult[], a: string, b: string, filter?: (r: TrialResult) => boolean): PairedResult {
  const A = new Map<string, boolean>(), B = new Map<string, boolean>();
  for (const r of rs) {
    if (filter && !filter(r)) continue;
    if (r.agent === a) A.set(pairKey(r), r.success);
    if (r.agent === b) B.set(pairKey(r), r.success);
  }
  let aOnly = 0, bOnly = 0, bothOk = 0, bothFail = 0;
  for (const [k, sa] of A) {
    const sb = B.get(k);
    if (sb === undefined) continue;
    if (sa && sb) bothOk++; else if (!sa && !sb) bothFail++; else if (sa) aOnly++; else bOnly++;
  }
  return { a, b, n: aOnly + bOnly + bothOk + bothFail, aOnly, bOnly, bothOk, bothFail, p: mcnemarExact(aOnly, bOnly) };
}

/** Paired within-agent comparison of severity s0 vs s1 on identical (task, seed). */
export function pairedSeverity(rs: TrialResult[], agent: string, s0: number, s1: number): PairedResult {
  const m0 = new Map<string, boolean>(), m1 = new Map<string, boolean>();
  for (const r of rs) {
    if (r.agent !== agent) continue;
    const k = `${r.taskId}|${r.seed}`;
    if (r.severity === s0) m0.set(k, r.success);
    if (r.severity === s1) m1.set(k, r.success);
  }
  let aOnly = 0, bOnly = 0, bothOk = 0, bothFail = 0;
  for (const [k, x] of m0) {
    const y = m1.get(k);
    if (y === undefined) continue;
    if (x && y) bothOk++; else if (!x && !y) bothFail++; else if (x) aOnly++; else bOnly++;
  }
  return { a: `${agent}@${s0}`, b: `${agent}@${s1}`, n: aOnly + bOnly + bothOk + bothFail, aOnly, bOnly, bothOk, bothFail, p: mcnemarExact(aOnly, bOnly) };
}

export function successRate(rs: TrialResult[]): Rate {
  return wilson(rs.filter((r) => r.success).length, rs.length);
}

/** Robustness curve: success rate (Wilson CI) per severity for one agent. */
export function robustnessCurve(rs: TrialResult[], agent: string): { severity: number; rate: Rate }[] {
  const sev = [...new Set(rs.filter((r) => r.agent === agent).map((r) => r.severity))].sort((x, y) => x - y);
  return sev.map((s) => ({ severity: s, rate: successRate(rs.filter((r) => r.agent === agent && r.severity === s)) }));
}
