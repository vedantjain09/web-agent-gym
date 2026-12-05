import { esc } from "../util.js";
import { layout, redirect, safeBack, type Handler, type Req, type Res } from "../http.js";
import { INVOICES, type Invoice } from "../state.js";
import type { TaskDef } from "./types.js";

const PAGE = 6;
const COLS: [keyof Invoice, string][] = [["id", "Invoice"], ["customer", "Customer"], ["amount", "Amount"], ["status", "Status"], ["due", "Due date"]];

interface View { status: string; q: string; sort: string; dir: string; page: number }
function view(q: URLSearchParams | Pick<URLSearchParams, "get">): View {
  const status = ["paid", "pending", "overdue"].includes(q.get("status") ?? "") ? q.get("status")! : "all";
  const sort = COLS.some(([k]) => k === q.get("sort")) ? q.get("sort")! : "id";
  return { status, q: (q.get("q") ?? "").trim(), sort, dir: q.get("dir") === "desc" ? "desc" : "asc", page: Math.max(1, parseInt(q.get("page") ?? "1", 10) || 1) };
}
function rows(v: View): Invoice[] {
  let l = INVOICES.filter((i) => (v.status === "all" || i.status === v.status) && (!v.q || i.customer.toLowerCase().includes(v.q.toLowerCase())));
  const k = v.sort as keyof Invoice;
  l = [...l].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (v.dir === "desc" ? -1 : 1));
  return l;
}
const qs = (v: Partial<View>) => {
  const p = new URLSearchParams();
  if (v.status && v.status !== "all") p.set("status", v.status);
  if (v.q) p.set("q", v.q);
  if (v.sort && v.sort !== "id") p.set("sort", v.sort);
  if (v.dir && v.dir !== "asc") p.set("dir", v.dir);
  if (v.page && v.page > 1) p.set("page", String(v.page));
  const s = p.toString();
  return "/dashboard/" + (s ? "?" + s : "");
};

