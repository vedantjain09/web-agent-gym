import { esc } from "../util.js";
import { layout, redirect, type Handler, type Req, type Res } from "../http.js";
import type { TaskDef } from "./types.js";

const NAV: [string, string][] = [["Register", "/forms/"], ["Feedback", "/forms/feedback"]];
const page = (r: Req, title: string, body: string, script = ""): Res => ({ html: layout(r, title, NAV, body, script) });
const steps = (cur: number) => `<ol class="steps" aria-label="Progress">${["Your details", "Account", "Plan", "Review"].map((s, i) => `<li class="step${i + 1 === cur ? " current" : ""}"${i + 1 === cur ? ' aria-current="step"' : ""}>${s}</li>`).join("")}</ol>`;
const errs = (e: string[]) => (e.length ? `<ul class="error" role="alert" id="form-errors">${e.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
const text = (id: string, label: string, name: string, v: string, extra = "") =>
  `<div class="field"${extra}><label for="${id}">${label}</label><input id="${id}" name="${name}" type="text" value="${esc(v)}" autocomplete="off"></div>`;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const TAX = /^[A-Z]{2}\d{6}$/;

function step1(r: Req, e: string[] = []): Res {
  const d = r.st.forms.draft;
  const f = r.ctx.order("forms-s1", [text("name", "Full name", "name", d.name ?? ""), text("email", "Email address", "email", d.email ?? "")]);
  return page(r, "Registration - details", `<h1>Create your account</h1>${steps(1)}${errs(e)}<form method="post" action="/forms/step/1" id="step1-form">${f.join("")}<button class="btn btn-next" id="next-1" type="submit">${esc(r.ctx.t("Continue"))}</button></form>`);
}

function step2(r: Req, e: string[] = []): Res {
  const d = r.st.forms.draft;
  const biz = d.account_type === "business";
  const sel = `<div class="field"><label for="account-type">Account type</label><select id="account-type" name="account_type"><option value="">Choose...</option><option value="personal"${d.account_type === "personal" ? " selected" : ""}>Personal</option><option value="business"${biz ? " selected" : ""}>Business</option></select></div>`;
  const bizFields = `<div id="business-fields" class="business-fields" data-k="biz"${biz ? "" : " hidden"}>${text("company", "Company name", "company", d.company ?? "")}${text("tax-id", "Tax ID (two letters then six digits)", "tax_id", d.tax_id ?? "")}</div>`;
  const script = `var s=document.querySelector('[name=account_type]'),b=document.querySelector('[data-k=biz]');function u(){b.hidden=s.value!=='business'}s.addEventListener('change',u);s.addEventListener('input',u);u();`;
  return page(r, "Registration - account", `<h1>Account details</h1>${steps(2)}${errs(e)}<form method="post" action="/forms/step/2" id="step2-form">${r.ctx.order("forms-s2", [sel, bizFields]).join("")}<button class="btn btn-next" id="next-2" type="submit">${esc(r.ctx.t("Continue"))}</button></form>`, script);
}

function step3(r: Req, e: string[] = []): Res {
  const d = r.st.forms.draft;
  const radio = (v: string, label: string) => `<div class="field"><input type="radio" id="plan-${v}" name="plan" value="${v}"${d.plan === v ? " checked" : ""}><label for="plan-${v}" style="display:inline">${label}</label></div>`;
  const plan = `<fieldset class="plan-set"><legend>Plan</legend>${radio("free", "Free plan")}${radio("pro", "Pro plan")}</fieldset>`;
  const news = `<div class="field"><input type="checkbox" id="newsletter" name="newsletter" value="yes"${d.newsletter === "yes" ? " checked" : ""}><label for="newsletter" style="display:inline">Subscribe to the newsletter</label></div>`;
  return page(r, "Registration - plan", `<h1>Choose a plan</h1>${steps(3)}${errs(e)}<form method="post" action="/forms/step/3" id="step3-form">${r.ctx.order("forms-s3", [plan, news]).join("")}<button class="btn btn-next" id="next-3" type="submit">${esc(r.ctx.t("Continue"))}</button></form>`);
}

function review(r: Req): Res {
  const d = r.st.forms.draft;
  const row = (k: string, v: string) => `<dt>${k}</dt><dd class="rv-${k.toLowerCase().replace(/\W+/g, "-")}">${esc(v || "-")}</dd>`;
  const biz = d.account_type === "business" ? row("Company", d.company ?? "") + row("Tax ID", d.tax_id ?? "") : "";
  return page(r, "Registration - review", `<h1>Review and submit</h1>${steps(4)}<dl id="review">${row("Name", d.name ?? "")}${row("Email", d.email ?? "")}${row("Account type", d.account_type ?? "")}${biz}${row("Plan", d.plan ?? "")}${row("Newsletter", d.newsletter === "yes" ? "yes" : "no")}</dl>
<p><a class="btn edit-link" id="edit-details" href="/forms/step/1">Edit details</a> <a class="btn edit-link" id="edit-account" href="/forms/step/2">Edit account</a> <a class="btn edit-link" id="edit-plan" href="/forms/step/3">Edit plan</a></p>
<form method="post" action="/forms/submit" id="submit-form"><button class="btn btn-submit" id="submit-reg" type="submit">${esc(r.ctx.t("Submit registration"))}</button></form>`);
}

function feedback(r: Req, e: string[] = [], v: Record<string, string> = {}): Res {
  const rating = `<div class="field"><label for="rating">Rating</label><select id="rating" name="rating">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${v.rating === String(n) ? " selected" : ""}>${n}</option>`).join("")}</select></div>`;
  const comment = `<div class="field"><label for="comment">Comment</label><textarea id="comment" name="comment" rows="3">${esc(v.comment ?? "")}</textarea></div>`;
  const contact = `<div class="field"><input type="checkbox" id="contact-me" name="contact" value="yes"${v.contact ? " checked" : ""}><label for="contact-me" style="display:inline">Contact me about this</label></div><div id="phone-wrap" data-k="phone"${v.contact ? "" : " hidden"}>${text("phone", "Phone (555-0100 format)", "phone", v.phone ?? "")}</div>`;
  const script = `var c=document.querySelector('[name=contact]'),p=document.querySelector('[data-k=phone]');function u(){p.hidden=!c.checked}c.addEventListener('change',u);c.addEventListener('click',u);u();`;
  return page(r, "Feedback", `<h1>Send us feedback</h1>${errs(e)}<form method="post" action="/forms/feedback" id="feedback-form">${r.ctx.order("forms-fb", [rating, comment, contact]).join("")}<button class="btn btn-send" id="send-feedback" type="submit">${esc(r.ctx.t("Send feedback"))}</button></form>`, script);
}

