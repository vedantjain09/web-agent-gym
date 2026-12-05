import { describe, it, expect } from "vitest";
import type { TrialResult } from "@wag/shared";
import { mcnemarExact, pairedCompare, wilson, robustnessCurve } from "../src/stats.js";
import { perturbationFor } from "../src/perturb.js";

describe("wilson", () => {
  it("matches known values", () => {
    const w = wilson(8, 10);
    expect(w.lo).toBeCloseTo(0.4902, 3);
    expect(w.hi).toBeCloseTo(0.9433, 3);
    const z = wilson(0, 10);
    expect(z.lo).toBe(0);
    expect(z.hi).toBeCloseTo(0.2775, 3);
    expect(wilson(10, 10).hi).toBeCloseTo(1, 12);
    expect(wilson(0, 0).n).toBe(0);
  });
});

describe("mcnemar exact", () => {
  it("matches reference p-values", () => {
    expect(mcnemarExact(0, 0)).toBe(1);
    expect(mcnemarExact(5, 5)).toBe(1);
    expect(mcnemarExact(0, 10)).toBeCloseTo(2 / 1024, 6); // 0.001953
    expect(mcnemarExact(2, 8)).toBeCloseTo(0.109375, 6);
    expect(mcnemarExact(3, 12)).toBeCloseTo(0.035156, 5);
    expect(mcnemarExact(10, 0)).toBeCloseTo(mcnemarExact(0, 10), 12);
  });
  it("is stable for large n", () => {
    const p = mcnemarExact(200, 300);
    expect(p).toBeGreaterThan(0); expect(p).toBeLessThan(1e-4);
  });
});

const R = (agent: string, taskId: string, severity: number, seed: number, success: boolean): TrialResult =>
  ({ agent, taskId, severity, seed, success, steps: 1, wallMs: 1, claimedDone: true });

describe("paired + curves", () => {
  it("pairs on identical keys only", () => {
    const rs = [R("A", "t1", 0, 1, true), R("B", "t1", 0, 1, false), R("A", "t2", 0, 1, true), R("B", "t2", 0, 1, true), R("A", "t3", 0, 1, true)];
    const p = pairedCompare(rs, "A", "B");
    expect(p).toMatchObject({ n: 2, aOnly: 1, bOnly: 0, bothOk: 1, bothFail: 0 });
  });
  it("curve ordered by severity", () => {
    const rs = [R("A", "t", 2, 1, false), R("A", "t", 0, 1, true), R("A", "u", 0, 1, true)];
    const c = robustnessCurve(rs, "A");
    expect(c.map((x) => x.severity)).toEqual([0, 2]);
    expect(c[0].rate.rate).toBe(1);
  });
});

describe("perturbationFor", () => {
  it("stacks knobs in the specified order", () => {
    expect(perturbationFor(0, 7)).toEqual({ seed: 7 });
    expect(perturbationFor(2, 7)).toEqual({ seed: 7, classRename: true, layoutShuffle: true });
    expect(perturbationFor(4, 7)).toEqual({ seed: 7, classRename: true, layoutShuffle: true, labelParaphrase: true, overlay: true });
    expect(perturbationFor(5, 7).latencyMs).toBe(250);
  });
});
