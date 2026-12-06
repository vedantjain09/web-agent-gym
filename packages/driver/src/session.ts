import { createHash } from "node:crypto";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright-core";
import type {
  Action, ActionErrorCode, ActionResult, AxNode, BrowserSession, ExtractField, ExtractSchema,
  Observation, TraceEvent,
} from "@wag/shared";
import { flattenFrames, roleOf, type FlatNode, type RawAxNode } from "./ax.js";
import { parseKey } from "./keys.js";
import { TraceRecorder } from "./trace.js";

export interface LaunchOptions {
  /** Path to a chromium/chrome binary. Falls back to $WAG_CHROMIUM_PATH, $CHROME_PATH, then playwright's own install. */
  executablePath?: string;
  headless?: boolean; // default true
  viewport?: { width: number; height: number }; // default 1280x800
  /** Extra chromium args. */
  args?: string[];
  /** Reuse an existing Browser (e.g. one browser, many parallel contexts). The browser is NOT closed by session.close(). */
  browser?: Browser;
  /** If set, the trace is mirrored to `<traceDir>/<sessionId>.jsonl`. */
  traceDir?: string;
  /** Session id used for the trace file name. */
  sessionId?: string;
  /** Extra HTTP headers / cookies etc. can be set through session.context. */
  userAgent?: string;
}

class ActError extends Error {
  constructor(public code: ActionErrorCode, message: string, public occluder?: { role: string; name: string }) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---- JS helpers executed in the page via Runtime.callFunctionOn (`this` = target node) ----
const FN_IS_CONNECTED = "function(){return this.isConnected}";
const FN_IS_DISABLED = `function(){
  const e=this.nodeType===1?this:this.parentElement; if(!e) return false;
  return !!(e.matches(':disabled')||e.closest('[aria-disabled="true"]'));
}`;
/** Center of first non-empty client rect, in ROOT (top frame) viewport coordinates, plus full box. */
const FN_RECT = `function(){
  let rects;
  if(this.nodeType===3){const rg=this.ownerDocument.createRange();rg.selectNodeContents(this);rects=Array.from(rg.getClientRects());}
  else rects=Array.from(this.getClientRects());
  rects=rects.filter(r=>r.width>0&&r.height>0);
  if(!rects.length) return null;
  const r=rects[0]; let x=r.left,y=r.top; let w=this.ownerDocument.defaultView;
  while(w&&w.frameElement){
    const fe=w.frameElement, fr=fe.getBoundingClientRect(), fw=fe.ownerDocument.defaultView, cs=fw.getComputedStyle(fe);
    x+=fr.left+parseFloat(cs.borderLeftWidth||0)+parseFloat(cs.paddingLeft||0);
    y+=fr.top+parseFloat(cs.borderTopWidth||0)+parseFloat(cs.paddingTop||0);
    w=fw;
  }
  const top=window.top||window;
  return {x,y,w:r.width,h:r.height,vw:top.innerWidth,vh:top.innerHeight};
}`;
/** this = target, arg0 = hit node. true if the hit node is the target, inside it, or an ancestor/label of it. */
const FN_HIT_OK = `function(hit){
  const up=(n)=>n.parentNode||n.host||(n.nodeType===9&&n.defaultView?n.defaultView.frameElement:null);
  for(let n=hit;n;n=up(n)) if(n===this) return true;          // hit inside target
  for(let n=this;n;n=up(n)) if(n===hit) return true;          // hit is an ancestor of target
  const l=hit.nodeType===1?hit.closest('label'):null; if(l&&l.control&&l.control===this) return true;
  return false;
}`;
const FN_DESCRIBE_HIT = `function(){
  const e=this.nodeType===1?this:this.parentElement; if(!e) return {tag:'',text:'',label:'',role:''};
  return {tag:e.tagName.toLowerCase(),role:e.getAttribute('role')||'',label:e.getAttribute('aria-label')||'',text:(e.innerText||e.textContent||'').trim().slice(0,80)};
}`;
const FN_EDITABLE = `function(){
  const t=this.tagName; if(!t) return false;
  if(this.disabled||this.readOnly) return false;
  if(this.isContentEditable) return true;
  if(t==='TEXTAREA') return true;
  return t==='INPUT'&&!['checkbox','radio','button','submit','reset','file','image','range','color','hidden'].includes(this.type);
}`;
const FN_SELECT_ALL = `function(clear){
  if(typeof this.select==='function'&&this.tagName!=='BUTTON'){try{this.select();return}catch(e){}}
  const s=getSelection(),r=document.createRange();r.selectNodeContents(this);s.removeAllRanges();s.addRange(r);
}`;
const FN_CARET_END = `function(){
  try{const n=this.value.length;this.setSelectionRange(n,n);return}catch(e){}
  if(this.isContentEditable){const s=getSelection(),r=document.createRange();r.selectNodeContents(this);r.collapse(false);s.removeAllRanges();s.addRange(r);}
}`;
const FN_SELECT_OPTION = `function(want){
  if(this.tagName!=='SELECT') return {ok:false,why:'not a <select> element'};
  const norm=s=>String(s).replace(/\\s+/g,' ').trim().toLowerCase(); const w=norm(want);
  const opts=Array.from(this.options);
  let i=opts.findIndex(o=>norm(o.text)===w||norm(o.value)===w);
  if(i<0) i=opts.findIndex(o=>norm(o.text).includes(w));
  if(i<0) return {ok:false,why:'option not found: '+want+' (have: '+opts.map(o=>o.text.trim()).join(' | ')+')'};
  if(opts[i].disabled) return {ok:false,why:'option disabled'};
  this.selectedIndex=i;
  this.dispatchEvent(new Event('input',{bubbles:true}));
  this.dispatchEvent(new Event('change',{bubbles:true}));
  return {ok:true};
}`;

export class Session implements BrowserSession {
  readonly trace_: TraceRecorder;
  private readonly inflight = new Map<string, number>();
  /** Requests older than this are treated as long-poll/stuck and no longer block settling. */
  private static readonly STUCK_MS = 1500;
  private activeInflight(): number {
    const now = Date.now();
    for (const [id, t] of this.inflight) if (now - t > Session.STUCK_MS) this.inflight.delete(id);
    return this.inflight.size;
  }
  private readonly loadingFrames = new Set<string>();
  private mainFrameId = "";
  private closed = false;
  private lastObs?: Observation;

