export interface KeyDef { key: string; code: string; keyCode: number; text?: string }

const NAMED: Record<string, KeyDef> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
};
const ALIASES: Record<string, string> = {
  return: "Enter", esc: "Escape", del: "Delete", space: " ", up: "ArrowUp", down: "ArrowDown",
  left: "ArrowLeft", right: "ArrowRight", pageup: "PageUp", pagedown: "PageDown",
};
const MODS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };

export interface ParsedKey { def: KeyDef; modifiers: number }

export function keyDef(token: string, shift = false): KeyDef | undefined {
  const alias = ALIASES[token.toLowerCase()];
  const t = alias ?? token;
  if (NAMED[t]) return NAMED[t];
  const lower = Object.keys(NAMED).find((k) => k.toLowerCase() === t.toLowerCase());
  if (lower) return NAMED[lower];
  if (t.length === 1) {
    const ch = shift ? t.toUpperCase() : t;
    if (/[a-z]/i.test(t)) return { key: ch, code: `Key${t.toUpperCase()}`, keyCode: t.toUpperCase().charCodeAt(0), text: ch };
    if (/[0-9]/.test(t)) return { key: t, code: `Digit${t}`, keyCode: 48 + Number(t), text: t };
    return { key: t, code: "", keyCode: t.charCodeAt(0), text: t };
  }
  return undefined;
}

/** Parse "Enter", "Control+A", "Shift+Tab", "a". Returns undefined for unknown keys. */
export function parseKey(spec: string): ParsedKey | undefined {
  let rest = spec;
  let modifiers = 0;
  for (;;) {
    const i = rest.indexOf("+");
    if (i <= 0) break;
    const m = MODS[rest.slice(0, i).toLowerCase()];
    if (m === undefined) break;
    modifiers |= m;
    rest = rest.slice(i + 1);
  }
  const def = keyDef(rest, (modifiers & 8) !== 0);
  return def ? { def, modifiers } : undefined;
}
