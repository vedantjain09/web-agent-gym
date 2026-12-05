/**
 * Minimal jsdom-backed stand-in for the subset of the Playwright Page API used by
 * solutions.ts. Exists ONLY so the env/verifier logic can be exercised where no real Chromium is
 * available. It executes page scripts (timers, XHR, custom elements, shadow DOM, iframes) but does
 * no layout, so it cannot detect occlusion or visibility-by-CSS problems. Real-browser tests in
 * envs.test.ts run the same solutions with real playwright-core when Chromium is present.
 */
import { JSDOM, CookieJar, VirtualConsole } from "jsdom";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type El = Element & Record<string, any>;

function deepAll(root: ParentNode, sel: string): El[] {
  const toks = sel.trim().split(/\s+/);
  if (toks.length > 1 && !sel.includes(">") && !sel.includes("+") && !sel.includes("~")) {
    const rest = toks.slice(1).join(" ");
    return [...new Set(deepAll(root, toks[0]).flatMap((h) => {
      const r: El[] = deepAllRaw(h, rest);
      if (h.shadowRoot) r.push(...deepAll(h.shadowRoot, rest));
      return r;
    }))];
  }
  return deepAllRaw(root, sel);
}
function deepAllRaw(root: ParentNode, sel: string): El[] {
  const out: El[] = [...(root.querySelectorAll(sel) as unknown as El[])];
  for (const e of root.querySelectorAll("*") as unknown as El[]) if (e.shadowRoot) out.push(...deepAll(e.shadowRoot, sel));
  return out;
}
/** Support the Playwright-only `:text("...")` pseudo and `:not([hidden])` (native). */
function parseSel(sel: string): { css: string; text?: string } {
  const m = sel.match(/^(.*):text\("([^"]*)"\)$/);
  return m ? { css: m[1], text: m[2] } : { css: sel };
}
const hiddenEl = (e: El) => !!e.closest("[hidden]") || /display:\s*none/.test(e.getAttribute("style") ?? "");

export class SimPage {
  jar = new CookieJar();
  dom!: JSDOM;
  private pending: { form: HTMLFormElement; submitter?: Element } | null = null;
  keyboard = { press: async (key: string) => this.press(key) };
  mouse = { wheel: async () => this.scroll() };
  constructor(private timeoutMs = 8000) {}

  get url() { return this.dom.window.location.href; }

