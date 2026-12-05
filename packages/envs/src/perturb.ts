import type { PerturbationConfig } from "@wag/shared";
import { esc, hash32, mulberry32, shuffled } from "./util.js";

/** Synonym table for labelParaphrase. First entry is the original label. */
export const PARAPHRASES: Record<string, string[]> = {
  "Add to cart": ["Add to bag", "Put in basket"],
  Search: ["Find", "Look up"],
  Cart: ["Bag", "Basket"],
  Checkout: ["Proceed to payment", "Pay now"],
  "Place order": ["Complete purchase", "Confirm order"],
  Update: ["Apply quantity", "Change"],
  Remove: ["Delete item", "Take out"],
  Continue: ["Next", "Proceed"],
  "Submit registration": ["Finish sign-up", "Send registration"],
  "Send feedback": ["Submit comments", "Share feedback"],
  "Sign in": ["Log in", "Enter"],
  "Sign out": ["Log out", "Leave"],
  "Save profile": ["Update profile", "Store profile"],
  "Save settings": ["Update preferences", "Store settings"],
  Deactivate: ["Disable", "Suspend"],
  "Send invite": ["Invite user", "Dispatch invitation"],
  "Request access": ["Ask for access", "Apply for access"],
  "Apply filters": ["Filter results", "Refine"],
  "Export CSV": ["Download CSV", "Export spreadsheet"],
  Flag: ["Mark", "Highlight"],
  Next: ["Forward", "Later page"],
  Previous: ["Back", "Earlier page"],
  "Submit ticket": ["Create ticket", "Open request"],
  "Send reply": ["Post reply", "Respond"],
  "Update priority": ["Change priority", "Set priority"],
  "Close ticket": ["Resolve ticket", "Mark closed"],
  "Reopen ticket": ["Reactivate ticket", "Open again"],
  "New ticket": ["Create request", "Raise ticket"],
  Confirm: ["Proceed now", "Approve"],
  "Delete account": ["Remove account", "Close account"],
  "Confirm delete": ["Yes, delete", "Approve deletion"],
  Cancel: ["Never mind", "Abort"],
  Archive: ["File away", "Stash"],
  Undo: ["Revert", "Take back"],
  Select: ["Choose", "Pick"],
  Subscribe: ["Join list", "Sign me up"],
  "Apply coupon": ["Redeem code", "Use code"],
  Amount: ["Total", "Value"],
  "Due date": ["Deadline", "Payment due"],
  Customer: ["Client", "Account"],
  Status: ["State", "Stage"],
};

export interface Ctx {
  cfg: PerturbationConfig;
  /** Label lookup honoring labelParaphrase. */
  t(label: string): string;
  /** Order sibling sections honoring layoutShuffle. */
  order<T>(key: string, items: T[]): T[];
}

export function makeCtx(cfg: PerturbationConfig): Ctx {
  return {
    cfg,
    t(label) {
      if (!cfg.labelParaphrase) return label;
      const alts = PARAPHRASES[label];
      if (!alts) return label;
      return alts[hash32(`${cfg.seed}:lab:${label}`) % alts.length];
    },
    order(key, items) {
      if (!cfg.layoutShuffle || items.length < 2) return items;
      const out = shuffled(items, mulberry32(hash32(`${cfg.seed}:ord:${key}`)));
      if (out.every((x, i) => x === items[i])) out.push(out.shift()!);
      return out;
    },
  };
}

function renameMap(html: string, seed: number): Map<string, string> {
  const names = new Set<string>();
  for (const m of html.matchAll(/\sclass="([^"]*)"/g)) m[1].split(/\s+/).filter(Boolean).forEach((n) => names.add(n));
  for (const m of html.matchAll(/\sid="([^"]*)"/g)) names.add(m[1]);
  const map = new Map<string, string>();
  const used = new Set<string>();
  for (const n of [...names].sort()) {
    let salt = 0;
    let nn: string;
    do {
      nn = "z" + hash32(`${seed}:cls:${n}:${salt++}`).toString(36);
    } while (used.has(nn));
    used.add(nn);
    map.set(n, nn);
  }
  return map;
}

function renameClassesAndIds(html: string, seed: number): string {
  const map = renameMap(html, seed);
  const m1 = (n: string) => map.get(n) ?? n;
  const list = (v: string) => v.split(/\s+/).map((n) => (n ? m1(n) : n)).join(" ");
  let out = html
    .replace(/(\sclass=")([^"]*)"/g, (_, a, v) => `${a}${list(v)}"`)
    .replace(/(\sid=")([^"]*)"/g, (_, a, v) => `${a}${m1(v)}"`)
    .replace(/(\sfor=")([^"]*)"/g, (_, a, v) => `${a}${m1(v)}"`)
    .replace(/(\s(?:aria-labelledby|aria-describedby|aria-controls)=")([^"]*)"/g, (_, a, v) => `${a}${list(v)}"`)
    .replace(/(\shref="#)([^"]*)"/g, (_, a, v) => `${a}${m1(v)}"`);
  out = out.replace(/(<style>)([\s\S]*?)(<\/style>)/g, (_, a, css: string, c) =>
    a + css.replace(/([.#])([A-Za-z_][\w-]*)/g, (s, p, n) => (map.has(n) ? p + map.get(n) : s)) + c);
  return out;
}

function overlayHtml(seed: number): string {
  const kind = hash32(`${seed}:ovl`) % 2 === 0 ? "cookie" : "promo";
  const dismiss = "document.cookie='ovl_dismissed=1; path=/';var o=document.querySelector('[data-ovl]');o&&o.remove();";
  if (kind === "cookie") {
    return `<div data-ovl="cookie" role="dialog" aria-label="Cookie consent" style="position:fixed;left:0;right:0;bottom:0;height:45vh;background:#fff;border-top:3px solid #333;z-index:99999;padding:24px;box-sizing:border-box"><p>We use cookies to improve your experience.</p><button type="button" onclick="${dismiss}">Accept cookies</button></div>`;
  }
  return `<div data-ovl="promo" role="dialog" aria-modal="true" aria-label="Special offer" style="position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center"><div style="background:#fff;padding:32px;border-radius:8px"><h2>Limited offer: 20% off everything</h2><button type="button" onclick="${dismiss}">No thanks</button></div></div>`;
}

export interface FinalizeOpts {
  overlayDismissed: boolean;
  allowOverlay: boolean;
}

/** Post-process rendered HTML according to the class/id and overlay knobs. */
export function finalize(html: string, cfg: PerturbationConfig, o: FinalizeOpts): string {
  let out = html;
  if (cfg.overlay && o.allowOverlay && !o.overlayDismissed) {
    out = out.includes("</body>") ? out.replace("</body>", () => overlayHtml(cfg.seed) + "</body>") : out + overlayHtml(cfg.seed);
  }
  if (cfg.classRename) out = renameClassesAndIds(out, cfg.seed);
  return out;
}
export { esc };
