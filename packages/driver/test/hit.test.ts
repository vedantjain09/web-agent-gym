import { describe, expect, it } from "vitest";
import { Session } from "../src/index.js";

/** Scripted fake of the Playwright Browser/CDPSession surface: lets us exercise Session.act without Chromium. */
function fake(script: (m: string, p: any) => any) {
  const sent: { m: string; p: any }[] = [];
  const client = {
    on() {},
    async send(m: string, p: any) {
      sent.push({ m, p });
      if (m === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
      return script(m, p) ?? {};
    },
  };
  const page = {};
  const context = { newPage: async () => page, newCDPSession: async () => client, close: async () => {} };
  const browser = { newContext: async () => context, close: async () => {} } as any;
  return { browser, sent };
}

const baseScript = (hitBackend: number, hitOkThrows: boolean) => (m: string, p: any) => {
  switch (m) {
    case "DOM.resolveNode": return { object: { objectId: `o${p.backendNodeId}` } };
    case "Runtime.evaluate": return { result: { value: JSON.stringify(["http://x/", "t"]) } };
    case "Accessibility.getFullAXTree": return { nodes: [] };
    case "DOM.getNodeForLocation": return { backendNodeId: hitBackend, frameId: "f" };
    case "Accessibility.getPartialAXTree":
      return { nodes: [{ nodeId: "1", role: { type: "role", value: "dialog" }, name: { type: "string", value: "Cookie consent" }, backendDOMNodeId: hitBackend }] };
    case "Runtime.callFunctionOn": {
      const fn: string = p.functionDeclaration;
      if (fn.includes("isConnected")) return { result: { value: true } };
      if (fn.includes(":disabled")) return { result: { value: false } };
      if (fn.includes("getClientRects")) return { result: { value: { x: 100, y: 200, w: 40, h: 20, vw: 1280, vh: 800 } } };
      if (fn.includes("function(hit)")) {
        if (hitOkThrows) return { exceptionDetails: { text: "Argument should belong to the same JavaScript world as target object" } };
        return { result: { value: false } };
      }
    }
  }
};

describe("Session.act click hit-testing (fake CDP)", () => {
  it("clicks the center of the rect in root-viewport coordinates when the hit node is the target", async () => {
    const { browser, sent } = fake(baseScript(7, false));
    const s = await Session.create(browser);
    const r = await s.act({ type: "click", ref: "e7" });
    expect(r.ok).toBe(true);
    const pressed = sent.find((x) => x.m === "Input.dispatchMouseEvent" && x.p.type === "mousePressed")!;
    expect([pressed.p.x, pressed.p.y]).toEqual([120, 210]);
  });
  it("reports occluded (not unknown) when the occluder lives in another JS world, and does not click", async () => {
    const { browser, sent } = fake(baseScript(99, true));
    const s = await Session.create(browser);
    const r = await s.act({ type: "click", ref: "e7" });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("occluded");
    expect(r.error?.occluder).toEqual({ role: "dialog", name: "Cookie consent" });
    expect(sent.some((x) => x.m === "Input.dispatchMouseEvent")).toBe(false);
  });
  it("rejects malformed refs as stale_ref", async () => {
    const { browser } = fake(baseScript(7, false));
    const s = await Session.create(browser);
    expect((await s.act({ type: "click", ref: "bogus" })).error?.code).toBe("stale_ref");
  });
});
