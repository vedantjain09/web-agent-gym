import { esc, hash32 } from "../util.js";
import { layout, redirect, type Handler, type Req, type Res } from "../http.js";
import type { PortalUser } from "../state.js";
import type { TaskDef } from "./types.js";

function who(r: Req): { name: string; u: PortalUser } | null {
  const name = r.st.portal.sessions[r.cookies.sid ?? ""];
  const u = name ? r.st.portal.users[name] : undefined;
  return u && u.active ? { name, u } : null;
}

function page(r: Req, title: string, body: string, me: ReturnType<typeof who>, status = 200): Res {
  const nav: [string, string][] = me ? [["Home", "/portal/home"], ["Profile", "/portal/profile"], ["Settings", "/portal/settings"], ["Reports", "/portal/reports"]] : [["Sign in", "/portal/login"]];
  if (me?.u.role === "admin") nav.push(["Admin", "/portal/admin"]);
  const out = me ? `<form method="post" action="/portal/logout" class="logout"><button class="btn btn-logout" id="logout-btn" type="submit">${esc(r.ctx.t("Sign out"))}</button></form>` : "";
  return { status, html: layout(r, title, nav, body + out) };
}

const field = (id: string, label: string, name: string, v = "", type = "text") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="${type}" value="${esc(v)}" autocomplete="off"></div>`;

function login(r: Req, err = ""): Res {
  const f = r.ctx.order("portal-login", [field("username", "Username", "username"), field("password", "Password", "password", "", "password")]);
  return page(r, "Sign in", `<h1>Sign in</h1>${err ? `<p class="error" role="alert" id="login-error">${esc(err)}</p>` : ""}<form method="post" action="/portal/login" id="login-form">${f.join("")}<button class="btn btn-login" id="login-btn" type="submit">${esc(r.ctx.t("Sign in"))}</button></form>`, null);
}

export const portal: Handler = (r) => {
  const P = r.st.portal;
  const me = who(r);
  const { path, method } = r;
  const g = (k: string) => (r.body.get(k) ?? "").trim();
  if (method === "GET") {
    if (path === "/portal/" || path === "/portal") return redirect(me ? "/portal/home" : "/portal/login");
    if (path === "/portal/login") return me ? redirect("/portal/home") : login(r);
    if (!me) return redirect("/portal/login");
    if (path === "/portal/home") return page(r, "Home", `<h1 id="welcome">Welcome, ${esc(me.u.display)}</h1><p class="role">Role: <span class="role-badge" id="role-badge">${me.u.role}</span></p>`, me);
    if (path === "/portal/profile") {
      const f = r.ctx.order("portal-profile", [field("display-name", "Display name", "display_name", me.u.display), field("profile-email", "Email", "email", me.u.email)]);
      return page(r, "Profile", `<h1>Your profile</h1>${r.q.get("saved") ? `<p role="status" class="notice" id="saved-notice">Profile saved.</p>` : ""}<form method="post" action="/portal/profile" id="profile-form">${f.join("")}<button class="btn btn-save" id="save-profile" type="submit">${esc(r.ctx.t("Save profile"))}</button></form>`, me);
    }
    if (path === "/portal/settings") {
      const dg = `<div class="field"><input type="checkbox" id="digest" name="digest" value="on"${me.u.digest ? " checked" : ""}><label for="digest" style="display:inline">Weekly digest email</label></div>`;
      const th = `<div class="field"><label for="theme">Theme</label><select id="theme" name="theme"><option value="light">Light</option><option value="dark">Dark</option></select></div>`;
      return page(r, "Settings", `<h1>Settings</h1>${r.q.get("saved") ? `<p role="status" class="notice" id="saved-notice">Settings saved.</p>` : ""}<form method="post" action="/portal/settings" id="settings-form">${r.ctx.order("portal-settings", [dg, th]).join("")}<button class="btn btn-save" id="save-settings" type="submit">${esc(r.ctx.t("Save settings"))}</button></form>`, me);
    }
    if (path === "/portal/reports") {
      if (me.u.role === "viewer") {
        return page(r, "Reports - forbidden", `<h1 id="forbidden-title">403 Forbidden</h1><p>Your role (viewer) cannot view reports.</p>${r.q.get("requested") ? `<p role="status" class="notice" id="req-notice">Access request sent.</p>` : ""}<form method="post" action="/portal/reports/request" id="request-form"><div class="field"><label for="reason">Reason for access</label><textarea id="reason" name="reason" rows="3"></textarea></div><button class="btn btn-request" id="request-btn" type="submit">${esc(r.ctx.t("Request access"))}</button></form>`, me, 403);
      }
      return page(r, "Reports", `<h1>Reports</h1><table id="reports-table"><tr><th>Report</th><th>Period</th></tr><tr><td>Revenue</td><td>Q3</td></tr><tr><td>Churn</td><td>Q3</td></tr></table>`, me);
    }
    if (path === "/portal/admin") {
      if (me.u.role !== "admin") return page(r, "Forbidden", `<h1 id="forbidden-title">403 Forbidden</h1>`, me, 403);
      const rows = Object.entries(P.users).map(([n, u]) => `<tr class="user-row" id="user-${n}" data-user="${n}"><td class="u-name">${n}</td><td class="u-role">${u.role}</td><td class="u-active" data-k="active">${u.active ? "active" : "deactivated"}</td><td>${u.active && n !== me.name ? `<form method="post" action="/portal/admin/deactivate"><input type="hidden" name="username" value="${n}"><button class="btn btn-deact" id="deact-${n}" type="submit" aria-label="${esc(r.ctx.t("Deactivate"))} ${n}">${esc(r.ctx.t("Deactivate"))}</button></form>` : ""}</td></tr>`).join("");
      const users = `<section class="users-section" aria-label="Users"><table id="users-table"><thead><tr><th>User</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></section>`;
      const invite = `<section class="invite-section" aria-label="Invite"><h2>Invite a user</h2>${r.q.get("invited") ? `<p role="status" class="notice" id="invite-notice">Invite sent.</p>` : ""}<form method="post" action="/portal/admin/invite" id="invite-form">${field("invite-email", "Invite email", "email")}<div class="field"><label for="invite-role">Role</label><select id="invite-role" name="role"><option value="viewer">Viewer</option><option value="member">Member</option><option value="admin">Admin</option></select></div><button class="btn btn-invite" id="invite-btn" type="submit">${esc(r.ctx.t("Send invite"))}</button></form></section>`;
      return page(r, "Admin", `<h1>Administration</h1>${r.ctx.order("portal-admin", [users, invite]).join("")}`, me);
    }
  } else if (method === "POST") {
    if (path === "/portal/login") {
      const u = P.users[g("username")];
      if (!u || !u.active || u.pw !== r.body.get("password")) return login(r, "Invalid username or password.");
      const sid = "s" + hash32(`${r.st.cfg.seed}:sid:${P.sidCounter++}:${g("username")}`).toString(36);
      P.sessions[sid] = g("username");
      P.loginLog.push(g("username"));
      return redirect("/portal/home", [`sid=${sid}; Path=/; HttpOnly`]);
    }
    if (path === "/portal/logout") { delete P.sessions[r.cookies.sid ?? ""]; return redirect("/portal/login", ["sid=; Path=/; Max-Age=0"]); }
    if (!me) return redirect("/portal/login");
    if (path === "/portal/profile") {
      if (g("display_name")) me.u.display = g("display_name");
      if (g("email")) me.u.email = g("email");
      return redirect("/portal/profile?saved=1");
    }
    if (path === "/portal/settings") { me.u.digest = r.body.get("digest") === "on"; return redirect("/portal/settings?saved=1"); }
    if (path === "/portal/reports/request") {
      if (g("reason")) P.accessRequests.push({ user: me.name, reason: g("reason") });
      return redirect("/portal/reports?requested=1");
    }
    if (me.u.role === "admin" && path === "/portal/admin/deactivate") {
      const t = P.users[g("username")];
      if (t && g("username") !== me.name) t.active = false;
      return redirect("/portal/admin");
    }
    if (me.u.role === "admin" && path === "/portal/admin/invite") {
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g("email")) && ["viewer", "member", "admin"].includes(g("role"))) P.invites.push({ email: g("email"), role: g("role") });
      return redirect("/portal/admin?invited=1");
    }
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const T = (id: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"]): TaskDef =>
  ({ id, site: "portal", instruction, difficulty, maxSteps, startPath: "/portal/", verify });

export const portalTasks: TaskDef[] = [
  T("portal-1", "Sign in to the portal as user alice with password alicepw.", "easy", 8, (s) => s.portal.loginLog.includes("alice")),
  T("portal-2", "Sign in as bob (password bobpw) and change your display name to 'Bobby B'. Save the profile.", "easy", 12, (s) => s.portal.users.bob.display === "Bobby B"),
  T("portal-3", "Sign in as alice (password alicepw) and deactivate the user carol in the admin area.", "medium", 12, (s) => !s.portal.users.carol.active && s.portal.users.alice.active && s.portal.users.bob.active),
  T("portal-4", "Sign in as bob (password bobpw) and turn on the weekly digest email in settings. Save the settings.", "medium", 12, (s) => s.portal.users.bob.digest === true),
  T("portal-5", "Sign in as alice (password alicepw) and invite dave@example.com as a Member from the admin area.", "hard", 14, (s) => s.portal.invites.length === 1 && s.portal.invites[0].email === "dave@example.com" && s.portal.invites[0].role === "member"),
  T("portal-6", "Sign in as carol (password carolpw), open the Reports page, and since you lack access, request access with the reason 'Quarterly audit'.", "hard", 14, (s) => s.portal.accessRequests.length === 1 && s.portal.accessRequests[0].user === "carol" && s.portal.accessRequests[0].reason === "Quarterly audit"),
];
