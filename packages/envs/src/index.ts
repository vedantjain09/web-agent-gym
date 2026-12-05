import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Env, PerturbationConfig, TaskSpec } from "@wag/shared";
import { finalize, makeCtx } from "./perturb.js";
import { freshState, type State } from "./state.js";
import { latencyFor, sleep } from "./util.js";
import type { Handler, Res } from "./http.js";
import type { TaskDef } from "./sites/types.js";
import { shop, shopTasks } from "./sites/shop.js";
import { forms, formsTasks } from "./sites/forms.js";
import { dashboard, dashboardTasks } from "./sites/dashboard.js";
import { portal, portalTasks } from "./sites/portal.js";
import { flaky, flakyTasks } from "./sites/flaky.js";
import { support, supportTasks } from "./sites/support.js";

export { PARAPHRASES } from "./perturb.js";
export { latencyFor } from "./util.js";

const SITES: Record<string, Handler> = { shop, forms, dashboard, portal, flaky, support };
export const TASK_DEFS: TaskDef[] = [...shopTasks, ...formsTasks, ...dashboardTasks, ...portalTasks, ...flakyTasks, ...supportTasks];

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * One Env = one HTTP server on an ephemeral port serving all six sites under path prefixes
 * (/shop, /forms, /dashboard, /portal, /flaky, /support). State is global to the Env, so run one
 * Env per concurrent trial.
 */
export async function createEnv(): Promise<Env> {
  let st: State = freshState({ seed: 0 });
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const n = st.reqCount++;
      const delay = latencyFor(st.cfg.seed, n, st.cfg.latencyMs ?? 0);
      if (delay) await sleep(delay);
      const raw = req.method === "POST" ? await readBody(req) : "";
      const site = url.pathname.split("/")[1];
      const cookies = parseCookies(req.headers.cookie);
      let out: Res;
      if (url.pathname === "/") out = { status: 302, redirect: "/shop/" };
      else if (SITES[site]) {
        out = await SITES[site]({ method: req.method ?? "GET", path: url.pathname, q: url.searchParams, body: new URLSearchParams(raw), cookies, ctx: makeCtx(st.cfg), st });
      } else out = { status: 404, html: "<h1>Not found</h1>" };
      const headers: Record<string, string | string[]> = { "cache-control": "no-store" };
      if (out.setCookie) headers["set-cookie"] = out.setCookie;
      if (out.redirect) {
        headers.location = out.redirect;
        res.writeHead(out.status ?? 303, headers).end();
        return;
      }
      if (out.json !== undefined) {
        headers["content-type"] = "application/json";
        res.writeHead(out.status ?? 200, headers).end(JSON.stringify(out.json));
        return;
      }
      const html = finalize(out.html ?? "", st.cfg, { overlayDismissed: cookies.ovl_dismissed === "1", allowOverlay: !out.noOverlay && out.status !== 404 });
      headers["content-type"] = "text/html; charset=utf-8";
      res.writeHead(out.status ?? 200, headers).end(html);
    } catch (e) {
      res.writeHead(500, { "content-type": "text/plain" }).end(String((e as Error)?.stack ?? e));
    }
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tasks: TaskSpec[] = TASK_DEFS.map(({ verify: _v, ...spec }) => spec);
  return {
    baseUrl,
    tasks,
    async reset(seed: number, perturbation?: PerturbationConfig) {
      st = freshState({ ...(perturbation ?? {}), seed: perturbation?.seed ?? seed });
    },
    async verify(taskId: string) {
      const t = TASK_DEFS.find((x) => x.id === taskId);
      if (!t) throw new Error(`unknown task ${taskId}`);
      return t.verify(st);
    },
    close: () => new Promise<void>((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }),
  };
}
export { solutions, cssSelectors, runCssSteps } from "./solutions.js";
export type { CssStep, CssSelectorEntry } from "./solutions.js";
