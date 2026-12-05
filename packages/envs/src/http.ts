import type { Ctx } from "./perturb.js";
import type { State } from "./state.js";
import { esc } from "./util.js";

export interface Req {
  method: string;
  path: string;
  q: URLSearchParams;
  body: URLSearchParams;
  cookies: Record<string, string>;
  ctx: Ctx;
  st: State;
}
export interface Res {
  status?: number;
  html?: string;
  json?: unknown;
  redirect?: string;
  setCookie?: string[];
  noOverlay?: boolean;
}
export type Handler = (r: Req) => Res | Promise<Res>;

export const redirect = (to: string, setCookie?: string[]): Res => ({ status: 303, redirect: to, setCookie });
/** Only allow same-site relative redirects. */
export const safeBack = (v: string | null, fallback: string): string => (v && /^\/[a-z]/.test(v) && !v.startsWith("//") ? v : fallback);

const CSS = `body{font:15px system-ui,sans-serif;margin:0;color:#222}header{background:#234;padding:10px 16px}header a{color:#fff;margin-right:14px}
main{padding:16px 24px;max-width:960px;margin:0 auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left}
.btn{padding:6px 12px;border:1px solid #234;background:#eef;cursor:pointer;border-radius:4px;color:#123;text-decoration:none;display:inline-block}
.field{margin:10px 0}.field label{display:block;font-weight:600;margin-bottom:3px}.error{color:#b00020}.card{border:1px solid #ccc;padding:10px;border-radius:6px}
ul.plain{list-style:none;padding:0}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}`;

export function layout(r: Req, title: string, nav: [string, string][], body: string, script = ""): string {
  const links = r.ctx.order("nav:" + title.split(" ")[0], nav).map(([label, href]) => `<a class="nav-link" id="nav-${label.toLowerCase().replace(/\W+/g, "-")}" href="${href}">${esc(r.ctx.t(label))}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body><header><nav aria-label="Main" class="topnav">${links}</nav></header><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
}

export const POST_JS = `function wagPost(u,d,cb){var x=new XMLHttpRequest();x.open('POST',u);x.setRequestHeader('Content-Type','application/x-www-form-urlencoded');x.onload=function(){cb&&cb(x.responseText)};x.send(new URLSearchParams(d).toString());}`;
