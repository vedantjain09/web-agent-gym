import type { AxNode } from "@wag/shared";

export interface RawAxValue { type: string; value?: unknown }
export interface RawAxProp { name: string; value: RawAxValue }
export interface RawAxNode {
  nodeId: string;
  ignored?: boolean;
  role?: RawAxValue;
  name?: RawAxValue;
  value?: RawAxValue;
  properties?: RawAxProp[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
  frameId?: string;
}

export type FlatNode = AxNode & { backendId: number };

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider",
  "spinbutton", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "listbox",
  "menu", "menubar", "tablist", "treeitem", "PdfActionableHighlight", "DisclosureTriangle",
  "ComboBoxMenuButton", "TextField", "TextFieldWithComboBox", "tree", "radiogroup", "scrollbar",
]);
const STRUCTURAL = new Set([
  "table", "grid", "list", "row", "form", "dialog", "alertdialog", "main", "navigation", "alert",
  "status", "listitem", "treegrid", "toolbar",
]);
const NAMED = new Set([
  "heading", "img", "image", "region", "cell", "gridcell", "columnheader", "rowheader", "article",
  "banner", "complementary", "contentinfo", "search", "group", "figure", "term", "definition",
  "tooltip", "log", "marquee", "timer",
]);
const SKIP = new Set([
  "RootWebArea", "WebArea", "InlineTextBox", "LineBreak", "generic", "none", "presentation",
  "LabelText", "MenuListPopup", "Iframe", "IframePresentational", "ListMarker", "Section",
]);
/** Parents whose accessible name is computed from their text content: child StaticText would duplicate it. */
const NAME_FROM_CONTENT = new Set([
  "button", "link", "heading", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option",
  "cell", "gridcell", "columnheader", "rowheader", "treeitem", "tooltip",
]);
const TRANSPARENT = new Set(["generic", "none", "presentation", "LabelText", "Iframe", "IframePresentational", "Section"]);

const str = (v?: RawAxValue): string => {
  if (!v || v.value === undefined || v.value === null) return "";
  return typeof v.value === "string" ? v.value : String(v.value);
};

export function roleOf(n: RawAxNode): string { return str(n.role); }

function stateOf(n: RawAxNode): AxNode["state"] {
  const st: AxNode["state"] = {};
  for (const p of n.properties ?? []) {
    const v = p.value?.value;
    switch (p.name) {
      case "disabled": if (v === true) st.disabled = true; break;
      case "checked":
        if (v === "true" || v === true) st.checked = true;
        else if (v === "false" || v === false) st.checked = false;
        else if (v === "mixed") st.checked = "mixed";
        break;
      case "expanded": if (typeof v === "boolean") st.expanded = v; break;
      case "focused": if (v === true) st.focused = true; break;
    }
  }
  return st;
}

function shouldInclude(n: RawAxNode, role: string, name: string, effectiveParentRole: string): boolean {
  if (n.ignored || !role || SKIP.has(role)) return false;
  if (role === "StaticText") return name.trim().length > 0 && !NAME_FROM_CONTENT.has(effectiveParentRole);
  if (INTERACTIVE.has(role) || STRUCTURAL.has(role)) return true;
  if (NAMED.has(role)) return name.trim().length > 0;
  return false;
}

/**
 * Flatten per-frame raw AX trees into one document-ordered node list.
 * `owners` maps the backendNodeId of an <iframe> element to the frameId it hosts, so child frame
 * content is spliced in right after its owner. Unvisited frames are appended at the end.
 */
export function flattenFrames(
  frames: Map<string, RawAxNode[]>,
  mainFrameId: string,
  owners: Map<number, string>,
): FlatNode[] {
  const out: FlatNode[] = [];
  const seen = new Set<number>(); // backend ids visited
  const doneFrames = new Set<string>();

  const walkFrame = (frameId: string, includedParent: FlatNode | undefined): void => {
    if (doneFrames.has(frameId)) return;
    doneFrames.add(frameId);
    const raw = frames.get(frameId);
    if (!raw || raw.length === 0) return;
    const byId = new Map(raw.map((n) => [n.nodeId, n]));
    const roots = raw.filter((n) => !n.parentId || !byId.has(n.parentId));

    const effParentRole = (n: RawAxNode): string => {
      let p = n.parentId ? byId.get(n.parentId) : undefined;
      while (p && (p.ignored || TRANSPARENT.has(roleOf(p)))) p = p.parentId ? byId.get(p.parentId) : undefined;
      return p ? roleOf(p) : "";
    };

    const visit = (n: RawAxNode, parent: FlatNode | undefined): void => {
      const bid = n.backendDOMNodeId;
      if (bid !== undefined && seen.has(bid)) return;
      if (bid !== undefined) seen.add(bid);
      const role = roleOf(n);
      const name = str(n.name);
      let me = parent;
      if (bid !== undefined && shouldInclude(n, role, name, effParentRole(n))) {
        const value = str(n.value);
        const node: FlatNode = {
          ref: `e${bid}`, backendId: bid, role,
          name: name.replace(/\s+/g, " ").trim(),
          state: stateOf(n),
        };
        if (value !== "") node.value = value;
        if (n.frameId && n.frameId !== mainFrameId) node.frameId = n.frameId;
        else if (frameId !== mainFrameId) node.frameId = frameId;
        out.push(node);
        if (parent) (parent.children ??= []).push(node.ref);
        me = node;
      }
      for (const cid of n.childIds ?? []) {
        const c = byId.get(cid);
        if (c) visit(c, me);
      }
      const owned = bid !== undefined ? owners.get(bid) : undefined;
      if (owned) walkFrame(owned, me);
    };
    for (const r of roots) visit(r, includedParent);
  };

  walkFrame(mainFrameId, undefined);
  for (const fid of frames.keys()) walkFrame(fid, undefined);
  return out;
}
