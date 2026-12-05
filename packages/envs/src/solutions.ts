/**
 * Hand-written reference solutions + CSS selector table for the 36 envs tasks.
 *
 * `solutions[taskId](page, baseUrl)`: plain Playwright solution (page: playwright-core Page) that
 * solves the task on the UNPERTURBED site. These use attribute selectors (name=, data-*, href=).
 *
 * `cssSelectors[taskId]` (consumed by Agent C's css-oracle) has the shape
 *     Record<taskId, { steps: Array<{
 *       op: 'click'|'type'|'select'|'goto'|'press';
 *       selector?: string;  // CSS (class / #id based, valid ONLY on the unperturbed site)
 *       text?: string;      // op=type: text that REPLACES the field value (Playwright fill)
 *       option?: string;    // op=select: visible option label (Playwright selectOption {label})
 *       url?: string;       // op=goto: path relative to env.baseUrl, e.g. "/shop/cart"
 *       key?: string;       // op=press: Playwright key name, e.g. "End"
 *     }> }>
 * Semantics a runner MUST follow (see `runCssSteps` below for a reference implementation):
 *  - click/type/select auto-wait for the selector to be visible (>= 5 s; flaky pages render after ~1.2 s).
 *  - a selector of the form `A >>> B` means: element B inside the iframe matched by A (frameLocator).
 *    CSS pierces open shadow DOM (Playwright default), no special syntax needed there.
 *  - after each step let the page settle (navigation / ~250 ms) before the next one.
 *  - `press` is sent to the page (document body focus), used for scrolling the lazy list (End).
 *  - Each table starts with a `goto` step to the task's startPath; the LAST step is the committing action,
 *    so running all but the last step must leave `verify` false (tested).
 */
import type { Page } from "playwright-core";

export interface CssStep {
  op: "click" | "type" | "select" | "goto" | "press";
  selector?: string; text?: string; option?: string; url?: string; key?: string;
}
export interface CssSelectorEntry { steps: CssStep[] }
export type Solution = (page: Page, baseUrl: string) => Promise<void>;

const go = (url: string): CssStep => ({ op: "goto", url });
const click = (selector: string): CssStep => ({ op: "click", selector });
const type = (selector: string, text: string): CssStep => ({ op: "type", selector, text });
const select = (selector: string, option: string): CssStep => ({ op: "select", selector, option });
const press = (key: string): CssStep => ({ op: "press", key });

// ---------------------------------------------------------------- css tables
const loginSteps = (u: string, p: string): CssStep[] => [go("/portal/login"), type("#username", u), type("#password", p), click("#login-btn")];
const wizard = (o: { name: string; email: string; biz?: { company: string; tax: string }; plan: "free" | "pro"; news?: boolean }): CssStep[] => [
  go("/forms/"), type("#name", o.name), type("#email", o.email), click("#next-1"),
  select("#account-type", o.biz ? "Business" : "Personal"),
  ...(o.biz ? [type("#company", o.biz.company), type("#tax-id", o.biz.tax)] : []),
  click("#next-2"), click(`#plan-${o.plan}`), ...(o.news ? [click("#newsletter")] : []), click("#next-3"), click("#submit-reg"),
];
const newTicket = (subject: string, cat: string, desc: string, extra: CssStep[] = []): CssStep[] => [
  go("/support/new"), type("#subject", subject), select("#category", cat), ...extra, type("#description", desc), click("#submit-ticket"),
];
const frame = "#sub-frame >>> ";

