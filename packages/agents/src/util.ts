import type { AxNode, BrowserSession, Ref } from "@wag/shared";

export const INTERACTIVE_ROLES = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "checkbox", "radio",
  "switch", "menuitem", "tab", "option", "spinbutton", "slider", "textarea", "select",
]);

export function isInteractive(n: AxNode): boolean {
  return INTERACTIVE_ROLES.has(n.role) && !n.state.disabled;
}

export function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9@. ]+/g, " ").replace(/\s+/g, " ").trim();
}

export function tokens(s: string): string[] {
  return norm(s).split(" ").filter((t) => t.length > 0);
}

/** FNV-1a 32-bit hash, deterministic, used for seeding stateless agents. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32 PRNG. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FIND_FN = `(sel) => {
  // all matches of s under root, piercing open shadow roots, document order (roots first, then shadow trees)
  const all = (root, s, acc) => {
    try { root.querySelectorAll(s).forEach((e) => acc.push(e)); } catch (e) { return acc; }
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) all(el.shadowRoot, s, acc);
    return acc;
  };
  const rendered = (e) => e.getClientRects().length > 0;
  let docs = [document];
  const parts = sel.split('>>>').map((x) => x.trim());
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const found = [];
    for (const d of docs) for (const e of all(d, parts[i], [])) if (rendered(e) || !last && e.contentDocument) found.push(e);
    if (!found.length) return null;
    if (last) return found.find(rendered) || null; // first RENDERED match, like an auto-waiting locator
    docs = found.map((f) => f.contentDocument).filter(Boolean);
    if (!docs.length) return null;
  }
  return null;
}`;

/**
 * Resolve a CSS selector in the live page to the driver's Ref ("e" + backendNodeId, per the shared contract).
 * Pierces open shadow roots; `A >>> B` addresses B inside the same-origin iframe matched by A.
 * Returns null when nothing visible matches.
 */
export async function resolveSelector(session: BrowserSession, selector: string): Promise<Ref | null> {
  const ev = (await session.cdp("Runtime.evaluate", { expression: `(${FIND_FN})(${JSON.stringify(selector)})`, returnByValue: false })) as
    { result?: { objectId?: string; subtype?: string }; exceptionDetails?: unknown };
  const objectId = ev.result?.objectId;
  if (!objectId || ev.result?.subtype === "null") return null;
  try {
    const d = (await session.cdp("DOM.describeNode", { objectId })) as { node: { backendNodeId: number } };
    return "e" + d.node.backendNodeId;
  } finally {
    void Promise.resolve(session.cdp("Runtime.releaseObject", { objectId })).catch(() => undefined);
  }
}

/**
 * Refs of the element's ancestors (nearest first, crossing shadow roots and iframes), up to `max`.
 * Used when a CSS selector hits a node (span, label wrapper) that has no AX node of its own.
 */
export async function ancestorRefs(session: BrowserSession, ref: Ref, max = 6): Promise<Ref[]> {
  const out: Ref[] = [];
  const id = Number(ref.slice(1));
  let cur = ((await session.cdp("DOM.resolveNode", { backendNodeId: id })) as { object?: { objectId?: string } }).object?.objectId;
  for (let i = 0; i < max && cur; i++) {
    const up = (await session.cdp("Runtime.callFunctionOn", {
      objectId: cur, returnByValue: false,
      functionDeclaration: "function(){return this.parentElement||(this.getRootNode&&this.getRootNode().host)||null}",
    })) as { result?: { objectId?: string; subtype?: string } };
    void Promise.resolve(session.cdp("Runtime.releaseObject", { objectId: cur })).catch(() => undefined);
    cur = up.result?.subtype === "null" ? undefined : up.result?.objectId;
    if (!cur) break;
    const d = (await session.cdp("DOM.describeNode", { objectId: cur })) as { node: { backendNodeId: number } };
    out.push("e" + d.node.backendNodeId);
  }
  if (cur) void Promise.resolve(session.cdp("Runtime.releaseObject", { objectId: cur })).catch(() => undefined);
  return out;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Poll until `fn` returns non-null (auto-wait semantics, like Playwright's actionability wait). */
export async function pollFor<T>(fn: () => Promise<T | null>, timeoutMs: number, everyMs: number): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v != null) return v;
    if (Date.now() >= end) return null;
    await sleep(everyMs);
  }
}

export type SolutionOp = "click" | "type" | "select" | "goto" | "press";
export interface SolutionStep {
  op: SolutionOp;
  selector?: string;
  text?: string;
  option?: string;
  url?: string;
  key?: string;
}
export type SolutionTable = Record<string, { steps: SolutionStep[] }>;

export function absUrl(url: string, current: string): string {
  try { return new URL(url, current).toString(); } catch { return url; }
}
