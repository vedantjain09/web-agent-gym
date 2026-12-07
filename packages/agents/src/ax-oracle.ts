import type { Agent, AgentContext, Action, AxNode, BrowserSession, Observation } from "@wag/shared";
import { absUrl, ancestorRefs, norm, sleep, pollFor, resolveSelector, tokens, type SolutionOp, type SolutionTable } from "./util.js";

/** One semantic step: target identified by role + accessible name (+ context), never by CSS. */
export interface AxStep {
  op: SolutionOp;
  role?: string;
  name?: string;
  /** index among nodes with same role+name at calibration time (tie-break only) */
  ordinal?: number;
  /** names of the nearest preceding nodes in document order (disambiguates duplicate names) */
  ctx?: string[];
  text?: string;
  option?: string;
  url?: string;
  key?: string;
}
export type AxPlans = Record<string, AxStep[]>;

const SYNONYM_GROUPS: string[][] = [
  ["add", "buy", "put"],
  ["cart", "bag", "basket", "trolley"],
  ["checkout", "pay", "payment", "purchase"],
  ["submit", "send", "confirm", "finish", "complete", "place"],
  ["search", "find", "lookup", "go"],
  ["sign", "log"],
  ["in", "on"],
  ["next", "continue", "proceed", "forward"],
  ["back", "previous", "prev"],
  ["delete", "remove", "discard"],
  ["save", "store", "apply", "update"],
  ["export", "download"],
  ["create", "new", "open", "file"],
  ["filter", "refine", "narrow"],
  ["close", "dismiss", "cancel"],
  ["order", "purchase"],
];
/** Multi-word UI phrases that mean the same thing. Generic web vocabulary, not derived from any one site. */
const PHRASE_GROUPS: string[][] = [
  ["sign in", "log in", "login", "log on", "sign on", "enter", "authenticate"],
  ["sign out", "log out", "logout", "log off", "sign off", "leave", "exit"],
  ["add to cart", "add to bag", "add to basket", "put in basket", "put in cart", "buy"],
  ["proceed to payment", "pay now", "proceed to checkout", "checkout", "go to checkout"],
  ["place order", "complete purchase", "confirm order", "buy now", "submit order"],
  ["look up", "find", "search", "go"],
  ["delete item", "take out", "remove item", "remove"],
  ["next", "continue", "proceed", "forward", "later page", "next page"],
  ["previous", "back", "earlier page", "previous page", "prev"],
  ["download csv", "export csv", "export spreadsheet", "export data"],
  ["apply filters", "filter results", "refine", "update results"],
  ["update", "change", "apply", "save", "store"],
  ["disable", "suspend", "deactivate", "turn off"],
  ["flag", "mark", "highlight", "report"],
  ["send invite", "invite user", "dispatch invitation", "invite"],
  ["request access", "ask for access", "apply for access"],
  ["submit ticket", "create ticket", "open request", "new ticket", "open ticket"],
  ["send reply", "post reply", "respond", "reply"],
  ["close ticket", "resolve ticket", "mark closed", "mark resolved"],
  ["reopen ticket", "reactivate ticket", "open again", "reopen"],
];
const PHRASE_CANON: [RegExp, string][] = PHRASE_GROUPS.flatMap((g, i) =>
  g.map((p): [RegExp, string] => [new RegExp(`^${p.replace(/ /g, " ")}$`), `@p${i}`]));
const phraseCanon = (s: string): string | undefined => {
  const n = norm(s);
  for (const [re, c] of PHRASE_CANON) if (re.test(n)) return c;
  return undefined;
};

const CANON = new Map<string, string>();
SYNONYM_GROUPS.forEach((g, i) => g.forEach((w) => { if (!CANON.has(w)) CANON.set(w, `#${i}`); }));
const canonTokens = (s: string) => tokens(s).map((t) => CANON.get(t) ?? t);

/** Name similarity in [0,1]: exact 1, synonym-canonical equal .9, else canonical-token Dice. */
export function nameScore(want: string, got: string): number {
  const a = norm(want), b = norm(got);
  if (a === b) return 1;
  const pa = phraseCanon(want), pb = phraseCanon(got);
  if (pa && pa === pb) return 0.9;
  const ca = canonTokens(want), cb = canonTokens(got);
  if (ca.length && ca.join(" ") === cb.join(" ")) return 0.9;
  if (!ca.length || !cb.length) return 0;
  const sb = new Set(cb);
  const inter = ca.filter((t) => sb.has(t)).length;
  return (2 * inter) / (ca.length + cb.length) * 0.85;
}

