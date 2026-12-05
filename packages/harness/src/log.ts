import fs from "node:fs";
import path from "node:path";
import type { TrialKey, TrialResult } from "@wag/shared";

export const keyOf = (k: TrialKey): string => `${k.taskId}|${k.agent}|${k.severity}|${k.seed}`;

export interface LogRecord extends TrialResult { ts: number; cached?: boolean; fingerprint?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/**
 * Cross-process mutex built on an O_EXCL lock file (flock-style semantics without native deps).
 * A lock whose owner pid is dead, or that is older than staleMs, is broken.
 */
export class FileLock {
  constructor(private lockPath: string, private staleMs = 15000) {}
  async acquire(): Promise<void> {
    const start = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        const fd = fs.openSync(this.lockPath, "wx");
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        this.breakIfStale();
        if (Date.now() - start > 60000) throw new Error(`lock timeout: ${this.lockPath}`);
        await sleep(2 + Math.min(attempt, 20));
      }
    }
  }
  private breakIfStale() {
    try {
      const st = fs.statSync(this.lockPath);
      const pid = Number(fs.readFileSync(this.lockPath, "utf8"));
      if (Date.now() - st.mtimeMs > this.staleMs || (pid > 0 && !pidAlive(pid))) {
        // rename-then-unlink so two breakers cannot both remove a freshly re-acquired lock
        const tmp = `${this.lockPath}.stale.${process.pid}.${Date.now()}`;
        fs.renameSync(this.lockPath, tmp);
        fs.unlinkSync(tmp);
      }
    } catch { /* lock vanished or being replaced: retry */ }
  }
  release(): void {
    try { fs.unlinkSync(this.lockPath); } catch { /* already gone */ }
  }
}

/**
 * Append-only JSONL trial log. Safe for concurrent writers (in-process and across processes) via FileLock.
 * append() refuses duplicates by re-reading any bytes other writers added since our last look (done under the lock).
 * Readers skip torn / unparseable lines (a SIGKILL mid-write can leave one).
 */
export class TrialLog {
  private lock: FileLock;
  private seen = new Set<string>();
  private readPos = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(public file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.lock = new FileLock(file + ".lock");
    if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, "a"));
    this.refresh();
  }

  /** Pull in records appended since last refresh. Only consumes complete (newline-terminated) lines. */
  private refresh(): LogRecord[] {
    const size = fs.statSync(this.file).size;
    if (size <= this.readPos) return [];
    const fd = fs.openSync(this.file, "r");
    const buf = Buffer.alloc(size - this.readPos);
    fs.readSync(fd, buf, 0, buf.length, this.readPos);
    fs.closeSync(fd);
    const text = buf.toString("utf8");
    const lastNl = text.lastIndexOf("\n");
    if (lastNl < 0) return [];
    this.readPos += Buffer.byteLength(text.slice(0, lastNl + 1));
    const out: LogRecord[] = [];
    for (const line of text.slice(0, lastNl).split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as LogRecord;
        if (typeof r.taskId !== "string") continue;
        this.seen.add(keyOf(r));
        out.push(r);
      } catch { /* torn line */ }
    }
    return out;
  }

  has(k: TrialKey): boolean {
    this.refresh();
    return this.seen.has(keyOf(k));
  }

  /** Returns true if written, false if the key was already present. */
  append(rec: LogRecord): Promise<boolean> {
    const p = this.chain.then(() => this.appendLocked(rec));
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async appendLocked(rec: LogRecord): Promise<boolean> {
    await this.lock.acquire();
    try {
      this.refresh();
      if (this.seen.has(keyOf(rec))) return false;
      const size = fs.statSync(this.file).size;
      let prefix = "";
      if (size > 0) {
        const fd = fs.openSync(this.file, "r");
        const b = Buffer.alloc(1);
        fs.readSync(fd, b, 0, 1, size - 1);
        fs.closeSync(fd);
        if (b[0] !== 10) prefix = "\n"; // repair torn tail so our record starts on its own line
      }
      fs.appendFileSync(this.file, prefix + JSON.stringify(rec) + "\n");
      this.refresh();
      this.seen.add(keyOf(rec));
      return true;
    } finally {
      this.lock.release();
    }
  }

  /** All parseable records (first occurrence per key wins; duplicates counted separately). */
  static readAll(file: string): { records: LogRecord[]; duplicates: number; torn: number } {
    if (!fs.existsSync(file)) return { records: [], duplicates: 0, torn: 0 };
    const seen = new Set<string>();
    const records: LogRecord[] = [];
    let duplicates = 0, torn = 0;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as LogRecord;
        if (typeof r.taskId !== "string") { torn++; continue; }
        const k = keyOf(r);
        if (seen.has(k)) { duplicates++; continue; }
        seen.add(k);
        records.push(r);
      } catch { torn++; }
    }
    return { records, duplicates, torn };
  }
}
