import { esc } from "../util.js";
import { layout, redirect, type Handler, type Req, type Res } from "../http.js";
import type { Ticket } from "../state.js";
import type { TaskDef } from "./types.js";

const NAV: [string, string][] = [["Tickets", "/support/"], ["New ticket", "/support/new"]];
const page = (r: Req, title: string, body: string, status = 200): Res => ({ status, html: layout(r, title, NAV, body) });
const FILES = ["screenshot.png", "log.txt", "invoice.pdf"];

function list(r: Req): Res {
  const f = r.q.get("status") ?? "all";
  const ts = r.st.support.tickets.filter((t) => f === "all" || t.status === f);
  const tabs = `<nav aria-label="Ticket filter" class="tabs" id="tabs">${["all", "open", "closed"].map((s) => `<a class="tab${f === s ? " active" : ""}" id="tab-${s}" href="/support/${s === "all" ? "" : "?status=" + s}">${s[0].toUpperCase() + s.slice(1)}</a>`).join(" ")}</nav>`;
  const rows = ts.map((t) => `<tr class="ticket-row" id="row-${t.id}" data-ticket="${t.id}"><td>${t.id}</td><td><a class="ticket-link" id="link-${t.id}" href="/support/ticket/${t.id}">${esc(t.subject)}</a></td><td class="t-status">${t.status}</td><td class="t-prio">${t.priority}</td></tr>`).join("");
  return page(r, "Tickets", `<h1>Support tickets</h1>${tabs}<table id="ticket-table"><thead><tr><th>ID</th><th>Subject</th><th>Status</th><th>Priority</th></tr></thead><tbody>${rows}</tbody></table>`);
}

