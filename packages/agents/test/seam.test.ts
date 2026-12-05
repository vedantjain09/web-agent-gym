import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import { FIND_FN, ancestorRefs, resolveSelector } from "../src/index.js";
import { MockSession } from "./mock.js";

/** Run the in-page selector resolver inside jsdom (getClientRects stubbed: rendered unless [hidden] / display:none). */
function find(html: string, sel: string): Element | null {
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const stub = function (this: Element) {
    for (let e: Element | null = this; e; e = e.parentElement) if (e.hasAttribute("hidden")) return [];
    return [{}];
  };
  const patch = (w: any) => { w.Element.prototype.getClientRects = stub; };
  patch(dom.window);
  for (const f of Array.from(dom.window.document.querySelectorAll("iframe"))) patch((f as HTMLIFrameElement).contentWindow);
  return new Function("document", `return (${FIND_FN})(${JSON.stringify(sel)})`)(dom.window.document);
}

describe("css-oracle selector resolver (FIND_FN)", () => {
  it("returns the first RENDERED match, not the first match", () => {
    const e = find(`<button class="b" hidden id="a">x</button><button class="b" id="b">y</button>`, ".b");
    expect(e?.id).toBe("b");
  });
  it("returns null when everything matching is hidden", () => {
    expect(find(`<button class="b" hidden>x</button>`, ".b")).toBeNull();
  });
  it("pierces open shadow roots", () => {
    const dom = new JSDOM(`<div id="host"></div>`);
    dom.window.document.getElementById("host")!.attachShadow({ mode: "open" }).innerHTML = `<input id="coupon">`;
    (dom.window as any).Element.prototype.getClientRects = () => [{}];
    const e = new Function("document", `return (${FIND_FN})("#coupon")`)(dom.window.document);
    expect(e?.id).toBe("coupon");
  });
  it("A >>> B resolves inside a same-origin iframe, and is null while the frame is empty", () => {
    const dom = new JSDOM(`<iframe id="sub-frame"></iframe>`);
    (dom.window as any).Element.prototype.getClientRects = () => [{}];
    const fr = dom.window.document.getElementById("sub-frame") as HTMLIFrameElement;
    const run = () => new Function("document", `return (${FIND_FN})("#sub-frame >>> #sub-email")`)(dom.window.document);
    expect(run()).toBeNull();
    fr.contentDocument!.body.innerHTML = `<input id="sub-email">`;
    (fr.contentWindow as any).Element.prototype.getClientRects = () => [{}];
    expect(run()?.id).toBe("sub-email");
  });
});

describe("ref format contract with the driver", () => {
  it("resolveSelector returns e<backendNodeId> and releases the remote object", async () => {
    const s = new MockSession([]);
    s.selectors = { "#x": "e42" };
    const calls: string[] = [];
    const orig = s.cdp.bind(s);
    s.cdp = async (m: string, p?: object) => { calls.push(m); return orig(m, p); };
    expect(await resolveSelector(s, "#x")).toBe("e42");
    expect(calls).toContain("Runtime.releaseObject");
    expect(await resolveSelector(s, "#nope")).toBeNull();
  });
  it("ancestorRefs walks parentElement via CDP and stops at null", async () => {
    const chain: Record<string, string | null> = { o10: "o11", o11: "o12", o12: null };
    const s = new MockSession([]);
    s.cdp = async (m: string, p: any = {}) => {
      if (m === "DOM.resolveNode") return { object: { objectId: "o" + p.backendNodeId } };
      if (m === "Runtime.callFunctionOn") { const n = chain[p.objectId]; return n ? { result: { objectId: n } } : { result: { subtype: "null" } }; }
      if (m === "DOM.describeNode") return { node: { backendNodeId: Number(p.objectId.slice(1)) } };
      return {};
    };
    expect(await ancestorRefs(s, "e10")).toEqual(["e11", "e12"]);
  });
});