export const forms: Handler = (r) => {
  const d = r.st.forms.draft;
  const { path, method } = r;
  if (method === "GET") {
    if (path === "/forms/" || path === "/forms") return step1(r);
    if (path === "/forms/step/1") return step1(r);
    if (path === "/forms/step/2") return step2(r);
    if (path === "/forms/step/3") return step3(r);
    if (path === "/forms/review") return review(r);
    if (path === "/forms/feedback") return feedback(r);
    if (path === "/forms/done") return page(r, "Done", `<h1 id="done-title">Registration complete</h1><p>Thank you.</p>`);
    if (path === "/forms/feedback/done") return page(r, "Thanks", `<h1 id="done-title">Thanks for your feedback</h1>`);
  } else if (method === "POST") {
    const g = (k: string) => (r.body.get(k) ?? "").trim();
    if (path === "/forms/step/1") {
      const e: string[] = [];
      if (!g("name")) e.push("Name is required.");
      if (!EMAIL.test(g("email"))) e.push("Enter a valid email address.");
      d.name = g("name"); d.email = g("email");
      return e.length ? step1(r, e) : redirect("/forms/step/2");
    }
    if (path === "/forms/step/2") {
      const e: string[] = [];
      const t = g("account_type");
      if (!["personal", "business"].includes(t)) e.push("Choose an account type.");
      d.account_type = t;
      if (t === "business") {
        if (!g("company")) e.push("Company name is required for business accounts.");
        if (!TAX.test(g("tax_id"))) e.push("Tax ID must be two capital letters followed by six digits.");
        d.company = g("company"); d.tax_id = g("tax_id");
      } else { delete d.company; delete d.tax_id; }
      return e.length ? step2(r, e) : redirect("/forms/step/3");
    }
    if (path === "/forms/step/3") {
      const e: string[] = [];
      if (!["free", "pro"].includes(g("plan"))) e.push("Choose a plan.");
      d.plan = g("plan"); d.newsletter = r.body.get("newsletter") === "yes" ? "yes" : "no";
      return e.length ? step3(r, e) : redirect("/forms/review");
    }
    if (path === "/forms/submit") {
      if (!d.name || !EMAIL.test(d.email ?? "") || !d.account_type || !d.plan || (d.account_type === "business" && (!d.company || !TAX.test(d.tax_id ?? "")))) return redirect("/forms/step/1");
      r.st.forms.submissions.push({ name: d.name, email: d.email, account_type: d.account_type, company: d.company ?? "", tax_id: d.tax_id ?? "", plan: d.plan, newsletter: d.newsletter === "yes" });
      r.st.forms.draft = {};
      return redirect("/forms/done");
    }
    if (path === "/forms/feedback") {
      const v = { rating: g("rating"), comment: g("comment"), contact: r.body.get("contact") === "yes" ? "yes" : "", phone: g("phone") };
      const e: string[] = [];
      if (!/^[1-5]$/.test(v.rating)) e.push("Pick a rating.");
      if (!v.comment) e.push("Comment is required.");
      if (v.contact && !/^\d{3}-\d{4}$/.test(v.phone)) e.push("Phone must look like 555-0100.");
      if (e.length) return feedback(r, e, v);
      r.st.forms.feedback.push({ rating: v.rating, comment: v.comment, contact: !!v.contact, phone: v.contact ? v.phone : "" });
      return redirect("/forms/feedback/done");
    }
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const T = (id: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"], startPath = "/forms/"): TaskDef =>
  ({ id, site: "forms", instruction, difficulty, maxSteps, startPath, verify });
const only = (s: Parameters<TaskDef["verify"]>[0], want: Record<string, string | boolean>) =>
  s.forms.submissions.length === 1 && Object.entries(want).every(([k, v]) => s.forms.submissions[0][k] === v);

export const formsTasks: TaskDef[] = [
  T("forms-1", "Register a personal account for Grace Hopper (grace@example.com) on the Free plan, without the newsletter, and submit the registration.", "easy", 14,
    (s) => only(s, { name: "Grace Hopper", email: "grace@example.com", account_type: "personal", company: "", tax_id: "", plan: "free", newsletter: false })),
  T("forms-2", "Register a business account for Alan Turing (alan@bletchley.example) with company name Bletchley Ltd and tax ID GB123456 on the Pro plan, no newsletter, and submit it.", "medium", 18,
    (s) => only(s, { name: "Alan Turing", email: "alan@bletchley.example", account_type: "business", company: "Bletchley Ltd", tax_id: "GB123456", plan: "pro", newsletter: false })),
  T("forms-3", "Register a personal account for Katherine Johnson (katherine@nasa.example) on the Pro plan and subscribe her to the newsletter. Submit the registration.", "medium", 16,
    (s) => only(s, { name: "Katherine Johnson", email: "katherine@nasa.example", account_type: "personal", plan: "pro", newsletter: true })),
  T("forms-4", "Register a business account for Ada Byron (ada@engines.example), company Analytical Engines, tax ID GB654321, Free plan, with the newsletter turned on. Submit it.", "hard", 20,
    (s) => only(s, { name: "Ada Byron", email: "ada@engines.example", account_type: "business", company: "Analytical Engines", tax_id: "GB654321", plan: "free", newsletter: true })),
  T("forms-5", "Leave feedback with a rating of 5 and the comment 'Great service', and ask to be contacted by phone at 555-0100.", "medium", 12,
    (s) => s.forms.feedback.length === 1 && s.forms.feedback[0].rating === "5" && s.forms.feedback[0].comment === "Great service" && s.forms.feedback[0].contact === true && s.forms.feedback[0].phone === "555-0100", "/forms/feedback"),
  T("forms-6", "Register Margaret Hamilton (margaret@apollo.example) on the Pro plan, no newsletter. Start by choosing a personal account, but when you reach the review page, go back and change the account to a business account with company Apollo GNC and tax ID US123456 before submitting.", "hard", 24,
    (s) => only(s, { name: "Margaret Hamilton", email: "margaret@apollo.example", account_type: "business", company: "Apollo GNC", tax_id: "US123456", plan: "pro", newsletter: false })),
];