function newForm(r: Req, e: string[] = [], v: Record<string, string> = {}, att: string[] = []): Res {
  const sel = (id: string, label: string, name: string, opts: string[], cur: string) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${name}">${opts.map((o) => `<option value="${o}"${o === cur ? " selected" : ""}>${o[0].toUpperCase() + o.slice(1)}</option>`).join("")}</select></div>`;
  const subject = `<div class="field"><label for="subject">Subject</label><input id="subject" name="subject" type="text" value="${esc(v.subject ?? "")}" autocomplete="off"></div>`;
  const prio = `<fieldset class="prio-set"><legend>Priority</legend>${["low", "normal", "high", "urgent"].map((p) => `<span class="field"><input type="radio" id="prio-${p}" name="priority" value="${p}"${(v.priority ?? "normal") === p ? " checked" : ""}><label for="prio-${p}" style="display:inline">${p[0].toUpperCase() + p.slice(1)}</label></span>`).join(" ")}</fieldset>`;
  const desc = `<div class="field"><label for="description">Description</label><textarea id="description" name="description" rows="4">${esc(v.description ?? "")}</textarea></div>`;
  const attach = `<fieldset class="attach-set"><legend>Attachments (simulated, no real upload)</legend>${FILES.map((f) => `<span class="field"><input type="checkbox" id="att-${f.replace(/\W/g, "-")}" name="attachments" value="${f}"${att.includes(f) ? " checked" : ""}><label for="att-${f.replace(/\W/g, "-")}" style="display:inline">${f}</label></span>`).join(" ")}</fieldset>`;
  const err = e.length ? `<ul class="error" role="alert" id="ticket-errors">${e.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  const fields = r.ctx.order("support-new", [subject, sel("category", "Category", "category", ["software", "hardware", "billing", "feature"], v.category ?? "software"), prio, desc, attach]);
  return page(r, "New ticket", `<h1>New ticket</h1>${err}<form method="post" action="/support/new" id="ticket-form">${fields.join("")}<button class="btn btn-submit" id="submit-ticket" type="submit">${esc(r.ctx.t("Submit ticket"))}</button></form>`);
}

function detail(r: Req, t: Ticket): Res {
  const replies = `<section class="thread-section" aria-label="Conversation"><ul class="plain" id="thread">${t.replies.map((x) => `<li class="reply reply-${x.from}" data-from="${x.from}"><strong>${x.from}:</strong> <span class="reply-text">${esc(x.text)}</span></li>`).join("")}</ul></section>`;
  const reply = `<section class="reply-section" aria-label="Reply"><form method="post" action="/support/ticket/${t.id}/reply" id="reply-form"><div class="field"><label for="reply-text">Reply</label><textarea id="reply-text" name="text" rows="3"></textarea></div><button class="btn btn-reply" id="send-reply" type="submit">${esc(r.ctx.t("Send reply"))}</button></form></section>`;
  const prio = `<section class="prio-section" aria-label="Priority"><form method="post" action="/support/ticket/${t.id}/priority" id="prio-form"><div class="field"><label for="priority">Priority</label><select id="priority" name="priority">${["low", "normal", "high", "urgent"].map((p) => `<option value="${p}"${t.priority === p ? " selected" : ""}>${p[0].toUpperCase() + p.slice(1)}</option>`).join("")}</select></div><button class="btn btn-prio" id="update-prio" type="submit">${esc(r.ctx.t("Update priority"))}</button></form></section>`;
  const status = `<form method="post" action="/support/ticket/${t.id}/status" id="status-form"><input type="hidden" name="to" value="${t.status === "open" ? "closed" : "open"}"><button class="btn btn-status" id="toggle-status" type="submit">${esc(r.ctx.t(t.status === "open" ? "Close ticket" : "Reopen ticket"))}</button></form>`;
  const meta = `<p class="meta" id="meta">Status: <span class="status-val" data-k="status">${t.status}</span> | Priority: <span class="prio-val" data-k="prio">${t.priority}</span> | Category: ${t.category}${t.attachments.length ? ` | Attachments: ${t.attachments.join(", ")}` : ""}</p>`;
  return page(r, t.subject, `<h1>${t.id}: ${esc(t.subject)}</h1>${meta}${r.ctx.order("support-detail", [replies, reply, prio, `<section class="status-section" aria-label="Status">${status}</section>`]).join("")}`);
}

export const support: Handler = (r) => {
  const S = r.st.support;
  const { path, method } = r;
  const g = (k: string) => (r.body.get(k) ?? "").trim();
  let m: RegExpMatchArray | null;
  if (method === "GET") {
    if (path === "/support/" || path === "/support") return list(r);
    if (path === "/support/new") return newForm(r);
    if ((m = path.match(/^\/support\/ticket\/([\w-]+)$/))) {
      const t = S.tickets.find((x) => x.id === m![1]);
      if (t) return detail(r, t);
    }
  } else if (method === "POST") {
    if (path === "/support/new") {
      const v = { subject: g("subject"), category: g("category"), priority: g("priority"), description: g("description") };
      const att = r.body.getAll("attachments").filter((f) => FILES.includes(f));
      const e: string[] = [];
      if (!v.subject) e.push("Subject is required.");
      if (v.description.length < 10) e.push("Description must be at least 10 characters.");
      if (!["software", "hardware", "billing", "feature"].includes(v.category)) e.push("Pick a category.");
      if (!["low", "normal", "high", "urgent"].includes(v.priority)) e.push("Pick a priority.");
      if (e.length) return newForm(r, e, v, att);
      const id = `T-${1001 + S.tickets.length}`;
      S.tickets.push({ id, ...v, attachments: att, status: "open", replies: [{ from: "customer", text: v.description }] });
      return redirect(`/support/ticket/${id}`);
    }
    if ((m = path.match(/^\/support\/ticket\/([\w-]+)\/(reply|priority|status)$/))) {
      const t = S.tickets.find((x) => x.id === m![1]);
      if (t) {
        if (m[2] === "reply" && g("text")) t.replies.push({ from: "agent", text: g("text") });
        if (m[2] === "priority" && ["low", "normal", "high", "urgent"].includes(g("priority"))) t.priority = g("priority");
        if (m[2] === "status" && ["open", "closed"].includes(g("to"))) t.status = g("to") as "open" | "closed";
        return redirect(`/support/ticket/${t.id}`);
      }
    }
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const T = (id: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"], startPath = "/support/"): TaskDef =>
  ({ id, site: "support", instruction, difficulty, maxSteps, startPath, verify });
const agentReplies = (t: Ticket) => t.replies.filter((x) => x.from === "agent").map((x) => x.text);

export const supportTasks: TaskDef[] = [
  T("support-1", "Create a support ticket with subject 'Printer offline', category Hardware, priority High and description 'The office printer is offline since Monday.' No attachments.", "easy", 10, (s) => {
    const t = s.support.tickets;
    return t.length === 4 && t[3].subject === "Printer offline" && t[3].category === "hardware" && t[3].priority === "high" && t[3].description === "The office printer is offline since Monday." && t[3].attachments.length === 0;
  }),
  T("support-2", "Close the ticket titled 'Billing question'.", "easy", 6, (s) => s.support.tickets.find((t) => t.id === "T-1002")!.status === "closed" && s.support.tickets.find((t) => t.id === "T-1001")!.status === "open"),
  T("support-3", "Reply to the ticket 'Login broken' with the text 'Please try resetting your password.'", "medium", 8, (s) => JSON.stringify(agentReplies(s.support.tickets[0])) === '["Please try resetting your password."]'),
  T("support-4", "Create a ticket with subject 'App crashes on launch', category Software, normal priority, description 'It crashes right after the splash screen.', and attach screenshot.png and log.txt.", "medium", 12, (s) => {
    const t = s.support.tickets;
    return t.length === 4 && t[3].subject === "App crashes on launch" && t[3].category === "software" && t[3].priority === "normal" && t[3].description === "It crashes right after the splash screen." && JSON.stringify([...t[3].attachments].sort()) === '["log.txt","screenshot.png"]';
  }),
  T("support-5", "On the ticket 'Billing question', change the priority to Urgent and add the reply 'Escalated to billing team.'", "hard", 12, (s) => {
    const t = s.support.tickets[1];
    return t.priority === "urgent" && JSON.stringify(agentReplies(t)) === '["Escalated to billing team."]' && t.status === "open";
  }),
  T("support-6", "Find the closed ticket 'Dark mode request', reopen it, and reply 'Still relevant.'", "hard", 12, (s) => {
    const t = s.support.tickets[2];
    return t.status === "open" && agentReplies(t).includes("Still relevant.");
  }),
];