  private async fetchFollow(url: string, init: { method: string; body?: string } = { method: "GET" }): Promise<{ url: string; html: string }> {
    for (let i = 0; i < 10; i++) {
      const cookie = this.jar.getCookieStringSync(url);
      const res = await fetch(url, { method: init.method, body: init.body, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { "content-type": "application/x-www-form-urlencoded" } : {}) } });
      for (const c of res.headers.getSetCookie()) this.jar.setCookieSync(c, url);
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        url = new URL(res.headers.get("location")!, url).href;
        init = { method: "GET" };
        continue;
      }
      return { url, html: await res.text() };
    }
    throw new Error("too many redirects");
  }

  private async load(url: string, init?: { method: string; body?: string }) {
    const { url: finalUrl, html } = await this.fetchFollow(url, init);
    this.dom?.window.close();
    const vc = new VirtualConsole(); // swallow jsdom "not implemented: navigation" noise
    const self = this;
    this.dom = new JSDOM(html, {
      url: finalUrl, runScripts: "dangerously", resources: "usable", pretendToBeVisual: true, cookieJar: this.jar, virtualConsole: vc,
      beforeParse(w) {
        w.addEventListener("submit", (e: Event) => {
          if (!e.defaultPrevented) self.pending = { form: e.target as HTMLFormElement, submitter: (e as any).submitter };
        });
      },
    });
    await new Promise<void>((r) => (this.dom.window.document.readyState === "complete" ? r() : this.dom.window.addEventListener("load", () => r())));
    await sleep(30);
  }

  async goto(url: string) { await this.load(url); }

  private async flushNav() {
    const p = this.pending;
    this.pending = null;
    if (!p) { await sleep(40); return; }
    const form = p.form;
    const pairs: [string, string][] = [];
    for (const el of Array.from(form.elements) as El[]) {
      const name = el.getAttribute("name");
      if (!name || el.disabled) continue;
      const tag = el.tagName.toLowerCase();
      const t = (el.getAttribute("type") ?? "").toLowerCase();
      if (tag === "button" || t === "submit") { if (el === p.submitter) pairs.push([name, el.value]); continue; }
      if ((t === "checkbox" || t === "radio") && !el.checked) continue;
      if (tag === "select" && el.multiple) { for (const o of Array.from(el.selectedOptions) as El[]) pairs.push([name, o.value]); continue; }
      pairs.push([name, el.value ?? ""]);
    }
    const body = new URLSearchParams(pairs).toString();
    const method = (form.getAttribute("method") ?? "get").toUpperCase();
    const action = new URL(form.getAttribute("action") || this.url, this.url);
    if (method === "POST") await this.load(action.href, { method: "POST", body });
    else { action.search = body; await this.load(action.href); }
    await sleep(30);
  }

  private async find(selector: string, opts: { visible?: boolean; frame?: string } = {}): Promise<El> {
    const { css, text } = parseSel(selector);
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      const e = this.query(css, text, opts.frame);
      if (e.length) {
        if (e.length > 1 && !opts.frame) throw new Error(`strict mode violation: ${selector} matched ${e.length}`);
        if (!opts.visible || !hiddenEl(e[0])) return e[0];
      }
      await sleep(25);
    }
    throw new Error(`timeout waiting for ${selector} @ ${this.url}`);
  }
  private query(css: string, text?: string, frame?: string): El[] {
    let root: ParentNode = this.dom.window.document;
    if (frame) {
      const f = this.dom.window.document.querySelector(frame) as HTMLIFrameElement | null;
      if (!f?.contentDocument || f.contentDocument.readyState !== "complete") return [];
      root = f.contentDocument;
    }
    let e = deepAll(root, css);
    if (text !== undefined) e = e.filter((x) => (x.textContent ?? "").includes(text));
    return e;
  }

  private async clickEl(el: El) {
    const w = this.dom.window;
    this.pending = null;
    if (el.tagName === "A" && el.getAttribute("href")) {
      const ok = el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
      if (ok) await this.load(new URL(el.getAttribute("href")!, this.url).href);
      return;
    }
    const t = (el.getAttribute("type") ?? "").toLowerCase();
    if ((el.tagName === "BUTTON" && t !== "button" && t !== "reset") || (el.tagName === "INPUT" && t === "submit")) {
      if (el.form) {
        // jsdom fires `submit` on click; the window listener records it if not prevented.
        el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
        await this.flushNav();
        return;
      }
    }
    el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
    await sleep(40);
  }

  async click(selector: string, o: { timeout?: number } = {}) { await this.clickEl(await this.find(selector, { visible: true })); void o; }
  async check(selector: string) { const e = await this.find(selector, { visible: true }); if (!e.checked) await this.clickEl(e); }
  async fill(selector: string, value: string) {
    const e = await this.find(selector, { visible: true });
    e.focus?.();
    e.value = value;
    e.dispatchEvent(new this.dom.window.Event("input", { bubbles: true }));
    e.dispatchEvent(new this.dom.window.Event("change", { bubbles: true }));
  }
  async selectOption(selector: string, o: { label?: string; value?: string }) {
    const e = await this.find(selector, { visible: true });
    const opt = (Array.from(e.options) as El[]).find((x) => (o.label !== undefined ? x.textContent?.trim() === o.label : x.value === o.value));
    if (!opt) throw new Error(`no option ${JSON.stringify(o)} in ${selector}`);
    e.value = opt.value;
    e.dispatchEvent(new this.dom.window.Event("input", { bubbles: true }));
    e.dispatchEvent(new this.dom.window.Event("change", { bubbles: true }));
  }
  async press(key: string) {
    const w = this.dom.window;
    if (key === "Enter") {
      const a = w.document.activeElement as El | null;
      if (a?.form) { this.pending = null; a.form.requestSubmit(); await this.flushNav(); }
      return;
    }
    if (key === "End") await this.scroll();
  }
  private async scroll() { this.dom.window.dispatchEvent(new this.dom.window.Event("scroll")); await sleep(30); }

  async waitForURL(glob: string) {
    const re = new RegExp("^" + glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) { if (re.test(this.url)) return; await sleep(25); }
    throw new Error(`waitForURL ${glob} timed out at ${this.url}`);
  }
  async waitForSelector(selector: string, o: { state?: string } = {}) {
    const { css, text } = parseSel(selector);
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      const n = this.query(css, text).length;
      if (o.state === "detached" ? n === 0 : n > 0) return;
      await sleep(25);
    }
    throw new Error(`waitForSelector ${selector} timed out`);
  }
  async waitForTimeout(ms: number) { await sleep(ms); }
  locator(selector: string) {
    return {
      count: async () => { const { css, text } = parseSel(selector); return this.query(css, text).length; },
      click: async (_o?: unknown) => this.click(selector),
      fill: async (v: string, _o?: unknown) => this.fill(selector, v),
      selectOption: async (o: { label?: string; value?: string }, _o?: unknown) => this.selectOption(selector, o),
    };
  }
  frameLocator(frame: string) {
    const self = this;
    return {
      locator(selector: string) {
        return {
          fill: async (v: string, _o?: unknown) => { const e = await self.find(selector, { frame, visible: true }); e.value = v; e.dispatchEvent(new self.dom.window.Event("input", { bubbles: true })); },
          click: async (_o?: unknown) => { const e = await self.find(selector, { frame, visible: true }); e.dispatchEvent(new (e.ownerDocument.defaultView as any).MouseEvent("click", { bubbles: true, cancelable: true })); await sleep(60); },
          waitFor: async () => { await self.find(selector, { frame }); },
        };
      },
    };
  }
  async close() { this.dom?.window.close(); }
}
