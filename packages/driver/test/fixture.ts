import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const ROUTES: Record<string, (q: URLSearchParams) => string> = {
  "/basic": () => page("Basic", `
    <h1>Fixture shop</h1>
    <button id="inc" onclick="document.getElementById('count').textContent=String(+document.getElementById('count').textContent+1)">Increment</button>
    <span id="count">0</span>
    <p>Price: <b id="price">$1,234.50</b></p>
    <form action="/submitted" method="get">
      <label for="q">Search</label><input id="q" name="q" type="text" placeholder="Search products">
      <label><input type="checkbox" id="agree" name="agree"> I agree</label>
      <label for="size">Size</label>
      <select id="size" name="size"><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></select>
      <button type="submit">Go</button>
    </form>
    <button disabled>Disabled one</button>
    <a href="/second">Second page</a>
    <ul><li>Apple</li><li>Banana</li><li>Cherry</li></ul>
    <button id="add" onclick="const b=document.createElement('button');b.textContent='Extra';document.body.appendChild(b)">Add extra</button>
    <script>console.error('fixture-console-error'); fetch('/api/ping');</script>`),
  "/second": () => page("Second", `<h1>Second</h1><button>Back-ish</button>`),
  "/submitted": (q) => page("Submitted", `<h1>Submitted</h1><p id="out">q=${q.get("q") ?? ""};agree=${q.get("agree") ?? ""};size=${q.get("size") ?? ""}</p>`),
  "/api/ping": () => "pong",
  "/occlusion": () => page("Occlusion", `
    <button id="target" onclick="document.title='target-clicked'">Buy now</button>
    <div id="overlay" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10">
      <div style="background:#fff;margin:100px auto;width:400px;padding:20px">We use cookies
        <button id="accept" onclick="document.getElementById('overlay').remove()">Accept all</button>
      </div>
    </div>`),
  "/iframe": () => page("Iframe parent", `
    <button id="outer">Outer button</button>
    <iframe id="fr" src="/frame" style="margin-top:120px;margin-left:50px;width:400px;height:200px;border:2px solid black"></iframe>`),
  "/frame": () => page("Frame", `
    <button id="inner" onclick="this.textContent='Inner clicked'">Inner button</button>`),
  "/shadow": () => page("Shadow", `
    <my-widget></my-widget>
    <script>
      class W extends HTMLElement { constructor(){ super(); const r=this.attachShadow({mode:'open'});
        r.innerHTML='<input aria-label="Shadow input"><button id="sb">Shadow button</button><span id="out"></span>';
        r.getElementById('sb').addEventListener('click',()=>{r.getElementById('out').textContent='shadow-clicked'});
      } }
      customElements.define('my-widget', W);
    </script>`),
  "/stale": () => page("Stale", `
    <div id="host"><button id="swap" onclick="const h=document.getElementById('host');h.innerHTML='';const b=document.createElement('button');b.id='swap';b.textContent='Swap';b.onclick=()=>{};h.appendChild(b)">Swap</button></div>`),
  "/scroll": () => page("Scroll", `<div style="height:3000px">tall</div><button id="bottom" onclick="document.title='bottom-clicked'">Bottom button</button>`),
};

export interface Fixture { url: string; close(): Promise<void> }

export async function startFixture(): Promise<Fixture> {
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const r = ROUTES[u.pathname];
    if (!r) { res.writeHead(404, { "content-type": "text/plain" }); res.end("nope"); return; }
    res.writeHead(200, { "content-type": u.pathname.startsWith("/api") ? "text/plain" : "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(r(u.searchParams));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((ok) => server.close(() => ok())) };
}
