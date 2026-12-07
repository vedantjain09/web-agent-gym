import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { TrialLog, keyOf } from "./log.js";
import { ROOT, PKG } from "./registry.js";

const BIN = path.join(PKG("harness"), "bin/wag.mjs");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function runWag(args: string[], killWhen?: () => boolean): Promise<{ code: number | null; killed: boolean; wallMs: number }> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, [BIN, ...args], { stdio: ["ignore", "ignore", "inherit"], cwd: ROOT });
    let killed = false;
    const iv = killWhen ? setInterval(() => {
      if (!killed && killWhen()) { killed = true; p.kill("SIGKILL"); }
    }, 50) : undefined;
    p.on("exit", (code) => { if (iv) clearInterval(iv); resolve({ code, killed, wallMs: Date.now() - t0 }); });
  });
}

const countLines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).length : 0);

export async function metaCommand(sub: string, f: Record<string, unknown>, results: string, log: (m: string) => void): Promise<void> {
  const dir = path.join(results, "meta");
  fs.mkdirSync(dir, { recursive: true });
  if (sub === "resume-test") {
    const ref = path.join(dir, "resume-ref.jsonl"), killed = path.join(dir, "resume-killed.jsonl");
    for (const x of [ref, killed, killed + ".lock"]) fs.rmSync(x, { force: true });
    const common = ["run", "--suite", "resume", "--agents", typeof f.agents === "string" ? f.agents : "random,css-oracle,ax-oracle,heuristic", "--severities", "0,2,4", "--seeds", "1",
      "--tasks", typeof f.tasks === "string" ? f.tasks : "shop,forms,portal", "--concurrency", "4", "--no-cache", "--results", results];
    log("resume-test: uninterrupted reference run");
    const r0 = await runWag([...common, "--log", ref]);
    const total = countLines(ref);
    const killAt = Math.max(5, Math.floor(total * 0.4));
    log(`resume-test: run to be SIGKILLed once >= ${killAt} of ${total} trials are logged`);
    const r1 = await runWag([...common, "--log", killed], () => countLines(killed) >= killAt);
    const afterKill = TrialLog.readAll(killed);
    log(`resume-test: killed=${r1.killed}; ${afterKill.records.length} complete records, ${afterKill.torn} torn line(s) after kill`);
    await sleep(100);
    const lockLeft = fs.existsSync(killed + ".lock");
    const r2 = await runWag([...common, "--log", killed]);
    const a = TrialLog.readAll(ref), b = TrialLog.readAll(killed);
    const ma = new Map(a.records.map((r) => [keyOf(r), r.success])), mb = new Map(b.records.map((r) => [keyOf(r), r.success]));
    const missing = [...ma.keys()].filter((k) => !mb.has(k));
    const extra = [...mb.keys()].filter((k) => !ma.has(k));
    const diff = [...ma.keys()].filter((k) => mb.has(k) && ma.get(k) !== mb.get(k));
    const agg = (m: Map<string, boolean>) => { const o: Record<string, [number, number]> = {}; for (const [k, v] of m) { const ag = k.split("|")[1]; o[ag] ??= [0, 0]; o[ag][1]++; if (v) o[ag][0]++; } return o; };
    const out = {
      referenceTrials: a.records.length, killedAtRecords: afterKill.records.length, killSignalSent: r1.killed, tornLinesAfterKill: afterKill.torn,
      staleLockLeftByKill: lockLeft, finalTrials: b.records.length, duplicateKeys: b.duplicates, missingKeys: missing.length, extraKeys: extra.length,
      keysWithDifferentOutcome: diff.length, differingKeys: diff, aggregateReference: agg(ma), aggregateResumed: agg(mb),
      identicalAggregate: JSON.stringify(Object.entries(agg(ma)).sort()) === JSON.stringify(Object.entries(agg(mb)).sort()), exitCodes: [r0.code, r1.code, r2.code],
    };
    fs.writeFileSync(path.join(dir, "resume.json"), JSON.stringify(out, null, 2));
    log(JSON.stringify(out, null, 2));
    if (out.duplicateKeys || out.missingKeys || out.extraKeys || !out.killSignalSent) process.exitCode = 1;
    return;
  }
  if (sub === "throughput") {
    const levels = typeof f.levels === "string" ? f.levels.split(",").map(Number) : [1, 4, 8];
    const rows: unknown[] = [];
    for (const c of levels) {
      const file = path.join(dir, `throughput-c${c}.jsonl`);
      fs.rmSync(file, { force: true });
      const args = ["run", "--suite", "throughput", "--agents", "ax-oracle,css-oracle", "--severities", "0", "--seeds", "1",
        "--tasks", typeof f.tasks === "string" ? f.tasks : "shop,forms,dashboard", "--concurrency", String(c), "--no-cache", "--log", file, "--results", results];
      log(`throughput: concurrency=${c}`);
      const r = await runWag(args);
      const { records } = TrialLog.readAll(file);
      const first = Math.min(...records.map((x) => x.ts - x.wallMs)), last = Math.max(...records.map((x) => x.ts));
      rows.push({ concurrency: c, trials: records.length, exitCode: r.code, errors: records.filter((x) => x.error).length, loopWallMs: last - first, trialsPerMin: (records.length / ((last - first) / 60000)), processWallMs: r.wallMs });
    }
    const out = { cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, totalMemGb: Math.round(os.totalmem() / 2 ** 30), node: process.version, rows };
    fs.writeFileSync(path.join(dir, "throughput.json"), JSON.stringify(out, null, 2));
    log(JSON.stringify(out, null, 2));
    return;
  }
  log("usage: wag meta resume-test|throughput");
  process.exitCode = 2;
}
