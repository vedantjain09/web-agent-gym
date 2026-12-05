import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright-core";
import type { AxNode, Observation } from "@wag/shared";
import { launchBrowser, Session } from "../src/index.js";
import { startFixture, type Fixture } from "./fixture.js";

function browserPath(): string | undefined {
  const p = process.env.WAG_CHROMIUM_PATH ?? process.env.CHROME_PATH;
  if (p) return existsSync(p) ? p : undefined;
  try { const d = chromium.executablePath(); return existsSync(d) ? d : undefined; } catch { return undefined; }
}
const HAVE_BROWSER = browserPath() !== undefined;
if (!HAVE_BROWSER) console.warn("[driver tests] NO CHROMIUM FOUND: browser tests are SKIPPED. Set WAG_CHROMIUM_PATH or run `npx playwright-core install chromium`.");

const find = (o: Observation, role: string, name: RegExp | string): AxNode => {
  const n = o.nodes.find((x) => x.role === role && (typeof name === "string" ? x.name === name : name.test(x.name)));
  if (!n) throw new Error(`no ${role} "${name}" in: ${o.nodes.map((x) => `${x.role}:${x.name}`).join(", ")}`);
  return n;
};

describe.skipIf(!HAVE_BROWSER)("driver (real chromium over CDP)", () => {
  let fx: Fixture;
  let browser: Awaited<ReturnType<typeof launchBrowser>>;
  let traceDir: string;
  const sessions: Session[] = [];

  const open = async (path: string, withTrace = false): Promise<Session> => {
    const s = await Session.create(browser, withTrace ? { traceDir } : {});
    sessions.push(s);
    const r = await s.act({ type: "goto", url: fx.url + path });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return s;
  };

  beforeAll(async () => {
    fx = await startFixture();
    browser = await launchBrowser();
    traceDir = mkdtempSync(join(tmpdir(), "wag-trace-"));
  }, 60_000);
  afterAll(async () => {
    for (const s of sessions) await s.close();
    await browser?.close();
    await fx?.close();
  });

  it("observe returns url/title/hash and nodes with roles, names, boxes", async () => {
    const s = await open("/basic");
    const o = await s.observe();
    expect(o.url).toBe(fx.url + "/basic");
    expect(o.title).toBe("Basic");
    expect(o.hash).toMatch(/^[0-9a-f]{16}$/);
    const btn = find(o, "button", "Increment");
    expect(btn.ref).toMatch(/^e\d+$/);
    expect(btn.box!.w).toBeGreaterThan(10);
    expect(find(o, "heading", "Fixture shop")).toBeTruthy();
    expect(find(o, "link", "Second page")).toBeTruthy();
    expect(find(o, "button", "Disabled one").state.disabled).toBe(true);
    expect(find(o, "textbox", "Search").role).toBe("textbox");
    expect(o.nodes.filter((n) => n.role === "listitem").length).toBe(3);
  });

  it("refs are stable across re-observe while the node lives", async () => {
    const s = await open("/basic");
    const a = await s.observe();
    const inc = find(a, "button", "Increment").ref;
    const link = find(a, "link", "Second page").ref;
    expect((await s.observe()).hash).toBe(a.hash);
    await s.act({ type: "click", ref: inc }); // changes text of a different node
    const b = await s.observe();
    expect(b.hash).not.toBe(a.hash);
    expect(find(b, "button", "Increment").ref).toBe(inc);
    expect(find(b, "link", "Second page").ref).toBe(link);
    // adding a new sibling does not renumber existing refs
    await s.act({ type: "click", ref: find(b, "button", "Add extra").ref });
    const c = await s.observe();
    expect(find(c, "button", "Extra")).toBeTruthy();
    expect(find(c, "button", "Increment").ref).toBe(inc);
  });

  it("click uses real input, reports pageChanged; type/select/press work", async () => {
    const s = await open("/basic");
    let o = await s.observe();
    const r = await s.act({ type: "click", ref: find(o, "button", "Increment").ref });
    expect(r).toEqual({ ok: true, pageChanged: true });
    expect(((await s.cdp("Runtime.evaluate", { expression: "document.getElementById('count').textContent", returnByValue: true })) as any).result.value).toBe("1");

    o = await s.observe();
    expect((await s.act({ type: "type", ref: find(o, "textbox", "Search").ref, text: "red shoes" })).ok).toBe(true);
    expect((await s.act({ type: "type", ref: find(o, "textbox", "Search").ref, text: "blue", clear: true })).ok).toBe(true);
    o = await s.observe();
    expect(find(o, "textbox", "Search").value).toBe("blue");

    expect((await s.act({ type: "click", ref: find(o, "checkbox", /agree/i).ref })).ok).toBe(true);
    expect((await s.act({ type: "select", ref: find(o, "combobox", "Size").ref, option: "Large" })).ok).toBe(true);
    const bad = await s.act({ type: "select", ref: find(o, "combobox", "Size").ref, option: "Huge" });
    expect(bad.error?.code).toBe("not_interactable");
    o = await s.observe();
    expect(find(o, "checkbox", /agree/i).state.checked).toBe(true);

    expect((await s.act({ type: "press", key: "Tab" })).ok).toBe(true);
    const go = await s.act({ type: "click", ref: find(await s.observe(), "button", "Go").ref });
    expect(go).toEqual({ ok: true, pageChanged: true });
    const after = await s.observe();
    expect(after.title).toBe("Submitted");
    expect(after.nodes.some((n) => /q=blue;agree=on;size=l/.test(n.name))).toBe(true);
  });

  it("type with submit presses Enter and submits the form", async () => {
    const s = await open("/basic");
    const o = await s.observe();
    const r = await s.act({ type: "type", ref: find(o, "textbox", "Search").ref, text: "hats", submit: true });
    expect(r.ok).toBe(true);
    expect((await s.observe()).title).toBe("Submitted");
  });

  it("disabled elements are not_interactable", async () => {
    const s = await open("/basic");
    const r = await s.act({ type: "click", ref: find(await s.observe(), "button", "Disabled one").ref });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("not_interactable");
  });

  it("detects occlusion and reports the occluder instead of clicking blindly", async () => {
    const s = await open("/occlusion");
    const o = await s.observe();
    const target = find(o, "button", "Buy now");
    const r = await s.act({ type: "click", ref: target.ref });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("occluded");
    expect(r.error?.occluder?.role).toBe("dialog");
    expect(r.error?.occluder?.name).toMatch(/Cookie consent/);
    expect((await s.observe()).title).toBe("Occlusion"); // it did NOT click
    // dismiss the overlay (reachable), then the original ref works
    expect((await s.act({ type: "click", ref: find(o, "button", "Accept all").ref })).ok).toBe(true);
    const r2 = await s.act({ type: "click", ref: target.ref });
    expect(r2.ok, JSON.stringify(r2)).toBe(true);
    expect((await s.observe()).title).toBe("target-clicked");
  });

  it("observes and clicks inside same-origin iframes (root-viewport coordinates)", async () => {
    const s = await open("/iframe");
    const o = await s.observe();
    const inner = find(o, "button", "Inner button");
    expect(inner.frameId).toBeTruthy();
    expect(find(o, "button", "Outer button").frameId).toBeUndefined();
    // iframe is at margin-left 50 + border 2; must be offset into parent coordinates
    expect(inner.box!.x).toBeGreaterThanOrEqual(50);
    expect(inner.box!.y).toBeGreaterThanOrEqual(100);
    const r = await s.act({ type: "click", ref: inner.ref });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.pageChanged).toBe(true);
    expect(find(await s.observe(), "button", "Inner clicked")).toBeTruthy();
  });

  it("pierces open shadow DOM", async () => {
    const s = await open("/shadow");
    const o = await s.observe();
    const sb = find(o, "button", "Shadow button");
    expect(find(o, "textbox", "Shadow input")).toBeTruthy();
    expect((await s.act({ type: "click", ref: sb.ref })).ok).toBe(true);
    expect(find(await s.observe(), "StaticText", "shadow-clicked")).toBeTruthy();
    expect((await s.act({ type: "type", ref: find(o, "textbox", "Shadow input").ref, text: "hi" })).ok).toBe(true);
    expect(find(await s.observe(), "textbox", "Shadow input").value).toBe("hi");
  });

  it("returns stale_ref for replaced nodes and after navigation", async () => {
    const s = await open("/stale");
    const o = await s.observe();
    const old = find(o, "button", "Swap").ref;
    expect((await s.act({ type: "click", ref: old })).ok).toBe(true); // replaces itself
    const r = await s.act({ type: "click", ref: old });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("stale_ref");
    const fresh = find(await s.observe(), "button", "Swap").ref;
    expect(fresh).not.toBe(old);
    // after navigation
    await s.act({ type: "goto", url: fx.url + "/second" });
    expect((await s.act({ type: "click", ref: fresh })).error?.code).toBe("stale_ref");
    expect((await s.act({ type: "click", ref: "bogus" })).error?.code).toBe("stale_ref");
  });

  it("scrolls and clicks off-screen elements after scrolling into view", async () => {
    const s = await open("/scroll");
    const o = await s.observe();
    const sc = await s.act({ type: "scroll", dy: 500 });
    expect(sc.ok, JSON.stringify(sc)).toBe(true);
    expect(((await s.cdp("Runtime.evaluate", { expression: "scrollY", returnByValue: true })) as any).result.value).toBeGreaterThan(100);
    const bc = await s.act({ type: "click", ref: find(o, "button", "Bottom button").ref });
    expect(bc.ok, JSON.stringify(bc)).toBe(true);
    expect((await s.observe()).title).toBe("bottom-clicked");
  });

  it("goto failure maps to navigation_failed; wait and done are ok", async () => {
    const s = await open("/basic");
    const r = await s.act({ type: "goto", url: "http://127.0.0.1:1/" });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe("navigation_failed");
    expect((await s.act({ type: "wait", ms: 20 })).ok).toBe(true);
    expect(await s.act({ type: "done", claim: "x" })).toEqual({ ok: true, pageChanged: false });
  });

  it("extract: by role/name, by ref, typed, list mode", async () => {
    const s = await open("/basic");
    const o = await s.observe();
    const one = (await s.extract({
      fields: [
        { name: "heading", role: "heading" },
        { name: "price", role: "StaticText", nameMatches: "^\\$[\\d,]+", as: "number" },
        { name: "go", ref: find(o, "button", "Go").ref },
        { name: "missing", role: "button", nameMatches: "nope" },
      ],
    })) as Record<string, unknown>;
    expect(one).toEqual({ heading: "Fixture shop", price: 1234.5, go: "Go", missing: null });
    const list = (await s.extract({ list: true, fields: [{ name: "item", role: "listitem" }] })) as Record<string, unknown>[];
    expect(list.length).toBe(3);
    expect(list.map((r) => r.item)).toEqual(["Apple", "Banana", "Cherry"]);
  });

  it("trace records navigation, requests/responses, console errors, actions, observations; JSONL on disk", async () => {
    const s = await open("/basic", true);
    await s.observe();
    await s.act({ type: "click", ref: find(await s.observe(), "button", "Increment").ref });
    const kinds = new Set(s.trace().map((e) => e.kind));
    for (const k of ["navigate", "request", "response", "console", "action", "observe"] as const) expect(kinds.has(k), k).toBe(true);
    expect(s.trace().some((e) => e.kind === "console" && String(e.data.text).includes("fixture-console-error"))).toBe(true);
    expect(s.trace().some((e) => e.kind === "response" && String(e.data.url).endsWith("/api/ping") && e.data.status === 200)).toBe(true);
    const ts = s.trace().map((e) => e.t);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    const file = readdirSync(traceDir).find((f) => f.endsWith(".jsonl"))!;
    const lines = readFileSync(join(traceDir, file), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(s.trace().length);
  });

  it("cdp() is a raw escape hatch", async () => {
    const s = await open("/basic");
    const r = (await s.cdp("Runtime.evaluate", { expression: "1+1", returnByValue: true })) as any;
    expect(r.result.value).toBe(2);
  });
});