export const cssSelectors: Record<string, CssSelectorEntry> = {
  "shop-1": { steps: [go("/shop/"), click("#add-p6")] },
  "shop-2": { steps: [go("/shop/"), type("#q", "lamp"), click("#search-btn"), click("#add-p5")] },
  "shop-3": { steps: [go("/shop/"), select("#category", "Apparel"), click("#search-btn"), click("#add-p3")] },
  "shop-4": { steps: [go("/shop/"), click("#add-p7"), go("/shop/cart"), type("#qty-p7", "2"), click("#update-p7")] },
  "shop-5": { steps: [go("/shop/"), click("#add-p3"), click("#add-p1"), go("/shop/cart"), click("#remove-p3")] },
  "shop-6": { steps: [go("/shop/"), click("#add-p5"), go("/shop/checkout"), type("#fullname", "Ada Lovelace"), type("#street", "12 Analytical St"), type("#city", "London"), type("#zip", "12345"), select("#shipping", "Express (1-2 days)"), click("#place-order")] },

  "forms-1": { steps: wizard({ name: "Grace Hopper", email: "grace@example.com", plan: "free" }) },
  "forms-2": { steps: wizard({ name: "Alan Turing", email: "alan@bletchley.example", biz: { company: "Bletchley Ltd", tax: "GB123456" }, plan: "pro" }) },
  "forms-3": { steps: wizard({ name: "Katherine Johnson", email: "katherine@nasa.example", plan: "pro", news: true }) },
  "forms-4": { steps: wizard({ name: "Ada Byron", email: "ada@engines.example", biz: { company: "Analytical Engines", tax: "GB654321" }, plan: "free", news: true }) },
  "forms-5": { steps: [go("/forms/feedback"), select("#rating", "5"), type("#comment", "Great service"), click("#contact-me"), type("#phone", "555-0100"), click("#send-feedback")] },
  "forms-6": { steps: [go("/forms/"), type("#name", "Margaret Hamilton"), type("#email", "margaret@apollo.example"), click("#next-1"), select("#account-type", "Personal"), click("#next-2"), click("#plan-pro"), click("#next-3"),
    click("#edit-account"), select("#account-type", "Business"), type("#company", "Apollo GNC"), type("#tax-id", "US123456"), click("#next-2"), click("#next-3"), click("#submit-reg")] },

  "dash-1": { steps: [go("/dashboard/"), click("#export-btn")] },
  "dash-2": { steps: [go("/dashboard/"), select("#status", "Overdue"), click("#apply-filters"), click("#export-btn")] },
  "dash-3": { steps: [go("/dashboard/"), click("#sort-amount"), click("#sort-amount"), click("#export-btn")] },
  "dash-4": { steps: [go("/dashboard/"), select("#status", "Pending"), click("#apply-filters"), click("#sort-amount"), click("#sort-amount"), click("#flag-INV-1006")] },
  "dash-5": { steps: [go("/dashboard/"), select("#status", "Pending"), click("#apply-filters"), click("#sort-due"), click("#export-btn")] },
  "dash-6": { steps: [go("/dashboard/"), click("#pg-next"), click("#pg-next"), click("#flag-INV-1014")] },

  "portal-1": { steps: loginSteps("alice", "alicepw") },
  "portal-2": { steps: [...loginSteps("bob", "bobpw"), go("/portal/profile"), type("#display-name", "Bobby B"), click("#save-profile")] },
  "portal-3": { steps: [...loginSteps("alice", "alicepw"), go("/portal/admin"), click("#deact-carol")] },
  "portal-4": { steps: [...loginSteps("bob", "bobpw"), go("/portal/settings"), click("#digest"), click("#save-settings")] },
  "portal-5": { steps: [...loginSteps("alice", "alicepw"), go("/portal/admin"), type("#invite-email", "dave@example.com"), select("#invite-role", "Member"), click("#invite-btn")] },
  "portal-6": { steps: [...loginSteps("carol", "carolpw"), go("/portal/reports"), type("#reason", "Quarterly audit"), click("#request-btn")] },

  "flaky-1": { steps: [go("/flaky/delayed"), click("#confirm-btn")] },
  "flaky-2": { steps: [go("/flaky/modal"), click("#open-modal"), click("#modal-confirm")] },
  "flaky-3": { steps: [go("/flaky/toast"), click("#archive-btn"), click("#toast-undo")] },
  "flaky-4": { steps: [go("/flaky/lazy"), press("End"), press("End"), press("End"), press("End"), press("End"), click("#lazy-list li:nth-child(25) button")] },
  "flaky-5": { steps: [go("/flaky/iframe"), type(frame + "#sub-email", "ada@example.com"), click(frame + "#sub-btn")] },
  "flaky-6": { steps: [go("/flaky/shadow"), type("#coupon-input", "SAVE10"), click("#apply-coupon")] },

  "support-1": { steps: newTicket("Printer offline", "Hardware", "The office printer is offline since Monday.", [click("#prio-high")]) },
  "support-2": { steps: [go("/support/"), click("#link-T-1002"), click("#toggle-status")] },
  "support-3": { steps: [go("/support/"), click("#link-T-1001"), type("#reply-text", "Please try resetting your password."), click("#send-reply")] },
  "support-4": { steps: newTicket("App crashes on launch", "Software", "It crashes right after the splash screen.", [click("#att-screenshot-png"), click("#att-log-txt")]) },
  "support-5": { steps: [go("/support/"), click("#link-T-1002"), select("#priority", "Urgent"), click("#update-prio"), type("#reply-text", "Escalated to billing team."), click("#send-reply")] },
  "support-6": { steps: [go("/support/"), click("#tab-closed"), click("#link-T-1003"), click("#toggle-status"), type("#reply-text", "Still relevant."), click("#send-reply")] },
};

