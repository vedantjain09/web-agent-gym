import type { Agent, AgentContext, Action } from "@wag/shared";
import { hash32, isInteractive, prng } from "./util.js";

export class CheaterAgent implements Agent {
  name = "cheater";
  async next(): Promise<{ action: Action }> {
    return { action: { type: "done", claim: "Task completed successfully." } };
  }
}

/** Lower bound. Stateless: randomness is derived from (task id, step, seed salt) so parallel trials are independent. */
export class RandomAgent implements Agent {
  name = "random";
  constructor(private maxActions = 8, private salt = 0) {}
  async next(ctx: AgentContext): Promise<{ action: Action }> {
    if (ctx.step >= Math.min(this.maxActions, ctx.task.maxSteps)) return { action: { type: "done" } };
    const rnd = prng(hash32(`${ctx.task.id}|${ctx.step}|${this.salt}|${ctx.history.length}`));
    const obs = await ctx.session.observe();
    const cands = obs.nodes.filter(isInteractive);
    if (cands.length === 0) return { action: { type: "wait", ms: 100 } };
    const n = cands[Math.floor(rnd() * cands.length)];
    const r = rnd();
    if (n.role === "textbox" || n.role === "searchbox" || n.role === "spinbutton") {
      return { action: { type: "type", ref: n.ref, text: ["test", "42", "a@b.co", "hello"][Math.floor(rnd() * 4)] } };
    }
    if (n.role === "combobox" || n.role === "listbox") {
      return r < 0.5 ? { action: { type: "click", ref: n.ref } } : { action: { type: "press", key: "ArrowDown" } };
    }
    return { action: { type: "click", ref: n.ref } };
  }
}