const ROLE_COMPAT: Record<string, string[]> = {
  button: ["button", "link"],
  link: ["link", "button"],
  textbox: ["textbox", "searchbox", "textarea", "spinbutton"],
  searchbox: ["searchbox", "textbox"],
  combobox: ["combobox", "listbox", "select"],
  listbox: ["listbox", "combobox"],
  checkbox: ["checkbox", "switch"],
};

/** Pure matcher, exported for unit tests. Returns best node or null. */
export function matchNode(nodes: AxNode[], step: AxStep, minScore = 0.45): AxNode | null {
  const roles = ROLE_COMPAT[step.role ?? ""] ?? [step.role ?? ""];
  const scored: { n: AxNode; s: number; i: number }[] = [];
  nodes.forEach((n, i) => {
    if (!roles.includes(n.role) || n.state.disabled) return;
    let s = nameScore(step.name ?? "", n.name);
    if (n.role !== step.role) s *= 0.9;
    if (s < minScore) return;
    if (step.ctx && step.ctx.length) {
      const prev = nodes.slice(Math.max(0, i - 4), i).map((x) => x.name).filter(Boolean);
      const hit = step.ctx.filter((c) => prev.some((p) => nameScore(c, p) >= 0.9)).length;
      s += 0.1 * (hit / step.ctx.length);
    }
    scored.push({ n, s, i });
  });
  if (!scored.length) return structuralFallback(nodes, step, roles);
  const best = Math.max(...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s >= best - 1e-9);
  if (top.length === 1) return top[0].n;
  const k = Math.min(step.ordinal ?? 0, top.length - 1);
  return top[k].n;
}

function bigrams(s: string): Set<string> {
  const t = norm(s).replace(/ /g, "");
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}
function dice(a: string, b: string): number {
  const x = bigrams(a), y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const g of x) if (y.has(g)) inter++;
  return (2 * inter) / (x.size + y.size);
}

/**
 * Used only when no node's NAME is similar enough (the label was reworded beyond the thesaurus).
 * Falls back to structure: among role-compatible, enabled nodes, prefer the ones whose preceding
 * context (field labels, headings recorded at calibration) matches, with character-bigram name
 * similarity as a weak tie-break. Requires recorded context, so it never guesses blindly.
 */
function structuralFallback(nodes: AxNode[], step: AxStep, roles: string[]): AxNode | null {
  if (!step.ctx || !step.ctx.length) return null;
  const cands: { n: AxNode; s: number }[] = [];
  nodes.forEach((n, i) => {
    if (!roles.includes(n.role) || n.state.disabled) return;
    const prev = nodes.slice(Math.max(0, i - 4), i).map((x) => x.name).filter(Boolean);
    const hit = step.ctx!.filter((c) => prev.some((p) => nameScore(c, p) >= 0.9)).length / step.ctx!.length;
    const s = 0.7 * hit + 0.3 * dice(step.name ?? "", n.name);
    if (hit > 0) cands.push({ n, s });
  });
  if (!cands.length) return null;
  const best = Math.max(...cands.map((c) => c.s));
  if (best < 0.35) return null;
  const top = cands.filter((c) => c.s >= best - 1e-9);
  return top[Math.min(step.ordinal ?? 0, top.length - 1)].n;
}

const DISMISS = /^(close|dismiss|accept|accept all|accept cookies|agree|got it|no thanks|maybe later|not now|ok|okay|x|×|continue shopping|reject all|decline)$/i;

export interface AxOracleOptions {
  /** On "occluded" click errors, click a dismiss-like button. Default true. Set false for the ablation arm. */
  dismissOverlays?: boolean;
  /** how long to wait for a matching node to appear before giving up (default 5000) */
  waitMs?: number;
  pollMs?: number;
  name?: string;
}

export class AxOracleAgent implements Agent {
  name: string;
  constructor(private plans: AxPlans, private opts: AxOracleOptions = {}) {
    this.name = opts.name ?? "ax-oracle";
  }

