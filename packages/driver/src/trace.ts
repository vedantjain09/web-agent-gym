import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { TraceEvent } from "@wag/shared";

/** In-memory event list, optionally mirrored to a JSONL file (one event per line). */
export class TraceRecorder {
  private events: TraceEvent[] = [];
  private readonly t0 = Date.now();
  constructor(private readonly file?: string) {
    if (file) mkdirSync(dirname(file), { recursive: true });
  }
  record(kind: TraceEvent["kind"], data: Record<string, unknown>): void {
    const ev: TraceEvent = { t: Date.now() - this.t0, kind, data };
    this.events.push(ev);
    if (this.file) {
      try { appendFileSync(this.file, JSON.stringify(ev) + "\n"); } catch { /* disk errors must not break a session */ }
    }
  }
  all(): TraceEvent[] { return this.events.slice(); }
}