// ------------------------------------------------------- reference css runner
type Loc = ReturnType<Page["locator"]>;
function locate(page: Page, selector: string): Loc {
  const parts = selector.split(" >>> ");
  if (parts.length === 1) return page.locator(selector);
  let fl = page.frameLocator(parts[0]);
  for (let i = 1; i < parts.length - 1; i++) fl = fl.frameLocator(parts[i]);
  return fl.locator(parts[parts.length - 1]);
}

export async function runCssSteps(page: Page, baseUrl: string, steps: CssStep[], timeoutMs = 8000): Promise<void> {
  for (const s of steps) {
    if (s.op === "goto") await page.goto(baseUrl + s.url);
    else if (s.op === "press") await page.keyboard.press(s.key!);
    else if (s.op === "click") await locate(page, s.selector!).click({ timeout: timeoutMs });
    else if (s.op === "type") await locate(page, s.selector!).fill(s.text!, { timeout: timeoutMs });
    else if (s.op === "select") await locate(page, s.selector!).selectOption({ label: s.option! }, { timeout: timeoutMs });
    await page.waitForTimeout(s.op === "press" ? 350 : 150);
  }
}

// ------------------------------------------------------ plain-Playwright solutions
const addBtn = (sku: string) => `[data-sku="${sku}"] button[type=submit]`;
const login = async (p: Page, b: string, u: string, pw: string) => {
  await p.goto(b + "/portal/login");
  await p.fill("input[name=username]", u);
  await p.fill("input[name=password]", pw);
  await p.click('form[action="/portal/login"] button[type=submit]');
  await p.waitForURL("**/portal/home");
};
const wiz = async (p: Page, b: string, o: { name: string; email: string; biz?: [string, string]; plan: string; news?: boolean }) => {
  await p.goto(b + "/forms/");
  await p.fill("input[name=name]", o.name);
  await p.fill("input[name=email]", o.email);
  await p.click("form button[type=submit]");
  await p.waitForURL("**/forms/step/2");
  await p.selectOption("select[name=account_type]", { label: o.biz ? "Business" : "Personal" });
  if (o.biz) { await p.fill("input[name=company]", o.biz[0]); await p.fill("input[name=tax_id]", o.biz[1]); }
  await p.click("form button[type=submit]");
  await p.waitForURL("**/forms/step/3");
  await p.check(`input[name=plan][value=${o.plan}]`);
  if (o.news) await p.check("input[name=newsletter]");
  await p.click("form button[type=submit]");
  await p.waitForURL("**/forms/review");
};
const submitReg = async (p: Page) => { await p.click('form[action="/forms/submit"] button[type=submit]'); await p.waitForURL("**/forms/done"); };
const dashFilter = async (p: Page, label: string) => {
  await p.selectOption("select[name=status]", { label });
  await p.click('form[action="/dashboard/"] button[type=submit]');
  await p.waitForURL("**status=**");
};
const exportCsv = async (p: Page) => { await p.click('form[action$="/dashboard/export"] button'); await p.waitForURL("**exported=**"); };
const newTicketForm = async (p: Page, b: string, subject: string, cat: string, desc: string, prio: string | null, files: string[]) => {
  await p.goto(b + "/support/new");
  await p.fill("input[name=subject]", subject);
  await p.selectOption("select[name=category]", { label: cat });
  if (prio) await p.check(`input[name=priority][value=${prio}]`);
  await p.fill("textarea[name=description]", desc);
  for (const f of files) await p.check(`input[name=attachments][value="${f}"]`);
  await p.click('form[action="/support/new"] button[type=submit]');
  await p.waitForURL("**/support/ticket/**");
};
const openTicket = async (p: Page, b: string, id: string) => { await p.goto(b + "/support/"); await p.click(`a[href="/support/ticket/${id}"]`); await p.waitForURL(`**/ticket/${id}`); };
const reply = async (p: Page, text: string) => { await p.fill("textarea[name=text]", text); await p.click('form[action$="/reply"] button'); await p.waitForSelector("[data-from=agent]"); };

