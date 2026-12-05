import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { TaskSpec, TrialKey, TrialResult } from "@wag/shared";

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Hash of all source files under the given dirs: any code change invalidates cached trials. */
export function fingerprintDirs(dirs: string[]): string {
  const h = createHash("sha256");
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); }
      else if (/\.(ts|mjs|json)$/.test(e.name)) { h.update(p.replace(/.*packages\//, "")); h.update(fs.readFileSync(p)); }
    }
  };
  dirs.forEach(walk);
  return h.digest("hex").slice(0, 16);
}

export function trialHash(k: TrialKey, task: TaskSpec, fingerprint: string): string {
  return sha256(JSON.stringify({ k, i: task.instruction, m: task.maxSteps, s: task.startPath, f: fingerprint }));
}

/** Content-addressed trial cache: one JSON file per hash. Writes are atomic (tmp + rename). */
export class TrialCache {
  constructor(private dir: string) { fs.mkdirSync(dir, { recursive: true }); }
  get(hash: string): TrialResult | null {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, hash + ".json"), "utf8")) as TrialResult; } catch { return null; }
  }
  put(hash: string, r: TrialResult): void {
    const f = path.join(this.dir, hash + ".json");
    const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(r));
    fs.renameSync(tmp, f);
  }
}