  private constructor(
    readonly browser: Browser,
    readonly context: BrowserContext,
    readonly page: Page,
    private readonly client: CDPSession,
    private readonly ownsBrowser: boolean,
    trace: TraceRecorder,
  ) {
    this.trace_ = trace;
  }

  /** Create a session (one context + one page + one raw CDP session) on an existing browser. */
  static async create(browser: Browser, opts: LaunchOptions = {}, ownsBrowser = false): Promise<Session> {
    const context = await browser.newContext({
      viewport: opts.viewport ?? { width: 1280, height: 800 },
      userAgent: opts.userAgent,
    });
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    const id = opts.sessionId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const trace = new TraceRecorder(opts.traceDir ? join(opts.traceDir, `${id}.jsonl`) : undefined);
    const s = new Session(browser, context, page, client, ownsBrowser, trace);
    await s.init();
    return s;
  }

  private on(event: string, fn: (p: any) => void): void {
    (this.client as any).on(event, fn);
  }

  private async init(): Promise<void> {
    for (const d of ["Page", "Network", "Runtime", "Log", "DOM", "Accessibility"]) await this.send(`${d}.enable`);
    const ft = await this.send("Page.getFrameTree");
    this.mainFrameId = ft.frameTree.frame.id;

    this.on("Page.frameNavigated", (p) => {
      if (!p.frame.parentId) this.trace_.record("navigate", { url: p.frame.url, frameId: p.frame.id });
    });
    this.on("Page.frameStartedLoading", (p) => this.loadingFrames.add(p.frameId));
    this.on("Page.frameStoppedLoading", (p) => this.loadingFrames.delete(p.frameId));
    this.on("Page.javascriptDialogOpening", (p) => {
      this.trace_.record("console", { level: "dialog", dialogType: p.type, text: p.message });
      this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    });
    this.on("Network.requestWillBeSent", (p) => {
      this.inflight.set(p.requestId, Date.now());
      this.trace_.record("request", { id: p.requestId, method: p.request.method, url: p.request.url, type: p.type });
    });
    this.on("Network.responseReceived", (p) => {
      this.trace_.record("response", {
        id: p.requestId, url: p.response.url, status: p.response.status, mime: p.response.mimeType, type: p.type,
      });
    });
    this.on("Network.loadingFinished", (p) => this.inflight.delete(p.requestId));
    this.on("Network.loadingFailed", (p) => {
      this.inflight.delete(p.requestId);
      if (!p.canceled) this.trace_.record("response", { id: p.requestId, failed: true, error: p.errorText });
    });
    this.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error" || p.type === "warning" || p.type === "assert") {
        this.trace_.record("console", {
          level: p.type, text: (p.args ?? []).map((a: any) => a.value ?? a.description ?? "").join(" "),
        });
      }
    });
    this.on("Runtime.exceptionThrown", (p) => {
      const d = p.exceptionDetails;
      this.trace_.record("console", { level: "exception", text: d?.exception?.description ?? d?.text ?? "exception", url: d?.url });
    });
    this.on("Log.entryAdded", (p) => {
      if (p.entry.level === "error") this.trace_.record("console", { level: "error", text: p.entry.text, url: p.entry.url, source: p.entry.source });
    });
  }

  // ---------------- raw CDP ----------------
  private send(method: string, params?: object): Promise<any> {
    return (this.client as any).send(method, params);
  }
  /** Raw CDP escape hatch. */
  async cdp(method: string, params?: object): Promise<unknown> {
    return this.send(method, params);
  }
  trace(): TraceEvent[] { return this.trace_.all(); }

  // ---------------- observe ----------------
  private async pageInfo(): Promise<{ url: string; title: string }> {
    for (let i = 0; i < 3; i++) {
      try {
        const r = await this.send("Runtime.evaluate", { expression: "JSON.stringify([location.href, document.title])", returnByValue: true });
        const [url, title] = JSON.parse(r.result.value as string) as [string, string];
        return { url, title };
      } catch { await sleep(50); }
    }
    return { url: "", title: "" };
  }

  private async collectFrames(): Promise<{ frames: Map<string, RawAxNode[]>; owners: Map<number, string> }> {
    const ft = await this.send("Page.getFrameTree");
    this.mainFrameId = ft.frameTree.frame.id;
    const frameIds: string[] = [];
    const walk = (t: any) => { frameIds.push(t.frame.id); (t.childFrames ?? []).forEach(walk); };
    walk(ft.frameTree);
    const frames = new Map<string, RawAxNode[]>();
    const owners = new Map<number, string>();
    await Promise.all(frameIds.map(async (fid) => {
      try {
        const r = await this.send("Accessibility.getFullAXTree", fid === this.mainFrameId ? {} : { frameId: fid });
        frames.set(fid, r.nodes as RawAxNode[]);
      } catch { /* out-of-process or detached frame: skipped (documented limitation) */ }
      if (fid !== this.mainFrameId) {
        try {
          const o = await this.send("DOM.getFrameOwner", { frameId: fid });
          owners.set(o.backendNodeId, fid);
        } catch { /* ignore */ }
      }
    }));
    return { frames, owners };
  }

  private async snapshot(withBoxes: boolean): Promise<{ nodes: FlatNode[]; hash: string }> {
    const { frames, owners } = await this.collectFrames();
    const nodes = flattenFrames(frames, this.mainFrameId, owners);
    if (withBoxes) await this.fillBoxes(nodes);
    return { nodes, hash: hashNodes(nodes) };
  }

  private async fillBoxes(nodes: FlatNode[]): Promise<void> {
    const work = nodes.map((n) => async () => {
      try {
        if (!n.frameId) {
          const q = await this.send("DOM.getContentQuads", { backendNodeId: n.backendId });
          const quad: number[] | undefined = (q.quads as number[][]).find((qq) => polyArea(qq) > 0);
          if (quad) n.box = boundsOf(quad);
        } else {
          // iframe content: compute root-viewport coords by walking frameElement chain in JS
          const obj = await this.resolveObject(n.backendId);
          try {
            const r = await this.callOn(obj, FN_RECT);
            if (r) n.box = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
          } finally { this.release(obj); }
        }
      } catch { /* no layout box */ }
    });
    const CONC = 32;
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(CONC, work.length) }, async () => {
      while (i < work.length) await work[i++]!();
    }));
  }

  async observe(): Promise<Observation> {
    const { url, title } = await this.pageInfo();
    const { nodes, hash } = await this.snapshot(true);
    const out: AxNode[] = nodes.map(({ backendId: _b, ...rest }) => rest);
    const obs: Observation = { url, title, hash, nodes: out };
    this.lastObs = obs;
    this.trace_.record("observe", { url, hash, nodes: out.length });
    return obs;
  }

  // ---------------- node resolution ----------------
  private async resolveObject(backendId: number): Promise<string> {
    let r: any;
    try {
      r = await this.send("DOM.resolveNode", { backendNodeId: backendId });
    } catch {
      throw new ActError("stale_ref", "node no longer exists");
    }
    const objectId: string | undefined = r?.object?.objectId;
    if (!objectId) throw new ActError("stale_ref", "node could not be resolved");
    return objectId;
  }

  private async callOn(objectId: string, fn: string, args: unknown[] = []): Promise<any> {
    const r = await this.send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: fn, returnByValue: true,
      arguments: args.map((a) => (typeof a === "object" && a !== null && "objectId" in (a as object) ? a : { value: a })),
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value;
  }

  private release(objectId: string): void {
    this.send("Runtime.releaseObject", { objectId }).catch(() => {});
  }

  private backendIdOf(ref: string): number {
    const m = /^e(\d+)$/.exec(ref);
    if (!m) throw new ActError("stale_ref", `invalid ref "${ref}"`);
    return Number(m[1]);
  }

  /** Resolve ref -> live objectId or throw stale_ref. Caller must release. */
  private async liveObject(ref: string): Promise<{ backendId: number; objectId: string }> {
    const backendId = this.backendIdOf(ref);
    const objectId = await this.resolveObject(backendId);
    let connected = false;
    try { connected = (await this.callOn(objectId, FN_IS_CONNECTED)) === true; } catch { /* fallthrough */ }
    if (!connected) {
      this.release(objectId);
      throw new ActError("stale_ref", `ref ${ref} is detached from the document`);
    }
    return { backendId, objectId };
  }

  // ---------------- actions ----------------
  private async quickState(): Promise<{ url: string; hash: string }> {
    try {
      const [{ url }, snap] = await Promise.all([this.pageInfo(), this.snapshot(false)]);
      return { url, hash: snap.hash };
    } catch { return { url: "", hash: "" }; }
  }

  private async settle(maxMs = 4000, quietMs = 120): Promise<boolean> {
    const end = Date.now() + maxMs;
    let quietSince = Date.now();
    while (Date.now() < end) {
      if (this.loadingFrames.size > 0 || this.activeInflight() > 0) quietSince = Date.now();
      else if (Date.now() - quietSince >= quietMs) return true;
      await sleep(25);
    }
    return false;
  }

  async act(action: Action): Promise<ActionResult> {
    if (this.closed) return { ok: false, error: { code: "unknown", message: "session closed" }, pageChanged: false };
    const before = action.type === "done" || action.type === "wait" ? undefined : await this.quickState();
    let result: ActionResult;
    try {
      await this.perform(action);
      let pageChanged = false;
      if (before) {
        const after = await this.quickState();
        pageChanged = after.url !== before.url || after.hash !== before.hash;
      }
      result = { ok: true, pageChanged };
    } catch (e) {
      const err = e instanceof ActError ? e : new ActError("unknown", (e as Error)?.message ?? String(e));
      result = { ok: false, pageChanged: false, error: { code: err.code, message: err.message, ...(err.occluder ? { occluder: err.occluder } : {}) } };
      // a failed action may still have partially changed the page (e.g. timeout after click)
      if (before && (err.code === "timeout" || err.code === "unknown")) {
        const after = await this.quickState();
        result.pageChanged = after.url !== before.url || after.hash !== before.hash;
      }
    }
    this.trace_.record("action", { action: action as unknown as Record<string, unknown>, result: result as unknown as Record<string, unknown> });
    return result;
  }

  private async perform(a: Action): Promise<void> {
    switch (a.type) {
      case "goto": return this.doGoto(a.url);
      case "click": {
        await this.clickRef(a.ref);
        await this.settle();
        return;
      }
      case "type": return this.doType(a.ref, a.text, a.clear ?? false, a.submit ?? false);
      case "select": return this.doSelect(a.ref, a.option);
      case "press": await this.pressKey(a.key); await this.settle(); return;
      case "scroll": return this.doScroll(a.dy);
      case "wait": await sleep(Math.max(0, Math.min(a.ms, 30_000))); await this.settle(1000); return;
      case "done": return;
      default: throw new ActError("unknown", `unsupported action ${(a as { type: string }).type}`);
    }
  }

  private async doGoto(url: string): Promise<void> {
    let r: any;
    try {
      r = await this.send("Page.navigate", { url });
    } catch (e) {
      throw new ActError("navigation_failed", (e as Error).message);
    }
    if (r.errorText) throw new ActError("navigation_failed", r.errorText);
    if (r.loaderId) {
      const start = Date.now();
      // wait for load to begin and finish
      while (Date.now() - start < 15_000) {
        if (this.loadingFrames.size === 0 && this.activeInflight() === 0 && Date.now() - start > 100) break;
        await sleep(25);
      }
      if (this.loadingFrames.size > 0) throw new ActError("timeout", `navigation to ${url} did not finish loading in 15s`);
    }
    await this.settle(2000);
    try {
      const ft = await this.send("Page.getFrameTree");
      const fr = ft.frameTree.frame;
      if (fr.unreachableUrl || String(fr.url ?? "").startsWith("chrome-error:")) {
        throw new ActError("navigation_failed", `navigation to ${url} failed (${fr.unreachableUrl ?? fr.url})`);
      }
    } catch (e) { if (e instanceof ActError) throw e; }
  }

  /** Scroll into view, hit-test the center, throw occluded/not_interactable. Returns point + object. */
  private async prepareTarget(ref: string, checkDisabled = true): Promise<{ objectId: string; backendId: number; x: number; y: number }> {
    const { backendId, objectId } = await this.liveObject(ref);
    try {
      try {
        await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: backendId });
      } catch (e) {
        throw new ActError("not_interactable", `cannot scroll into view: ${(e as Error).message}`);
      }
      if (checkDisabled && (await this.callOn(objectId, FN_IS_DISABLED)) === true) throw new ActError("not_interactable", `${ref} is disabled`);
      const rect = await this.callOn(objectId, FN_RECT);
      if (!rect) throw new ActError("not_interactable", `${ref} has no visible layout box`);
      const x = Math.floor(rect.x + rect.w / 2);
      const y = Math.floor(rect.y + rect.h / 2);
      if (x < 0 || y < 0 || x >= rect.vw || y >= rect.vh) throw new ActError("not_interactable", `${ref} center (${x},${y}) is outside the viewport`);
      let hit: any;
      const probe = async () => {
        try {
          return await this.send("DOM.getNodeForLocation", { x, y, includeUserAgentShadowDOM: false, ignorePointerEvents: false });
        } catch (e) {
          // Chromium sometimes reports "No node found at given location" for a point that is inside the viewport
          // (seen after programmatic scrolling). Fall back to a JS hit test from the target's own document.
          try {
            const r = await this.callOn(objectId, `function(x,y){const h=this.ownerDocument.elementFromPoint(x,y); if(!h) return 'none'; const t=this.nodeType===1?this:this.parentElement; return (h===t||t.contains(h)||h.contains(t))?'ok':'other'}`, [x, y]);
            if (r === "ok") return { backendNodeId: backendId };
            if (r === "other") throw new ActError("occluded", `${ref} is covered by another element`, { role: "generic", name: "" });
          } catch (e2) { if (e2 instanceof ActError) throw e2; }
          throw new ActError("not_interactable", `hit test failed: ${(e as Error).message}`);
        }
      };
      hit = await probe();
      if (hit.backendNodeId !== backendId) { await sleep(120); hit = await probe(); }
      if (hit.backendNodeId !== backendId) {
        const hitObj = await this.resolveObject(hit.backendNodeId);
        try {
          // A hit node in a different JS world (e.g. a main-frame overlay above an iframe target) cannot be passed as an
          // argument to a function running in the target's world: CDP throws. That situation IS occlusion.
          let ok = false;
          try { ok = (await this.callOn(objectId, FN_HIT_OK, [{ objectId: hitObj }])) === true; } catch { ok = false; }
          if (!ok) throw new ActError("occluded", `${ref} is covered by another element`, await this.describeNode(hit.backendNodeId, hitObj));
        } finally { this.release(hitObj); }
      }
      return { objectId, backendId, x, y };
    } catch (e) {
      this.release(objectId);
      throw e;
    }
  }

  private async describeNode(backendId: number, objectId: string): Promise<{ role: string; name: string }> {
    let role = "";
    let name = "";
    try {
      const r = await this.send("Accessibility.getPartialAXTree", { backendNodeId: backendId, fetchRelatives: true });
      const nodes = r.nodes as RawAxNode[];
      const byId = new Map(nodes.map((n) => [n.nodeId, n]));
      let cur: RawAxNode | undefined = nodes.find((n) => n.backendDOMNodeId === backendId);
      while (cur) {
        const rl = roleOf(cur);
        const nm = typeof cur.name?.value === "string" ? cur.name.value.trim() : "";
        if (!cur.ignored && rl && !["generic", "none", "presentation", "StaticText", "InlineTextBox", "RootWebArea", "paragraph", "Section"].includes(rl) && (nm || rl === "dialog" || rl === "alertdialog")) {
          role = rl; name = nm; break;
        }
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
    } catch { /* fall back to DOM description */ }
    if (!role) {
      try {
        const d = await this.callOn(objectId, FN_DESCRIBE_HIT);
        role = d.role || d.tag || "generic";
        name = d.label || d.text || "";
      } catch { role = "generic"; }
    }
    return { role, name };
  }

  private async mouseClickAt(x: number, y: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }

  private async clickRef(ref: string): Promise<void> {
    const t = await this.prepareTarget(ref);
    try { await this.mouseClickAt(t.x, t.y); } finally { this.release(t.objectId); }
  }

  private async doType(ref: string, text: string, clear: boolean, submit: boolean): Promise<void> {
    const t = await this.prepareTarget(ref);
    try {
      if ((await this.callOn(t.objectId, FN_EDITABLE)) !== true) throw new ActError("not_interactable", `${ref} is not an editable text field`);
      await this.mouseClickAt(t.x, t.y); // real click focuses and places the caret
      if (clear) {
        await this.callOn(t.objectId, FN_SELECT_ALL, [true]);
        await this.pressKey("Backspace");
      } else {
        await this.callOn(t.objectId, FN_CARET_END);
      }
      if (text) await this.send("Input.insertText", { text });
      if (submit) await this.pressKey("Enter");
    } finally { this.release(t.objectId); }
    await this.settle();
  }

  private async doSelect(ref: string, option: string): Promise<void> {
    const { objectId } = await this.liveObject(ref);
    try {
      try { await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: this.backendIdOf(ref) }); } catch { /* optional */ }
      if ((await this.callOn(objectId, FN_IS_DISABLED)) === true) throw new ActError("not_interactable", `${ref} is disabled`);
      const r = await this.callOn(objectId, FN_SELECT_OPTION, [option]);
      if (!r?.ok) throw new ActError("not_interactable", r?.why ?? "select failed");
    } finally { this.release(objectId); }
    await this.settle();
  }

  private async pressKey(spec: string): Promise<void> {
    const pk = parseKey(spec);
    if (!pk) throw new ActError("unknown", `unknown key "${spec}"`);
    const { def, modifiers } = pk;
    const mac = process.platform === "darwin";
    const hasCmd = (modifiers & (2 | 4)) !== 0;
    const text = hasCmd || (modifiers & 1) ? undefined : def.text;
    const commands = hasCmd && def.key.toLowerCase() === "a" ? ["selectAll"] : undefined;
    void mac;
    const base = {
      modifiers, key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode,
    };
    await this.send("Input.dispatchKeyEvent", { ...base, type: text ? "keyDown" : "rawKeyDown", ...(text ? { text, unmodifiedText: text } : {}), ...(commands ? { commands } : {}) });
    await this.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
  }

  private async doScroll(dy: number): Promise<void> {
    const vp = await this.send("Runtime.evaluate", { expression: "[innerWidth,innerHeight,scrollY]", returnByValue: true });
    const [w, h, y0] = vp.result.value as number[];
    await this.send("Runtime.evaluate", { expression: `window.scrollBy({top:${Number(dy) || 0},left:0,behavior:'instant'})` });
    const y1 = ((await this.send("Runtime.evaluate", { expression: "scrollY", returnByValue: true })).result.value as number);
    if (y1 === y0) {
      await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: Math.floor(w! / 2), y: Math.floor(h! / 2), deltaX: 0, deltaY: dy });
    }
    // wait for (possibly smooth) scroll to stop
    let last = -1;
    for (let i = 0; i < 20; i++) {
      await sleep(50);
      const r = await this.send("Runtime.evaluate", { expression: "scrollY", returnByValue: true });
      const y = r.result.value as number;
      if (y === last) break;
      last = y;
    }
  }

  // ---------------- extract ----------------
  async extract(schema: ExtractSchema): Promise<Record<string, unknown> | Record<string, unknown>[]> {
    const { nodes } = await this.snapshot(false);
    const byRef = new Map(nodes.map((n) => [n.ref, n]));
    const matchesFor = (f: ExtractField): FlatNode[] => {
      if (f.ref) {
        const n = byRef.get(f.ref);
        return n ? [n] : [];
      }
      const re = f.nameMatches ? new RegExp(f.nameMatches, "i") : undefined;
      return nodes.filter((n) => (!f.role || n.role.toLowerCase() === f.role.toLowerCase()) && (!re || re.test(n.name)) && (f.role || re || false));
    };
    const withText = async (n: FlatNode): Promise<FlatNode> => {
      if (n.name || n.value) return n;
      try {
        const { objectId } = await this.liveObject(n.ref);
        try {
          const t = await this.callOn(objectId, "function(){return ((this.innerText!==undefined?this.innerText:this.textContent)||'').replace(/\\s+/g,' ').trim()}");
          return t ? { ...n, name: String(t) } : n;
        } finally { this.release(objectId); }
      } catch { return n; }
    };
    const all = await Promise.all(schema.fields.map(async (f) => ({ f, ms: await Promise.all(matchesFor(f).map(withText)) })));
    if (schema.list) {
      const rows = Math.max(0, ...all.map((x) => x.ms.length));
      return Array.from({ length: rows }, (_, i) => Object.fromEntries(all.map(({ f, ms }) => [f.name, coerce(ms[i], f.as)])));
    }
    return Object.fromEntries(all.map(({ f, ms }) => [f.name, coerce(ms[0], f.as)]));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try { await this.context.close(); } catch { /* already gone */ }
    if (this.ownsBrowser) { try { await this.browser.close(); } catch { /* ignore */ } }
  }
}

