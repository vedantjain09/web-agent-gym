import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Env, PerturbationConfig } from "@wag/shared";
import { createEnv, cssSelectors, latencyFor, runCssSteps, solutions } from "../src/index.js";
import { SimPage } from "./sim.js";

type Page = Parameters<(typeof solutions)[string]>[0];
interface Driver { name: string; open(timeout?: number): Promise<{ page: Page; close(): Promise<void> }> }

const simDriver: Driver = {
  name: "jsdom-sim",
  async open(timeout = 8000) { const p = new SimPage(timeout); return { page: p as unknown as Page, close: () => p.close() }; },
};

async function realDriver(): Promise<Driver | null> {
  try {
    const pw = await import("playwright-core");
    const exe = process.env.WAG_CHROMIUM || pw.chromium.executablePath();
    if (!exe || !existsSync(exe)) return null;
    const browser = await pw.chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
    (globalThis as any).__wagBrowser = browser;
    return {
      name: "chromium",
      async open() {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        return { page: page as unknown as Page, close: () => ctx.close() };
      },
    };
  } catch { return null; }
}

let env: Env;
beforeAll(async () => { env = await createEnv(); });
afterAll(async () => { await (globalThis as any).__wagBrowser?.close(); await env.close(); });

const ids = () => env.tasks.map((t) => t.id);