function main(r: Req): Res {
  const v = view(r.q);
  const all = rows(v);
  const pages = Math.max(1, Math.ceil(all.length / PAGE));
  const cur = Math.min(v.page, pages);
  const slice = all.slice((cur - 1) * PAGE, cur * PAGE);
  const flagged = new Set(r.st.dashboard.flagged);
  const here = qs({ ...v, page: cur });
  const head = COLS.map(([k, label]) => {
    const nextDir = v.sort === k && v.dir === "asc" ? "desc" : "asc";
    const aria = v.sort === k ? ` aria-sort="${v.dir === "asc" ? "ascending" : "descending"}"` : "";
    return `<th${aria}><a class="sort-link" id="sort-${k}" href="${qs({ ...v, sort: k, dir: nextDir, page: 1 })}">${esc(r.ctx.t(label))}</a></th>`;
  }).join("");
  const body = slice.map((i) => `<tr class="inv-row" id="row-${i.id}" data-id="${i.id}"><td class="c-id">${i.id}</td><td class="c-customer">${esc(i.customer)}</td><td class="c-amount">$${i.amount}</td><td class="c-status"><span class="badge badge-${i.status}">${i.status}</span></td><td class="c-due">${i.due}</td><td>${flagged.has(i.id) ? `<span class="flagged" data-k="flagged">Flagged</span>` : `<form method="post" action="/dashboard/flag"><input type="hidden" name="id" value="${i.id}"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-flag" id="flag-${i.id}" type="submit" aria-label="${esc(r.ctx.t("Flag"))} ${i.id}">${esc(r.ctx.t("Flag"))}</button></form>`}</td></tr>`).join("");
  const filter = `<section class="filter-section" aria-label="Filters"><form method="get" action="/dashboard/" id="filter-form"><div class="field"><label for="status">Status</label><select id="status" name="status">${["all", "paid", "pending", "overdue"].map((s) => `<option value="${s}"${v.status === s ? " selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("")}</select></div><div class="field"><label for="cust-q">Search customer</label><input id="cust-q" name="q" type="search" value="${esc(v.q)}"></div><input type="hidden" name="sort" value="${v.sort}"><input type="hidden" name="dir" value="${v.dir}"><button class="btn btn-filter" id="apply-filters" type="submit">${esc(r.ctx.t("Apply filters"))}</button></form></section>`;
  const exp = `<section class="export-section"><form method="post" action="/dashboard/export" id="export-form"><input type="hidden" name="status" value="${v.status}"><input type="hidden" name="q" value="${esc(v.q)}"><input type="hidden" name="sort" value="${v.sort}"><input type="hidden" name="dir" value="${v.dir}"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-export" id="export-btn" type="submit">${esc(r.ctx.t("Export CSV"))}</button></form></section>`;
  const banner = r.q.get("exported") ? `<p role="status" class="notice" id="export-notice">Export ready: ${r.q.get("exported")} rows</p>` : "";
  const pager = `<nav aria-label="Pagination" class="pager" id="pager">${cur > 1 ? `<a class="btn pg-prev" id="pg-prev" href="${qs({ ...v, page: cur - 1 })}">${esc(r.ctx.t("Previous"))}</a>` : ""}<span class="pg-info" id="pg-info">Page ${cur} of ${pages}</span>${cur < pages ? `<a class="btn pg-next" id="pg-next" href="${qs({ ...v, page: cur + 1 })}">${esc(r.ctx.t("Next"))}</a>` : ""}</nav>`;
  const table = `<section class="table-section" aria-label="Invoices"><table id="inv-table"><thead><tr>${head}<th>Actions</th></tr></thead><tbody>${body || `<tr><td colspan="6">No invoices.</td></tr>`}</tbody></table>${pager}</section>`;
  return { html: layout(r, "Invoices", [["Invoices", "/dashboard/"]], `<h1>Invoices</h1>${banner}${r.ctx.order("dash", [filter, exp, table]).join("")}`) };
}

export const dashboard: Handler = (r) => {
  if (r.method === "GET" && (r.path === "/dashboard/" || r.path === "/dashboard")) {
    return main(r);
  }
  if (r.method === "POST" && r.path === "/dashboard/flag") {
    const id = r.body.get("id") ?? "";
    if (INVOICES.some((i) => i.id === id) && !r.st.dashboard.flagged.includes(id)) r.st.dashboard.flagged.push(id);
    return redirect(safeBack(r.body.get("back"), "/dashboard/"));
  }
  if (r.method === "POST" && r.path === "/dashboard/export") {
    const v = view(r.body);
    r.st.dashboard.exports.push({ status: v.status, q: v.q, sort: v.sort, dir: v.dir, rows: rows(v).length });
    const back = safeBack(r.body.get("back"), "/dashboard/");
    return redirect(back + (back.includes("?") ? "&" : "?") + "exported=" + rows(v).length);
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const T = (id: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"]): TaskDef =>
  ({ id, site: "dashboard", instruction, difficulty, maxSteps, startPath: "/dashboard/", verify });
const one = (s: Parameters<TaskDef["verify"]>[0]) => (s.dashboard.exports.length === 1 ? s.dashboard.exports[0] : null);
const INITECH = INVOICES.find((i) => i.customer === "Initech" && i.status === "overdue")!.id;
const TOP_PENDING = [...INVOICES].filter((i) => i.status === "pending").sort((a, b) => b.amount - a.amount)[0].id;

export const dashboardTasks: TaskDef[] = [
  T("dash-1", "Export the complete invoice table as CSV without applying any filters or sorting.", "easy", 5, (s) => { const e = one(s); return !!e && e.status === "all" && e.q === "" && e.sort === "id" && e.dir === "asc"; }),
  T("dash-2", "Show only overdue invoices and export them as CSV.", "easy", 8, (s) => { const e = one(s); return !!e && e.status === "overdue" && e.q === ""; }),
  T("dash-3", "Sort the invoices by amount from highest to lowest (descending) and export the table as CSV.", "medium", 10, (s) => { const e = one(s); return !!e && e.sort === "amount" && e.dir === "desc" && e.status === "all"; }),
  T("dash-4", "Flag the pending invoice with the highest amount.", "medium", 12, (s) => s.dashboard.flagged.length === 1 && s.dashboard.flagged[0] === TOP_PENDING),
  T("dash-5", "Show only pending invoices, sort them by due date ascending (earliest first), and export as CSV.", "hard", 12, (s) => { const e = one(s); return !!e && e.status === "pending" && e.sort === "due" && e.dir === "asc" && e.q === ""; }),
  T("dash-6", "Find the overdue invoice belonging to the customer Initech and flag it.", "hard", 14, (s) => s.dashboard.flagged.length === 1 && s.dashboard.flagged[0] === INITECH),
];