// ---------------- helpers ----------------
export function coerce(n: AxNode | undefined, as: ExtractField["as"] = "string"): string | number | boolean | null {
  if (!n) return null;
  if (as === "boolean") {
    if (n.state.checked !== undefined) return n.state.checked === true;
    const s = (n.value ?? n.name).trim();
    return /^(true|yes|on|1|checked)$/i.test(s);
  }
  const raw = n.value !== undefined && n.value !== "" ? n.value : n.name;
  if (as === "number") {
    const m = /-?\d[\d,]*(?:\.\d+)?|-?\.\d+/.exec(raw);
    if (!m) return null;
    const v = Number(m[0].replace(/,/g, ""));
    return Number.isFinite(v) ? v : null;
  }
  return raw;
}

function polyArea(q: number[]): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    a += q[i * 2]! * q[j * 2 + 1]! - q[j * 2]! * q[i * 2 + 1]!;
  }
  return Math.abs(a) / 2;
}
function boundsOf(q: number[]): { x: number; y: number; w: number; h: number } {
  const xs = [q[0]!, q[2]!, q[4]!, q[6]!];
  const ys = [q[1]!, q[3]!, q[5]!, q[7]!];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(...xs) - x), h: Math.round(Math.max(...ys) - y) };
}

export function hashNodes(nodes: AxNode[]): string {
  const h = createHash("sha1");
  for (const n of nodes) {
    h.update(`${n.ref}|${n.role}|${n.name}|${n.value ?? ""}|${n.state.disabled ? 1 : 0}${String(n.state.checked ?? "")}${String(n.state.expanded ?? "")}\n`);
  }
  return h.digest("hex").slice(0, 16);
}

export async function launchBrowser(opts: LaunchOptions = {}): Promise<Browser> {
  const executablePath = opts.executablePath ?? process.env.WAG_CHROMIUM_PATH ?? process.env.CHROME_PATH ?? undefined;
  return chromium.launch({
    headless: opts.headless ?? true,
    executablePath,
    args: ["--disable-dev-shm-usage", "--no-sandbox", ...(opts.args ?? [])],
  });
}

/** Launch a headless chromium (unless opts.browser is given) and return a ready Session. */
export async function launchSession(opts: LaunchOptions = {}): Promise<Session> {
  const owns = !opts.browser;
  const browser = opts.browser ?? (await launchBrowser(opts));
  try {
    return await Session.create(browser, opts, owns);
  } catch (e) {
    if (owns) await browser.close().catch(() => {});
    throw e;
  }
}
