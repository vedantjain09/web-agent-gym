import type { Agent, AgentContext, Action, AxNode } from "@wag/shared";
import { tokens } from "./util.js";

const STOP = new Set(("a an the and or to of in on at for with from by is are be it its this that then your my me i you please " +
  "click button link field input enter type select choose page site item items all any each one first last using use make sure so as into").split(" "));

const FILL_ROLES = new Set(["textbox", "searchbox", "textarea", "spinbutton"]);
const PICK_ROLES = new Set(["combobox", "listbox", "select"]);
const CLICK_ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "menuitem", "tab"]);

export interface Candidate { text: string; pos: number }

/** Quoted strings, e-mails and bare numbers from the instruction, with character offsets. */
export function extractValues(instr: string): Candidate[] {
  const out: Candidate[] = [];
  const re = /"([^"]+)"|'([^']+)'|“([^”]+)”|([\w.+-]+@[\w-]+\.[\w.]+)|\b(\d+(?:\.\d+)?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(instr))) out.push({ text: m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5], pos: m.index });
  return out;
}

function overlap(name: string, instrToks: Set<string>): number {
  const t = tokens(name).filter((x) => !STOP.has(x));
  if (!t.length) return 0;
  return t.filter((x) => instrToks.has(x)).length / t.length;
}

/**
 * Generic, task-agnostic baseline: greedily fills inputs whose names overlap the instruction (value = nearest
 * quoted/e-mail/number literal after the field word), then clicks the best-overlapping buttons. No site knowledge.
 */
export class HeuristicAgent implements Agent {
  name = "heuristic";

  async next(ctx: AgentContext): Promise<{ action: Action }> {
    const instr = ctx.task.instruction;
    const iToks = new Set(tokens(instr).filter((t) => !STOP.has(t)));
    const obs = await ctx.session.observe();
    const nameOf = new Map<string, string>(obs.nodes.map((n) => [n.ref, `${n.role}|${n.name}`]));
    const acted = new Map<string, number>();
    const refKey = (ref: string) => nameOf.get(ref);
    for (const h of ctx.history) {
      const a = h.action;
      if ("ref" in a) {
        const k = refKey(a.ref) ?? a.ref;
        acted.set(k, (acted.get(k) ?? 0) + 1);
      }
    }
    const vals = extractValues(instr);
    const lower = instr.toLowerCase();

    const valueFor = (n: AxNode): string | null => {
      const toks = tokens(n.name).filter((t) => !STOP.has(t) && iToks.has(t));
      if (!toks.length || !vals.length) return null;
      let pos = -1;
      for (const t of toks) { const p = lower.indexOf(t); if (p >= 0) { pos = p; break; } }
      if (pos < 0) return null;
      const after = vals.filter((v) => v.pos >= pos).sort((a, b) => a.pos - b.pos)[0];
      return (after ?? vals[vals.length - 1]).text;
    };

    // 1. unfilled inputs
    for (const n of obs.nodes) {
      if (n.state.disabled) continue;
      const key = `${n.role}|${n.name}`;
      if ((acted.get(key) ?? 0) >= 1) continue;
      if (FILL_ROLES.has(n.role) && overlap(n.name, iToks) > 0) {
        const v = valueFor(n);
        if (v != null) return { action: { type: "type", ref: n.ref, text: v, clear: true } };
      }
      if (PICK_ROLES.has(n.role) && overlap(n.name, iToks) > 0) {
        const v = valueFor(n);
        if (v != null) return { action: { type: "select", ref: n.ref, option: v } };
      }
    }
    // 2. best unclicked clickable
    let best: { n: AxNode; s: number } | null = null;
    for (const n of obs.nodes) {
      if (!CLICK_ROLES.has(n.role) || n.state.disabled) continue;
      const key = `${n.role}|${n.name}`;
      if ((acted.get(key) ?? 0) >= 1) continue;
      const s = overlap(n.name, iToks);
      if (s >= 0.5 && (!best || s > best.s)) best = { n, s };
    }
    if (best) return { action: { type: "click", ref: best.n.ref } };
    return { action: { type: "done", claim: "no further matching elements" } };
  }
}
