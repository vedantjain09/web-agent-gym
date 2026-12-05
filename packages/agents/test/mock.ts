import type { Action, ActionResult, AxNode, BrowserSession, Observation, TaskSpec } from "@wag/shared";

export const task = (o: Partial<TaskSpec> = {}): TaskSpec => ({
  id: "t1", site: "shop", instruction: "x", difficulty: "easy", maxSteps: 10, startPath: "/", ...o,
});

export function node(ref: string, role: string, name: string, extra: Partial<AxNode> = {}): AxNode {
  return { ref, role, name, state: {}, ...extra };
}

/** Scriptable fake session: nodes can be a function of the actions performed so far. */
export class MockSession implements BrowserSession {
  actions: Action[] = [];
  selectors: Record<string, string> = {}; // css -> ref
  constructor(public nodes: AxNode[] | ((actions: Action[]) => AxNode[]), public failFirstClickOccluded = false) {}
  private cur() { return typeof this.nodes === "function" ? this.nodes(this.actions) : this.nodes; }
  async observe(): Promise<Observation> {
    return { url: "http://localhost:1/shop", title: "t", hash: "h", nodes: this.cur() };
  }
  async act(a: Action): Promise<ActionResult> {
    if (this.failFirstClickOccluded && a.type === "click" && this.actions.length === 0) {
      this.actions.push(a);
      return { ok: false, error: { code: "occluded", message: "m", occluder: { role: "dialog", name: "cookies" } }, pageChanged: false };
    }
    this.actions.push(a);
    return { ok: true, pageChanged: true };
  }
  async extract() { return {}; }
  trace() { return []; }
  async cdp(method: string, params: any = {}): Promise<unknown> {
    if (method === "Runtime.evaluate") {
      const sel = JSON.parse(params.expression.slice(params.expression.lastIndexOf("(") + 1, params.expression.lastIndexOf(")")));
      const ref = this.selectors[sel];
      return ref ? { result: { objectId: "obj:" + ref } } : { result: { subtype: "null" } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: Number(String(params.objectId).slice(5)) } };
    return {};
  }
  async close() {}
}

/** Drive an agent against a session the way the harness does. */
export async function drive(agent: import("@wag/shared").Agent, session: MockSession, t = task(), max = 20) {
  const history: { action: Action; result: ActionResult }[] = [];
  for (let step = 0; step < max; step++) {
    const { action } = await agent.next({ task: t, session, step, history });
    if (action.type === "done") return { history, done: action };
    const result = await session.act(action);
    history.push({ action, result });
  }
  return { history, done: null };
}