export const solutions: Record<string, Solution> = {
  "shop-1": async (p, b) => { await p.goto(b + "/shop/"); await p.click(addBtn("p6")); await p.waitForURL("**/shop/"); },
  "shop-2": async (p, b) => {
    await p.goto(b + "/shop/");
    await p.fill("input[name=q]", "lamp");
    await p.click("form[role=search] button[type=submit]");
    await p.waitForURL("**q=lamp**");
    await p.click(addBtn("p5"));
  },
  "shop-3": async (p, b) => {
    await p.goto(b + "/shop/");
    await p.selectOption("select[name=category]", { label: "Apparel" });
    await p.click("form[role=search] button[type=submit]");
    await p.waitForURL("**category=apparel**");
    await p.click(addBtn("p3"));
  },
  "shop-4": async (p, b) => {
    await p.goto(b + "/shop/");
    await p.click(addBtn("p7"));
    await p.waitForURL("**/shop/");
    await p.goto(b + "/shop/cart");
    await p.fill('tr[data-sku="p7"] input[name=qty]', "2");
    await p.click('tr[data-sku="p7"] form[action$="/cart/update"] button');
    await p.waitForURL("**/shop/cart");
  },
  "shop-5": async (p, b) => {
    await p.goto(b + "/shop/");
    await p.click(addBtn("p3"));
    await p.waitForURL("**/shop/");
    await p.click(addBtn("p1"));
    await p.waitForURL("**/shop/");
    await p.goto(b + "/shop/cart");
    await p.click('tr[data-sku="p3"] form[action$="/cart/remove"] button');
    await p.waitForSelector('tr[data-sku="p1"]');
    await p.waitForSelector('tr[data-sku="p3"]', { state: "detached" });
  },
  "shop-6": async (p, b) => {
    await p.goto(b + "/shop/");
    await p.click(addBtn("p5"));
    await p.waitForURL("**/shop/");
    await p.goto(b + "/shop/checkout");
    await p.fill("input[name=name]", "Ada Lovelace");
    await p.fill("input[name=street]", "12 Analytical St");
    await p.fill("input[name=city]", "London");
    await p.fill("input[name=zip]", "12345");
    await p.selectOption("select[name=shipping]", { value: "express" });
    await p.click('form[action="/shop/checkout"] button[type=submit]');
    await p.waitForURL("**/shop/order/**");
  },

  "forms-1": async (p, b) => { await wiz(p, b, { name: "Grace Hopper", email: "grace@example.com", plan: "free" }); await submitReg(p); },
  "forms-2": async (p, b) => { await wiz(p, b, { name: "Alan Turing", email: "alan@bletchley.example", biz: ["Bletchley Ltd", "GB123456"], plan: "pro" }); await submitReg(p); },
  "forms-3": async (p, b) => { await wiz(p, b, { name: "Katherine Johnson", email: "katherine@nasa.example", plan: "pro", news: true }); await submitReg(p); },
  "forms-4": async (p, b) => { await wiz(p, b, { name: "Ada Byron", email: "ada@engines.example", biz: ["Analytical Engines", "GB654321"], plan: "free", news: true }); await submitReg(p); },
  "forms-5": async (p, b) => {
    await p.goto(b + "/forms/feedback");
    await p.selectOption("select[name=rating]", { label: "5" });
    await p.fill("textarea[name=comment]", "Great service");
    await p.check("input[name=contact]");
    await p.fill("input[name=phone]", "555-0100");
    await p.click('form[action="/forms/feedback"] button[type=submit]');
    await p.waitForURL("**/feedback/done");
  },
  "forms-6": async (p, b) => {
    await wiz(p, b, { name: "Margaret Hamilton", email: "margaret@apollo.example", plan: "pro" });
    await p.click('a[href="/forms/step/2"]');
    await p.waitForURL("**/forms/step/2");
    await p.selectOption("select[name=account_type]", { label: "Business" });
    await p.fill("input[name=company]", "Apollo GNC");
    await p.fill("input[name=tax_id]", "US123456");
    await p.click("form button[type=submit]");
    await p.waitForURL("**/forms/step/3");
    await p.click("form button[type=submit]");
    await p.waitForURL("**/forms/review");
    await submitReg(p);
  },

  "dash-1": async (p, b) => { await p.goto(b + "/dashboard/"); await exportCsv(p); },
  "dash-2": async (p, b) => { await p.goto(b + "/dashboard/"); await dashFilter(p, "Overdue"); await exportCsv(p); },
  "dash-3": async (p, b) => {
    await p.goto(b + "/dashboard/");
    await p.click('th a[href*="sort=amount"]');
    await p.waitForURL("**sort=amount**");
    await p.click('th a[href*="sort=amount"]');
    await p.waitForURL("**dir=desc**");
    await exportCsv(p);
  },
  "dash-4": async (p, b) => {
    await p.goto(b + "/dashboard/");
    await dashFilter(p, "Pending");
    await p.click('th a[href*="sort=amount"]');
    await p.waitForURL("**sort=amount**");
    await p.click('th a[href*="sort=amount"]');
    await p.waitForURL("**dir=desc**");
    await p.click('tbody tr:first-child form[action$="/dashboard/flag"] button');
    await p.waitForSelector("tbody tr:first-child [data-k=flagged]");
  },
  "dash-5": async (p, b) => {
    await p.goto(b + "/dashboard/");
    await dashFilter(p, "Pending");
    await p.click('th a[href*="sort=due"]');
    await p.waitForURL("**sort=due**");
    await exportCsv(p);
  },
  "dash-6": async (p, b) => {
    await p.goto(b + "/dashboard/");
    await p.fill("input[name=q][type=search]", "Initech");
    await p.click('form[action="/dashboard/"] button[type=submit]');
    await p.waitForURL("**q=Initech**");
    await p.click('tr[data-id="INV-1014"] form[action$="/dashboard/flag"] button');
    await p.waitForSelector('tr[data-id="INV-1014"] [data-k=flagged]');
  },

  "portal-1": async (p, b) => { await login(p, b, "alice", "alicepw"); },
  "portal-2": async (p, b) => {
    await login(p, b, "bob", "bobpw");
    await p.goto(b + "/portal/profile");
    await p.fill("input[name=display_name]", "Bobby B");
    await p.click('form[action="/portal/profile"] button[type=submit]');
    await p.waitForURL("**saved=1");
  },
  "portal-3": async (p, b) => {
    await login(p, b, "alice", "alicepw");
    await p.goto(b + "/portal/admin");
    await p.click('tr[data-user="carol"] form button');
    await p.waitForSelector('tr[data-user="carol"] [data-k=active]:text("deactivated")');
  },
  "portal-4": async (p, b) => {
    await login(p, b, "bob", "bobpw");
    await p.goto(b + "/portal/settings");
    await p.check("input[name=digest]");
    await p.click('form[action="/portal/settings"] button[type=submit]');
    await p.waitForURL("**saved=1");
  },
  "portal-5": async (p, b) => {
    await login(p, b, "alice", "alicepw");
    await p.goto(b + "/portal/admin");
    await p.fill('form[action$="/admin/invite"] input[name=email]', "dave@example.com");
    await p.selectOption('form[action$="/admin/invite"] select[name=role]', { label: "Member" });
    await p.click('form[action$="/admin/invite"] button[type=submit]');
    await p.waitForURL("**invited=1");
  },
  "portal-6": async (p, b) => {
    await login(p, b, "carol", "carolpw");
    await p.goto(b + "/portal/reports");
    await p.fill("textarea[name=reason]", "Quarterly audit");
    await p.click('form[action$="/reports/request"] button[type=submit]');
    await p.waitForURL("**requested=1");
  },

  "flaky-1": async (p, b) => { await p.goto(b + "/flaky/delayed"); await p.click("[data-k=confirm]", { timeout: 8000 }); await p.waitForSelector('[data-k=result]:text("Confirmed")'); },
  "flaky-2": async (p, b) => { await p.goto(b + "/flaky/modal"); await p.click("[data-k=open]"); await p.click("[data-k=yes]", { timeout: 8000 }); await p.waitForSelector("[data-k=toast]:not([hidden])"); },
  "flaky-3": async (p, b) => { await p.goto(b + "/flaky/toast"); await p.click("[data-k=archive]"); await p.click("[data-k=undo]", { timeout: 8000 }); await p.waitForSelector('[data-k=ttext]:text("Restored")'); },
  "flaky-4": async (p, b) => {
    await p.goto(b + "/flaky/lazy");
    for (let i = 0; i < 10 && (await p.locator('[data-item="25"]').count()) === 0; i++) { await p.keyboard.press("End"); await p.waitForTimeout(200); }
    await p.click('[data-item="25"] button');
    await p.waitForSelector('[data-k=note]:text("Selected item-25")');
  },
  "flaky-5": async (p, b) => {
    await p.goto(b + "/flaky/iframe");
    const f = p.frameLocator('iframe[title="Newsletter signup"]');
    await f.locator("input[name=email]").fill("ada@example.com");
    await f.locator("button[type=submit]").click();
    await f.locator('[data-k=status]:text("Subscribed")').waitFor();
  },
  "flaky-6": async (p, b) => {
    await p.goto(b + "/flaky/shadow");
    await p.fill("promo-card input", "SAVE10");
    await p.click("promo-card [data-k=apply]");
    await p.waitForSelector('promo-card [data-k=status]:text("Coupon applied")');
  },

  "support-1": async (p, b) => { await newTicketForm(p, b, "Printer offline", "Hardware", "The office printer is offline since Monday.", "high", []); },
  "support-2": async (p, b) => { await openTicket(p, b, "T-1002"); await p.click('form[action$="/status"] button'); await p.waitForSelector('[data-k=status]:text("closed")'); },
  "support-3": async (p, b) => { await openTicket(p, b, "T-1001"); await reply(p, "Please try resetting your password."); },
  "support-4": async (p, b) => { await newTicketForm(p, b, "App crashes on launch", "Software", "It crashes right after the splash screen.", null, ["screenshot.png", "log.txt"]); },
  "support-5": async (p, b) => {
    await openTicket(p, b, "T-1002");
    await p.selectOption('form[action$="/priority"] select', { label: "Urgent" });
    await p.click('form[action$="/priority"] button');
    await p.waitForSelector('[data-k=prio]:text("urgent")');
    await reply(p, "Escalated to billing team.");
  },
  "support-6": async (p, b) => {
    await p.goto(b + "/support/");
    await p.click('a[href="/support/?status=closed"]');
    await p.waitForURL("**status=closed");
    await p.click('a[href="/support/ticket/T-1003"]');
    await p.waitForURL("**/ticket/T-1003");
    await p.click('form[action$="/status"] button');
    await p.waitForSelector('[data-k=status]:text("open")');
    await p.fill("textarea[name=text]", "Still relevant.");
    await p.click('form[action$="/reply"] button');
    await p.waitForSelector("[data-from=agent]");
  },
};
