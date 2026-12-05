import type { Agent, AgentContext, Action } from "@wag/shared";
import { absUrl, pollFor, resolveSelector, type SolutionTable } from "./util.js";

/**
 * Knows per-task CSS selectors recorded on the UNPERTURBED site. Replays them blindly.
 * No semantic fallback by design: it is the "brittle locator" arm of the experiment.
 */
export class CssOracleAgent implements Agent {
  name = "css-oracle";
  constructor(private selectors: SolutionTable, private opts: { waitMs?: number; pollMs?: number } = {}) {}

  async next(ctx: AgentContext): Promise<{ action: Action }> {
    const plan = this.selectors[ctx.task.id]?.steps;
    if (!plan) return { action: { type: "done", claim: "no plan for task" } };
    // history entries that were "wait" retries do not advance the plan
    const idx = ctx.history.filter((h) => h.action.type !== "wait").length;
    if (idx >= plan.length) return { action: { type: "done", claim: "plan finished" } };
    const step = plan[idx];
    switch (step.op) {
      case "goto":
        return { action: { type: "goto", url: absUrl(step.url!, (await ctx.session.observe()).url) } };
      case "press":
        return { action: { type: "press", key: step.key! } };
    }
    await ctx.session.observe(); // make sure the driver knows current nodes before we address by ref
    // auto-wait for the selector (flaky pages render late), then give up: no semantic fallback by design
    const ref = await pollFor(() => resolveSelector(ctx.session, step.selector!), this.opts.waitMs ?? 5000, this.opts.pollMs ?? 150);
    if (!ref) return { action: { type: "done", claim: `selector not found: ${step.selector}` } };
    if (step.op === "click") return { action: { type: "click", ref } };
    if (step.op === "type") return { action: { type: "type", ref, text: step.text ?? "", clear: true } };
    return { action: { type: "select", ref, option: step.option! } };
  }
}
