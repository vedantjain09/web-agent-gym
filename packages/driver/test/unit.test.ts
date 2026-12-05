import { describe, expect, it } from "vitest";
import { flattenFrames, parseKey, coerce, hashNodes, type RawAxNode } from "../src/index.js";

const v = (value: unknown) => ({ type: "string", value });
const raw = (id: string, role: string, name: string, extra: Partial<RawAxNode> = {}): RawAxNode =>
  ({ nodeId: id, role: v(role), name: v(name), backendDOMNodeId: Number(id.replace(/\D/g, "")) || undefined, ...extra });

describe("flattenFrames (pure)", () => {
  it("includes interactive nodes, drops generic wrappers and duplicate button text", () => {
    const nodes: RawAxNode[] = [
      raw("1", "RootWebArea", "t", { childIds: ["2", "5"] }),
      raw("2", "generic", "", { ignored: true, parentId: "1", childIds: ["3"] }),
      raw("3", "button", "Buy", { parentId: "2", childIds: ["4"] }),
      raw("4", "StaticText", "Buy", { parentId: "3" }),
      raw("5", "StaticText", "Total $5", { parentId: "1" }),
    ];
    const out = flattenFrames(new Map([["main", nodes]]), "main", new Map());
    expect(out.map((n) => [n.ref, n.role, n.name])).toEqual([["e3", "button", "Buy"], ["e5", "StaticText", "Total $5"]]);
  });

  it("splices child frame nodes after the iframe owner and tags frameId", () => {
    const main: RawAxNode[] = [
      raw("1", "RootWebArea", "", { childIds: ["2", "3"] }),
      raw("2", "Iframe", "", { parentId: "1" }),
      raw("3", "button", "After", { parentId: "1" }),
    ];
    const child: RawAxNode[] = [raw("10", "RootWebArea", "", { childIds: ["11"] }), raw("11", "button", "Inner", { parentId: "10" })];
    const out = flattenFrames(new Map([["main", main], ["kid", child]]), "main", new Map([[2, "kid"]]));
    expect(out.map((n) => n.name)).toEqual(["Inner", "After"]);
    expect(out[0]!.frameId).toBe("kid");
    expect(out[1]!.frameId).toBeUndefined();
  });

  it("maps checked/disabled state and refs derive from backend ids", () => {
    const n = raw("7", "checkbox", "Agree", { properties: [{ name: "checked", value: v("true") }, { name: "disabled", value: { type: "boolean", value: true } }] });
    const out = flattenFrames(new Map([["m", [raw("1", "RootWebArea", "", { childIds: ["7"] }), { ...n, parentId: "1" }]]]), "m", new Map());
    expect(out[0]).toMatchObject({ ref: "e7", state: { checked: true, disabled: true } });
  });

  it("hash ignores boxes but reflects names", () => {
    const a = flattenFrames(new Map([["m", [raw("1", "button", "A")]]]), "m", new Map());
    const b = flattenFrames(new Map([["m", [raw("1", "button", "B")]]]), "m", new Map());
    expect(hashNodes(a)).toBe(hashNodes(a.map((x) => ({ ...x, box: { x: 1, y: 2, w: 3, h: 4 } }))));
    expect(hashNodes(a)).not.toBe(hashNodes(b));
  });
});

describe("keys and coercion", () => {
  it("parses named keys and modifiers", () => {
    expect(parseKey("Enter")!.def.keyCode).toBe(13);
    expect(parseKey("Control+A")).toMatchObject({ modifiers: 2, def: { code: "KeyA" } });
    expect(parseKey("Shift+Tab")!.modifiers).toBe(8);
    expect(parseKey("nonsense")).toBeUndefined();
  });
  it("coerces numbers and booleans", () => {
    const n = { ref: "e1", role: "StaticText", name: "Total: $1,234.50", state: {} };
    expect(coerce(n, "number")).toBe(1234.5);
    expect(coerce({ ...n, role: "checkbox", state: { checked: true } }, "boolean")).toBe(true);
    expect(coerce(undefined)).toBeNull();
  });
});
