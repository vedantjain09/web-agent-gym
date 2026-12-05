import { esc } from "../util.js";
import { layout, POST_JS, type Handler, type Req, type Res } from "../http.js";
import type { TaskDef } from "./types.js";

const NAV: [string, string][] = [["Flaky home", "/flaky/"]];
const page = (r: Req, title: string, body: string, script = ""): Res => ({ html: layout(r, title, NAV, body, POST_JS + script) });
const btn = (id: string, label: string, extra = "") => `<button class="btn" id="${id}" type="button"${extra}>${esc(label)}</button>`;

const pages: Record<string, (r: Req) => Res> = {
  delayed: (r) => page(r, "Delayed content", `<h1>Delayed content</h1><p id="loading" class="loading" data-k="loading" role="status">Loading...</p><div id="slot" data-k="slot"></div>
<template data-k="tpl"><section class="late-section"><p>Content loaded.</p>${btn("confirm-btn", r.ctx.t("Confirm"), ' data-k="confirm"')}<p class="result" data-k="result" role="status"></p></section></template>`,
    `setTimeout(function(){var t=document.querySelector('[data-k=tpl]'),s=document.querySelector('[data-k=slot]');s.appendChild(t.content.cloneNode(true));document.querySelector('[data-k=loading]').hidden=true;
document.querySelector('[data-k=confirm]').addEventListener('click',function(){wagPost('/flaky/api/event',{name:'delayed-confirm',value:'1'},function(){document.querySelector('[data-k=result]').textContent='Confirmed'})})},1200);`),

  modal: (r) => page(r, "Modal", `<h1>Account</h1>${btn("open-modal", r.ctx.t("Delete account"), ' data-k="open"')}
<div id="confirm-dialog" class="modal" role="dialog" aria-modal="true" aria-label="Confirm deletion" data-k="dialog" hidden style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:50;align-items:center;justify-content:center"><div style="background:#fff;padding:24px"><p>Are you sure you want to delete your account?</p>${btn("modal-confirm", r.ctx.t("Confirm delete"), ' data-k="yes"')} ${btn("modal-cancel", r.ctx.t("Cancel"), ' data-k="no"')}</div></div>
<div id="toast" class="toast" role="status" data-k="toast" hidden>Account deleted</div>`,
    `var d=document.querySelector('[data-k=dialog]');function show(v){d.hidden=!v;d.style.display=v?'flex':'none'}
document.querySelector('[data-k=open]').addEventListener('click',function(){setTimeout(function(){show(true)},300)});
document.querySelector('[data-k=no]').addEventListener('click',function(){wagPost('/flaky/api/event',{name:'modal-cancel',value:'1'});show(false)});
document.querySelector('[data-k=yes]').addEventListener('click',function(){wagPost('/flaky/api/event',{name:'modal-confirm',value:'1'},function(){show(false);var t=document.querySelector('[data-k=toast]');t.hidden=false;setTimeout(function(){t.hidden=true},3000)})});`),

  toast: (r) => page(r, "Toasts", `<h1>Inbox</h1><p class="msg" id="msg">Message: Welcome aboard</p>${btn("archive-btn", r.ctx.t("Archive"), ' data-k="archive"')}
<div id="toast" class="toast" role="status" data-k="toast" hidden style="position:fixed;bottom:20px;left:20px;background:#333;color:#fff;padding:10px"><span class="toast-text" data-k="ttext">Message archived</span> ${btn("toast-undo", r.ctx.t("Undo"), ' data-k="undo"')}</div>`,
    `var t=document.querySelector('[data-k=toast]'),tm;document.querySelector('[data-k=archive]').addEventListener('click',function(){wagPost('/flaky/api/event',{name:'archive',value:'1'},function(){document.querySelector('[data-k=ttext]').textContent='Message archived';t.hidden=false;clearTimeout(tm);tm=setTimeout(function(){t.hidden=true},6000)})});
document.querySelector('[data-k=undo]').addEventListener('click',function(){wagPost('/flaky/api/event',{name:'undo',value:'1'},function(){document.querySelector('[data-k=ttext]').textContent='Restored';tm=setTimeout(function(){t.hidden=true},1500)})});`),

  lazy: (r) => page(r, "Lazy list", `<h1>Items</h1><p class="note" id="selected-note" role="status" data-k="note">Nothing selected</p><ul class="plain" id="lazy-list" data-k="list"></ul><div style="height:500px" aria-hidden="true"></div>
<template data-k="tpl"><li class="lz-item" style="height:48px"><span class="lz-label"></span> <button class="btn lz-select" type="button">${esc(r.ctx.t("Select"))}</button></li></template>`,
    `var n=0,list=document.querySelector('[data-k=list]'),tpl=document.querySelector('[data-k=tpl]');
function more(){for(var i=0;i<10&&n<30;i++){n++;var li=tpl.content.cloneNode(true).firstElementChild;li.setAttribute('data-item',n);li.querySelector('span').textContent='Item '+n;var b=li.querySelector('button');b.setAttribute('aria-label','Select Item '+n);(function(k){b.addEventListener('click',function(){wagPost('/flaky/api/event',{name:'select',value:'item-'+k},function(){document.querySelector('[data-k=note]').textContent='Selected item-'+k})})})(n);list.appendChild(li)}}
more();window.addEventListener('scroll',function(){if(window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-150)more()});`),

  iframe: (r) => page(r, "Embedded form", `<h1>Newsletter</h1><p>Sign up using the embedded form below.</p><iframe id="sub-frame" class="sub-frame" title="Newsletter signup" src="/flaky/frame" width="420" height="220"></iframe>`),

  shadow: (r) => page(r, "Shadow widget", `<h1>Checkout promo</h1><promo-card id="promo"></promo-card>
<template data-k="tpl"><div class="promo-box"><label for="coupon-input">Coupon code</label><input id="coupon-input" class="coupon-input" type="text" autocomplete="off"> <button class="btn apply-btn" id="apply-coupon" type="button" data-k="apply">${esc(r.ctx.t("Apply coupon"))}</button><p class="coupon-status" role="status" data-k="status"></p></div></template>`,
    `customElements.define('promo-card',class extends HTMLElement{connectedCallback(){var r=this.attachShadow({mode:'open'});r.appendChild(document.querySelector('[data-k=tpl]').content.cloneNode(true));var inp=r.querySelector('input'),st=r.querySelector('[data-k=status]');r.querySelector('[data-k=apply]').addEventListener('click',function(){wagPost('/flaky/api/coupon',{code:inp.value},function(t){st.textContent=JSON.parse(t).ok?'Coupon applied':'Invalid code'})})}});`),
};