describe("task catalogue", () => {
  it("has >= 36 tasks, 6 per site, unique ids, and solutions + css tables for each", () => {
    expect(env.tasks.length).toBeGreaterThanOrEqual(36);
    expect(new Set(ids()).size).toBe(env.tasks.length);
    for (const site of ["shop", "forms", "dashboard", "portal", "flaky", "support"]) expect(env.tasks.filter((t) => t.site === site).length).toBeGreaterThanOrEqual(6);
    for (const t of env.tasks) {
      expect(solutions[t.id], t.id).toBeTypeOf("function");
      expect(cssSelectors[t.id]?.steps.length, t.id).toBeGreaterThan(1);
      expect(t.instruction).not.toMatch(/[#.][a-z-]+\b.*selector|css/i);
    }
    expect(Object.keys(solutions).sort()).toEqual(ids().sort());
    expect(Object.keys(cssSelectors).sort()).toEqual(ids().sort());
  });
  it("verify is false on the initial state of every task", async () => {
    await env.reset(1);
    for (const id of ids()) expect(await env.verify(id), id).toBe(false);
  });
  it("start paths render", async () => {
    await env.reset(1);
    for (const t of env.tasks) { const r = await fetch(env.baseUrl + t.startPath, { redirect: "follow" }); expect(r.status, t.id).toBe(200); }
  });
});

async function suite(d: Driver) {
  describe(`solutions and partial states [${d.name}]`, () => {
    for (const id of Object.keys(cssSelectors)) {
      it(`${id}: plain-Playwright solution passes verify`, async () => {
        await env.reset(7);
        const s = await d.open();
        try { await solutions[id](s.page, env.baseUrl); } finally { await s.close(); }
        expect(await env.verify(id)).toBe(true);
        // no other task is accidentally satisfied by this solution's side effects, except none expected
        const others = [];
        // portal-1 (sign in as alice) is a legitimate prerequisite of the other alice tasks.
        for (const o of ids()) if (o !== id && !(o === "portal-1" && ["portal-3", "portal-5"].includes(id)) && (await env.verify(o))) others.push(o);
        expect(others, `cross-satisfied by ${id}`).toEqual([]);
        await env.reset(7);
        expect(await env.verify(id)).toBe(false);
      }, 60000);

      it(`${id}: css steps pass; all-but-last and half prefixes do not`, async () => {
        const steps = cssSelectors[id].steps;
        for (const cut of [steps.length - 1, Math.floor(steps.length / 2)]) {
          await env.reset(7);
          const s = await d.open();
          try { await runCssSteps(s.page, env.baseUrl, steps.slice(0, cut)); } finally { await s.close(); }
          expect(await env.verify(id), `${id} prefix ${cut}/${steps.length}`).toBe(false);
        }
        await env.reset(7);
        const s = await d.open();
        try { await runCssSteps(s.page, env.baseUrl, steps); } finally { await s.close(); }
        expect(await env.verify(id)).toBe(true);
      }, 60000);
    }
  });

  describe(`solutions under benign perturbations [${d.name}]`, () => {
    const cfg: PerturbationConfig = { seed: 3, classRename: true, layoutShuffle: true, labelParaphrase: true, latencyMs: 25 };
    for (const id of Object.keys(solutions)) {
      it(`${id} still solves with classRename+layoutShuffle+labelParaphrase+latency`, async () => {
        await env.reset(3, cfg);
        const s = await d.open();
        try { await solutions[id](s.page, env.baseUrl); } finally { await s.close(); }
        expect(await env.verify(id)).toBe(true);
      }, 60000);
    }
  });

  describe(`css selectors break under classRename [${d.name}]`, () => {
    it("css steps fail to solve most tasks when classes/ids are renamed", async () => {
      let solved = 0;
      for (const id of Object.keys(cssSelectors)) {
        await env.reset(5, { seed: 5, classRename: true });
        const s = await d.open(300);
        try { await runCssSteps(s.page, env.baseUrl, cssSelectors[id].steps, 500); } catch { /* expected */ } finally { await s.close(); }
        if (await env.verify(id)) solved++;
      }
      expect(solved).toBeLessThanOrEqual(2);
    }, 300000);
  });
}

const real = await realDriver();
await suite(simDriver);
if (real) await suite(real);
else describe("real chromium", () => it.skip("chromium not available in this environment; set WAG_CHROMIUM to run", () => {}));

describe("perturbations (HTTP level, deterministic)", () => {
  const get = async (path: string, cookie?: string) => (await fetch(env.baseUrl + path, { headers: cookie ? { cookie } : {} })).text();
  const pages = ["/shop/", "/shop/cart", "/forms/", "/forms/feedback", "/dashboard/", "/portal/login", "/flaky/lazy", "/flaky/shadow", "/support/", "/support/new", "/support/ticket/T-1001"];
  const all: PerturbationConfig = { seed: 11, classRename: true, layoutShuffle: true, labelParaphrase: true, overlay: true };

  it("same seed gives byte-identical pages; different seeds differ", async () => {
    for (const p of pages) {
      await env.reset(11, all); const a = await get(p);
      await env.reset(11, all); const b = await get(p);
      await env.reset(12, { ...all, seed: 12 }); const c = await get(p);
      expect(a, p).toBe(b);
      expect(c, p).not.toBe(a);
    }
  });
  it("classRename removes original class names and ids but keeps form field names", async () => {
    await env.reset(1); const base = await get("/shop/");
    await env.reset(1, { seed: 1, classRename: true }); const html = await get("/shop/");
    expect(base).toContain('class="product"');
    expect(base).toContain('id="add-p6"');
    for (const n of ['class="product"', 'id="add-p6"', "btn-add", 'id="q"', "product-link"]) expect(html).not.toContain(n);
    expect(html).toContain('name="q"');
    expect(html).toContain('data-sku="p6"');
    // label for= still points at the renamed input id
    const id = html.match(/<input id="([^"]+)" name="q"/)![1];
    expect(html).toContain(`for="${id}"`);
    // styles are renamed consistently (no stale selectors for known classes)
    expect(html).not.toMatch(/\.btn\{/);
  });
  it("layoutShuffle reorders sibling sections / fields", async () => {
    await env.reset(1); const base = await get("/shop/");
    await env.reset(1, { seed: 1, layoutShuffle: true }); const sh = await get("/shop/");
    const pos = (h: string, k: string) => h.indexOf(k);
    const s = 'aria-label="Search and filters"', p = 'aria-label="Products"';
    expect(pos(base, s) < pos(base, p)).toBe(true);
    expect(pos(sh, s) < pos(sh, p)).toBe(false);
    expect(sh).not.toBe(base);
    await env.reset(1); const f0 = await get("/support/new");
    await env.reset(1, { seed: 1, layoutShuffle: true }); const f1 = await get("/support/new");
    const order = (h: string) => ["Subject", "Category", "Priority", "Description", "Attachments"].map((k) => [h.indexOf(k), k]).sort((a: any, b: any) => a[0] - b[0]).map((x) => x[1]).join(",");
    expect(order(f1)).not.toBe(order(f0));
  });
  it("labelParaphrase swaps button text to synonyms", async () => {
    await env.reset(1); const base = await get("/shop/");
    await env.reset(1, { seed: 1, labelParaphrase: true }); const html = await get("/shop/");
    expect(base).toContain(">Add to cart<");
    expect(html).not.toContain(">Add to cart<");
    expect(html).toMatch(/>(Add to bag|Put in basket)</);
    expect(html).not.toContain(">Search<");
  });
  it("overlay injects a blocking dialog until dismissed via cookie; kind is seeded", async () => {
    await env.reset(1); expect(await get("/shop/")).not.toContain("data-ovl");
    const kinds = new Set<string>();
    for (let seed = 0; seed < 8; seed++) {
      await env.reset(seed, { seed, overlay: true });
      const h = await get("/shop/");
      expect(h).toContain("data-ovl");
      kinds.add(h.match(/data-ovl="(\w+)"/)![1]);
      expect(await get("/shop/", "ovl_dismissed=1")).not.toContain("data-ovl");
      expect(await get("/flaky/frame")).not.toContain("data-ovl");
    }
    expect(kinds.size).toBe(2);
  });
  it("latencyMs adds deterministic bounded delay", async () => {
    expect(latencyFor(4, 3, 100)).toBe(latencyFor(4, 3, 100));
    expect(latencyFor(4, 3, 0)).toBe(0);
    const ds = Array.from({ length: 20 }, (_, i) => latencyFor(9, i, 100));
    expect(Math.max(...ds)).toBeLessThanOrEqual(100);
    expect(new Set(ds).size).toBeGreaterThan(5);
    await env.reset(1); const t0 = Date.now(); for (let i = 0; i < 5; i++) await get("/shop/"); const fast = Date.now() - t0;
    await env.reset(9, { seed: 9, latencyMs: 100 }); const t1 = Date.now(); for (let i = 0; i < 5; i++) await get("/shop/"); const slow = Date.now() - t1;
    const expected = Array.from({ length: 5 }, (_, i) => latencyFor(9, i, 100)).reduce((a, b) => a + b, 0);
    expect(slow).toBeGreaterThanOrEqual(expected - 5);
    expect(slow).toBeGreaterThan(fast);
  });
});

describe("server-side verification is independent of the page", () => {
  it("an agent that only visits pages / claims done scores zero", async () => {
    await env.reset(2);
    for (const t of env.tasks) await fetch(env.baseUrl + t.startPath);
    for (const id of ids()) expect(await env.verify(id), id).toBe(false);
  });
});
