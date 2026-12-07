import { describe, it, expect } from "vitest";
import http from "node:http";
import { AxOracleAgent, CheaterAgent, CssOracleAgent, HeuristicAgent, LlmAgent, RandomAgent, matchNode, nameScore, extractValues } from "../src/index.js";
import { MockSession, drive, node, task } from "./mock.js";

describe("cheater", () => {
  it("says done immediately without acting", async () => {
    const s = new MockSession([]);
    const r = await drive(new CheaterAgent(), s);
    expect(r.history.length).toBe(0);
    expect(r.done?.type).toBe("done");
  });
});

describe("random", () => {
  it("is deterministic per (task, step) and stops", async () => {
    const nodes = [node("e1", "button", "A"), node("e2", "textbox", "B"), node("e3", "link", "C")];
    const a = await drive(new RandomAgent(5), new MockSession(nodes));
    const b = await drive(new RandomAgent(5), new MockSession(nodes));
    expect(a.history.map((h) => h.action)).toEqual(b.history.map((h) => h.action));
    expect(a.history.length).toBe(5);
  });
});

describe("css-oracle", () => {
  const table = { t1: { steps: [{ op: "click" as const, selector: "#add" }, { op: "type" as const, selector: "#q", text: "hi" }] } };
  it("replays selectors when they resolve", async () => {
    const s = new MockSession([node("e5", "button", "Add"), node("e6", "textbox", "Q")]);
    s.selectors = { "#add": "e5", "#q": "e6" };
    const r = await drive(new CssOracleAgent(table), s);
    expect(s.actions).toEqual([{ type: "click", ref: "e5" }, { type: "type", ref: "e6", text: "hi", clear: true }]);
    expect(r.done?.type).toBe("done");
  });
  it("gives up after retries when selector no longer matches (classRename)", async () => {
    const s = new MockSession([node("e5", "button", "Add")]);
    s.selectors = {}; // renamed
    const r = await drive(new CssOracleAgent(table, { waitMs: 30, pollMs: 5 }), s);
    expect(r.done?.claim).toMatch(/selector not found/);
    expect(s.actions.filter((a) => a.type === "click").length).toBe(0);
  });
});

describe("ax matching", () => {
  it("scores synonyms", () => {
    expect(nameScore("Add to cart", "Add to bag")).toBeGreaterThanOrEqual(0.9);
    expect(nameScore("Add to cart", "Checkout")).toBeLessThan(0.45);
  });
  it("disambiguates duplicates by context then ordinal", () => {
    const nodes = [node("a", "text", "Mug"), node("b", "button", "Add to cart"), node("c", "text", "Lamp"), node("d", "button", "Add to cart")];
    expect(matchNode(nodes, { op: "click", role: "button", name: "Add to cart", ctx: ["Lamp"], ordinal: 0 })?.ref).toBe("d");
    expect(matchNode(nodes, { op: "click", role: "button", name: "Add to cart", ordinal: 1 })?.ref).toBe("d");
  });
  it("returns null when nothing resembles it", () => {
    expect(matchNode([node("a", "button", "Zzz")], { op: "click", role: "button", name: "Checkout" })).toBeNull();
  });
});

describe("ax-oracle", () => {
  const plans = { t1: [
    { op: "click" as const, role: "button", name: "Add to cart", ordinal: 0, ctx: [] },
    { op: "type" as const, role: "textbox", name: "Email", text: "a@b.co" },
  ] };
  it("survives shuffled order + paraphrased label", async () => {
    const s = new MockSession([node("e9", "textbox", "Email"), node("e8", "button", "Add to bag")]);
    await drive(new AxOracleAgent(plans), s);
    expect(s.actions).toEqual([{ type: "click", ref: "e8" }, { type: "type", ref: "e9", text: "a@b.co", clear: true }]);
  });
  it("dismisses an overlay then retries the same step", async () => {
    const s = new MockSession([node("e1", "button", "Accept"), node("e8", "button", "Add to cart"), node("e9", "textbox", "Email")], true);
    await drive(new AxOracleAgent(plans), s);
    const types = s.actions.map((a) => a.type + ":" + ((a as any).ref ?? ""));
    expect(types).toEqual(["click:e8", "click:e1", "click:e8", "type:e9"]);
  });
  it("ablation without dismissal fails under overlay", async () => {
    const s = new MockSession([node("e1", "button", "Accept"), node("e8", "button", "Add to cart"), node("e9", "textbox", "Email")], true);
    await drive(new AxOracleAgent(plans, { dismissOverlays: false }), s);
    expect(s.actions.some((a) => a.type === "click" && (a as any).ref === "e1")).toBe(false);
  });
});