function frame(r: Req): Res {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Signup frame</title></head><body><form id="sub-form" class="sub-form"><label for="sub-email">Email</label> <input id="sub-email" class="sub-email" name="email" type="text" autocomplete="off"> <button class="btn sub-btn" id="sub-btn" type="submit">${esc(r.ctx.t("Subscribe"))}</button></form><p id="sub-status" class="sub-status" role="status" data-k="status"></p>
<script>${POST_JS}document.querySelector('form').addEventListener('submit',function(e){e.preventDefault();var v=document.querySelector('[name=email]').value;wagPost('/flaky/api/event',{name:'subscribe',value:v},function(){document.querySelector('[data-k=status]').textContent='Subscribed '+v})});</script></body></html>`;
  return { html, noOverlay: true };
}

export const flaky: Handler = (r) => {
  const { path, method } = r;
  if (method === "GET") {
    if (path === "/flaky/" || path === "/flaky") return page(r, "Flaky site", `<h1>Flaky site</h1><ul>${Object.keys(pages).map((k) => `<li><a href="/flaky/${k}">${k}</a></li>`).join("")}</ul>`);
    if (path === "/flaky/frame") return frame(r);
    const m = path.match(/^\/flaky\/(\w+)$/);
    if (m && pages[m[1]]) return pages[m[1]](r);
  } else if (method === "POST") {
    if (path === "/flaky/api/event") {
      r.st.flaky.events.push({ name: r.body.get("name") ?? "", value: r.body.get("value") ?? "" });
      return { json: { ok: true } };
    }
    if (path === "/flaky/api/coupon") {
      const ok = r.body.get("code") === "SAVE10";
      if (ok) r.st.flaky.events.push({ name: "coupon-applied", value: "SAVE10" });
      return { json: { ok } };
    }
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const T = (id: string, path: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"]): TaskDef =>
  ({ id, site: "flaky", instruction, difficulty, maxSteps, startPath: path, verify });
const names = (s: Parameters<TaskDef["verify"]>[0]) => s.flaky.events.map((e) => e.name);

export const flakyTasks: TaskDef[] = [
  T("flaky-1", "/flaky/delayed", "The page loads its content slowly. Wait for the Confirm button to appear and click it.", "easy", 6, (s) => names(s).includes("delayed-confirm")),
  T("flaky-2", "/flaky/modal", "Delete the account: open the delete dialog and confirm the deletion.", "easy", 6, (s) => names(s).includes("modal-confirm")),
  T("flaky-3", "/flaky/toast", "Archive the message, then undo the archive using the Undo button on the notification before it disappears.", "medium", 8, (s) => JSON.stringify(names(s).filter((n) => n === "archive" || n === "undo")) === '["archive","undo"]'),
  T("flaky-4", "/flaky/lazy", "The list loads more items as you scroll. Find Item 25 and select it.", "medium", 14, (s) => s.flaky.events.length === 1 && s.flaky.events[0].name === "select" && s.flaky.events[0].value === "item-25"),
  T("flaky-5", "/flaky/iframe", "Subscribe ada@example.com using the newsletter form embedded in the page.", "hard", 8, (s) => s.flaky.events.some((e) => e.name === "subscribe" && e.value === "ada@example.com")),
  T("flaky-6", "/flaky/shadow", "Apply the coupon code SAVE10 in the promo widget.", "hard", 8, (s) => s.flaky.events.some((e) => e.name === "coupon-applied" && e.value === "SAVE10")),
];
