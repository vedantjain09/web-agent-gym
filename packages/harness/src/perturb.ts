import type { PerturbationConfig } from "@wag/shared";

/** Severity k enables the first k knobs in this fixed order. */
export const KNOB_ORDER = ["classRename", "layoutShuffle", "labelParaphrase", "overlay", "latencyMs"] as const;
export const LATENCY_MS = 250;

export function perturbationFor(severity: number, seed: number): PerturbationConfig {
  const p: PerturbationConfig = { seed };
  KNOB_ORDER.slice(0, Math.max(0, Math.min(severity, KNOB_ORDER.length))).forEach((k) => {
    if (k === "latencyMs") p.latencyMs = LATENCY_MS; else p[k] = true;
  });
  return p;
}