describe("heuristic", () => {
  it("fills named fields from quoted values then clicks the matching button", async () => {
    const t = task({ instruction: 'Fill the email with "bob@x.io" and the name with "Bob" then press Place order' });
    const s = new MockSession([
      node("e1", "textbox", "Name"), node("e2", "textbox", "Email"), node("e3", "button", "Place order"), node("e4", "button", "Cancel"),
    ]);
    await drive(new HeuristicAgent(), s, t);
    expect(s.actions).toEqual([
      { type: "type", ref: "e1", text: "Bob", clear: true },
      { type: "type", ref: "e2", text: "bob@x.io", clear: true },
      { type: "click", ref: "e3" },
    ]);
  });
  it("extracts literals", () => {
    expect(extractValues(`set qty to 3 and name 'Al'`).map((v) => v.text)).toEqual(["3", "Al"]);
  });
  it("fails (stops) when names do not overlap", async () => {
    const s = new MockSession([node("e1", "button", "Gizmo")]);
    const r = await drive(new HeuristicAgent(), s, task({ instruction: "Buy the widget" }));
    expect(r.history.length).toBe(0);
  });
});

describe("llm (mock server only)", () => {
  async function server(replies: string[]) {
    let n = 0; const bodies: any[] = [];
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", (c) => (b += c));
      req.on("end", () => {
        bodies.push({ auth: req.headers.authorization, body: JSON.parse(b), url: req.url });
        const content = replies[Math.min(n++, replies.length - 1)];
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, r));
    return { url: `http://127.0.0.1:${(srv.address() as any).port}/v1`, bodies, close: () => srv.close() };
  }
  it("parses actions, reports tokens, caches identical requests", async () => {
    const m = await server(['Sure: {"type":"click","ref":"e1"}']);
    const a = new LlmAgent({ baseUrl: m.url, model: "m", apiKey: "k" });
    const s = new MockSession([node("e1", "button", "Go")]);
    const ctx = { task: task(), session: s, step: 0, history: [] };
    const r1 = await a.next(ctx);
    const r2 = await a.next(ctx);
    expect(r1.action).toEqual({ type: "click", ref: "e1" });
    expect(r1.tokens).toEqual({ in: 100, out: 10 });
    expect(r2.tokens).toEqual({ in: 0, out: 0 });
    expect(m.bodies.length).toBe(1);
    expect(m.bodies[0].auth).toBe("Bearer k");
    expect(m.bodies[0].url).toBe("/v1/chat/completions");
    m.close();
  });
  it("stops with done once token budget is spent", async () => {
    const m = await server(['{"type":"wait","ms":10}']);
    const a = new LlmAgent({ baseUrl: m.url, model: "m", tokenBudget: 150 });
    const s = new MockSession([node("e1", "button", "Go")]);
    const r = await drive(a, s, task(), 10);
    expect(r.done?.type).toBe("done");
    expect(a.spent.in + a.spent.out).toBeLessThanOrEqual(220);
    m.close();
  });
  it("falls back to wait on unparseable output", async () => {
    const m = await server(["I think you should click things"]);
    const a = new LlmAgent({ baseUrl: m.url, model: "m" });
    const r = await a.next({ task: task(), session: new MockSession([]), step: 0, history: [] });
    expect(r.action.type).toBe("wait");
    m.close();
  });
});

describe("ax matcher: reworded labels", () => {
  const n = (ref: string, role: string, name: string) => ({ ref, role, name, state: {} }) as any;
  it("phrase thesaurus maps common UI rewordings", () => {
    expect(nameScore("Sign in", "Log in")).toBeGreaterThanOrEqual(0.9);
    expect(nameScore("Sign out", "Leave")).toBeGreaterThanOrEqual(0.9);
    expect(nameScore("Place order", "Complete purchase")).toBeGreaterThanOrEqual(0.9);
    expect(nameScore("Sign in", "Sign out")).toBeLessThan(0.45);
  });
  it("falls back to recorded context when the label is unrecognisable", () => {
    const nodes = [n("a", "textbox", "Username"), n("b", "textbox", "Password"), n("c", "button", "Zork"), n("d", "button", "Cancel Plan")];
    const step = { op: "click", role: "button", name: "Sign in", ctx: ["Username", "Password"], ordinal: 0 } as any;
    expect(matchNode(nodes, step)?.ref).toBe("c");
  });
  it("does not guess without context", () => {
    expect(matchNode([n("c", "button", "Zork")], { op: "click", role: "button", name: "Sign in" } as any)).toBeNull();
  });
});
