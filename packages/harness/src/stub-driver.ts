import type { Action, ActionResult, BrowserSession, TraceEvent } from "@wag/shared";

/**
 * HTTP-only stand-in for the CDP driver (WAG_DRIVER=stub). It fetches pages but renders nothing, so it exposes NO
 * accessibility nodes and cannot click or type. It exists to exercise the harness plumbing (runner, log, resume,
 * verifier-validity for no-action agents) on machines with no Chromium. Numbers for any agent that must interact
 * with a page are meaningless under this driver and must not be reported as agent performance.
 */
export class StubSession implements BrowserSession {
  private url = "about:blank";
  private events: TraceEvent[] = [];
  async observe() { return { url: this.url, title: "", hash: "stub", nodes: [] }; }
  async act(a: Action): Promise<ActionResult> {
    const d = Number(process.env.WAG_STUB_DELAY_MS ?? 0);
    if (d) await new Promise((r) => setTimeout(r, d));
    if (a.type === "goto") {
      try {
        const r = await fetch(a.url);
        await r.text();
        this.url = a.url;
        return { ok: r.ok, pageChanged: true, ...(r.ok ? {} : { error: { code: "navigation_failed" as const, message: `HTTP ${r.status}` } }) };
      } catch (e) {
        return { ok: false, pageChanged: false, error: { code: "navigation_failed", message: String(e) } };
      }
    }
    if (a.type === "wait" || a.type === "scroll" || a.type === "press") return { ok: true, pageChanged: false };
    return { ok: false, pageChanged: false, error: { code: "stale_ref", message: "stub driver has no DOM" } };
  }
  async extract() { return {}; }
  trace() { return this.events; }
  async cdp(): Promise<unknown> { return { result: { subtype: "null" } }; }
  async close() {}
}