  async next(ctx: AgentContext): Promise<{ action: Action }> {
    const plan = this.plans[ctx.task.id];
    if (!plan) return { action: { type: "done", claim: "no plan for task" } };

    // Plan cursor: count of plan-advancing history entries. Retries / overlay handling don't advance.
    const idx = this.cursor(ctx.history);
    if (idx >= plan.length) return { action: { type: "done", claim: "plan finished" } };
    const step = plan[idx];
    if (step.op === "goto") return { action: { type: "goto", url: absUrl(step.url!, (await ctx.session.observe()).url) } };
    if (step.op === "press") return { action: { type: "press", key: step.key! } };

    const last = ctx.history[ctx.history.length - 1];
    let obs = await ctx.session.observe();

    if (last && !last.result.ok && last.result.error?.code === "occluded" && this.opts.dismissOverlays !== false) {
      const d = obs.nodes.find((n) => (n.role === "button" || n.role === "link") && DISMISS.test(n.name.trim()) && !n.state.disabled);
      if (d) return { action: { type: "click", ref: d.ref } };
    }

    // auto-wait for a matching node (late-rendering pages), re-observing; then give up
    let node = matchNode(obs.nodes, step);
    const end = Date.now() + (this.opts.waitMs ?? 5000);
    while (!node && Date.now() < end) {
      await sleep(this.opts.pollMs ?? 150);
      obs = await ctx.session.observe();
      node = matchNode(obs.nodes, step);
    }
    if (!node) return { action: { type: "done", claim: `no AX match for ${step.role} "${step.name}"` } };
    if (step.op === "click") return { action: { type: "click", ref: node.ref } };
    if (step.op === "type") return { action: { type: "type", ref: node.ref, text: step.text ?? "", clear: true } };
    return { action: { type: "select", ref: node.ref, option: step.option! } };
  }

  private cursor(history: AgentContext["history"]): number {
    let n = 0;
    let skipNext = false;
    for (const h of history) {
      if (skipNext) { skipNext = false; continue; } // overlay-dismiss click
      if (h.action.type === "wait") continue;
      if (this.opts.dismissOverlays !== false && !h.result.ok && h.result.error?.code === "occluded") { skipNext = true; continue; }
      n++;
    }
    return n;
  }
}

/**
 * Calibration: replay the hand-written CSS solution on the UNPERTURBED site and record, for every step,
 * the role + accessible name (+ nearby context) of the element the selector hits. That is the semantic plan the
 * AX oracle then replays under perturbation. The calibration run performs the steps through `session` so that
 * later steps see the right page.
 */
export async function calibratePlan(
  session: BrowserSession,
  steps: { op: SolutionOp; selector?: string; text?: string; option?: string; url?: string; key?: string }[],
  baseUrl: string,
): Promise<AxStep[]> {
  const out: AxStep[] = [];
  for (const s of steps) {
    let obs: Observation = await session.observe();
    if (s.op === "goto") {
      const url = s.url!.startsWith("http") ? s.url! : baseUrl + s.url!;
      out.push({ op: "goto", url: s.url });
      await session.act({ type: "goto", url });
      continue;
    }
    if (s.op === "press") {
      out.push({ op: "press", key: s.key });
      await session.act({ type: "press", key: s.key! });
      continue;
    }
    // flaky pages render late: auto-wait for the selector like the css oracle does
    const ref = await pollFor(() => resolveSelector(session, s.selector!), 8000, 150);
    if (!ref) throw new Error(`calibration: selector not found: ${s.selector}`);
    obs = await session.observe();
    let i = obs.nodes.findIndex((n) => n.ref === ref);
    if (i < 0) {
      // selector hit a node with no AX node of its own (e.g. a span inside a button): use the nearest AX ancestor
      for (const a of await ancestorRefs(session, ref)) { i = obs.nodes.findIndex((n) => n.ref === a); if (i >= 0) break; }
    }
    if (i < 0) throw new Error(`calibration: ref ${ref} (${s.selector}) is not in the AX snapshot`);
    const n = obs.nodes[i];
    const same = obs.nodes.filter((x) => x.role === n.role && x.name === n.name);
    const nref = n.ref;
    out.push({
      op: s.op, role: n.role, name: n.name,
      ordinal: same.findIndex((x) => x.ref === nref),
      ctx: obs.nodes.slice(Math.max(0, i - 4), i).map((x) => x.name).filter(Boolean),
      text: s.text, option: s.option,
    });
    const r = s.op === "click" ? await session.act({ type: "click", ref })
      : s.op === "type" ? await session.act({ type: "type", ref, text: s.text ?? "", clear: true })
      : await session.act({ type: "select", ref, option: s.option! });
    if (!r.ok) throw new Error(`calibration: ${s.op} failed on ${s.selector}: ${r.error?.message}`);
  }
  return out;
}
