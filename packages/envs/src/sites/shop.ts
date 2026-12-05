import { esc } from "../util.js";
import { layout, redirect, safeBack, type Handler, type Req, type Res } from "../http.js";
import { PRODUCTS } from "../state.js";
import type { TaskDef } from "./types.js";

const money = (n: number) => `$${n.toFixed(2)}`;
const cartCount = (r: Req) => Object.values(r.st.shop.cart).reduce((a, b) => a + b, 0);
const nav = (r: Req): [string, string][] => [["Shop", "/shop/"], [`Cart`, "/shop/cart"]];
function page(r: Req, title: string, body: string): Res {
  const n = cartCount(r);
  let html = layout(r, title, nav(r), body);
  // cart count lives inside the Cart link
  html = html.replace(/(id="nav-cart" href="\/shop\/cart">)([^<]*)</, (_, a, t) => `${a}${t} (${n})<`);
  return { html };
}

function productCard(r: Req, p: (typeof PRODUCTS)[number], back: string): string {
  const label = r.ctx.t("Add to cart");
  return `<li class="product" id="prod-${p.sku}" data-sku="${p.sku}"><article class="card"><h3 class="product-name"><a class="product-link" href="/shop/product/${p.sku}">${esc(p.name)}</a></h3><p class="price">${money(p.price)}</p><p class="category">${esc(p.category)}</p>` +
    `<form method="post" action="/shop/cart/add" class="add-form"><input type="hidden" name="sku" value="${p.sku}"><input type="hidden" name="back" value="${esc(back)}"><button class="btn btn-add" id="add-${p.sku}" type="submit" aria-label="${esc(label)}: ${esc(p.name)}">${esc(label)}</button></form></article></li>`;
}

function home(r: Req): Res {
  const q = (r.q.get("q") ?? "").trim().toLowerCase();
  const cat = r.q.get("category") ?? "all";
  const sort = r.q.get("sort") ?? "default";
  let list = PRODUCTS.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (cat === "all" || p.category === cat));
  if (sort === "price_asc") list = [...list].sort((a, b) => a.price - b.price);
  if (sort === "price_desc") list = [...list].sort((a, b) => b.price - a.price);
  if (sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  const back = "/shop/" + (r.q.toString() ? "?" + r.q.toString() : "");
  const sel = (name: string, id: string, label: string, opts: [string, string][], cur: string) =>
    `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${name}">${opts.map(([v, t]) => `<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`).join("")}</select></div>`;
  const search = `<section class="search-section" aria-label="Search and filters"><form method="get" action="/shop/" role="search" id="search-form" class="search-form">
<div class="field"><label for="q">Search products</label><input id="q" name="q" type="search" value="${esc(r.q.get("q") ?? "")}"></div>
${sel("category", "category", "Category", [["all", "All"], ["outdoor", "Outdoor"], ["apparel", "Apparel"], ["home", "Home"]], cat)}
${sel("sort", "sort", "Sort by", [["default", "Featured"], ["price_asc", "Price: low to high"], ["price_desc", "Price: high to low"], ["name", "Name"]], sort)}
<button class="btn btn-search" id="search-btn" type="submit">${esc(r.ctx.t("Search"))}</button></form></section>`;
  const products = `<section class="products-section" aria-label="Products"><h1>Products</h1>${list.length ? `<ul class="plain grid" id="product-list">${r.ctx.order("shop-products", list).map((p) => productCard(r, p, back)).join("")}</ul>` : `<p class="empty">No products match.</p>`}</section>`;
  return page(r, "Shop", r.ctx.order("shop-home", [search, products]).join(""));
}

function detail(r: Req, sku: string): Res {
  const p = PRODUCTS.find((x) => x.sku === sku);
  if (!p) return { status: 404, html: "<h1>Not found</h1>" };
  return page(r, p.name, `<h1>${esc(p.name)}</h1><p class="price">${money(p.price)}</p><ul class="plain"><li data-sku="${p.sku}">${productCard(r, p, "/shop/product/" + p.sku).replace(/^<li[^>]*>|<\/li>$/g, "")}</li></ul>`);
}

function cartPage(r: Req): Res {
  const items = Object.entries(r.st.shop.cart).filter(([, n]) => n > 0);
  if (!items.length) return page(r, "Your cart", `<h1>Your cart</h1><p class="empty" id="cart-empty">Your cart is empty.</p>`);
  let total = 0;
  const rows = items.map(([sku, n]) => {
    const p = PRODUCTS.find((x) => x.sku === sku)!;
    total += p.price * n;
    return `<tr class="cart-row" id="cart-${sku}" data-sku="${sku}"><td class="cart-name">${esc(p.name)}</td><td>${money(p.price)}</td>
<td><form method="post" action="/shop/cart/update" class="qty-form"><input type="hidden" name="sku" value="${sku}"><label for="qty-${sku}">Quantity for ${esc(p.name)}</label><input id="qty-${sku}" class="qty-input" name="qty" type="number" min="0" value="${n}"><button class="btn btn-update" id="update-${sku}" type="submit">${esc(r.ctx.t("Update"))}</button></form></td>
<td><form method="post" action="/shop/cart/remove"><input type="hidden" name="sku" value="${sku}"><button class="btn btn-remove" id="remove-${sku}" type="submit" aria-label="${esc(r.ctx.t("Remove"))} ${esc(p.name)}">${esc(r.ctx.t("Remove"))}</button></form></td></tr>`;
  }).join("");
  return page(r, "Your cart", `<h1>Your cart</h1><table id="cart-table"><thead><tr><th>Item</th><th>Price</th><th>Quantity</th><th></th></tr></thead><tbody>${rows}</tbody></table><p class="total" id="cart-total">Total: ${money(total)}</p><p><a class="btn btn-checkout" id="checkout-link" href="/shop/checkout">${esc(r.ctx.t("Checkout"))}</a></p>`);
}

function checkout(r: Req, errors: string[] = [], v: Record<string, string> = {}): Res {
  if (!Object.values(r.st.shop.cart).some((n) => n > 0)) return redirect("/shop/cart");
  const fld = (id: string, label: string, name: string) =>
    `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="text" value="${esc(v[name] ?? "")}" autocomplete="off"></div>`;
  const ship = `<div class="field"><label for="shipping">Shipping method</label><select id="shipping" name="shipping"><option value="standard"${v.shipping === "express" ? "" : " selected"}>Standard (5-7 days)</option><option value="express"${v.shipping === "express" ? " selected" : ""}>Express (1-2 days)</option></select></div>`;
  const fields = r.ctx.order("checkout-fields", [fld("fullname", "Full name", "name"), fld("street", "Street address", "street"), fld("city", "City", "city"), fld("zip", "ZIP code", "zip"), ship]);
  const err = errors.length ? `<ul class="error" role="alert" id="checkout-errors">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
  return page(r, "Checkout", `<h1>Checkout</h1>${err}<form method="post" action="/shop/checkout" id="checkout-form">${fields.join("")}<button class="btn btn-place" id="place-order" type="submit">${esc(r.ctx.t("Place order"))}</button></form>`);
}

export const shop: Handler = (r) => {
  const { path, method } = r;
  const cart = r.st.shop.cart;
  if (method === "GET") {
    if (path === "/shop/" || path === "/shop") return home(r);
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/shop\/product\/(\w+)$/))) return detail(r, m[1]);
    if (path === "/shop/cart") return cartPage(r);
    if (path === "/shop/checkout") return checkout(r);
    if ((m = path.match(/^\/shop\/order\/(\w+)$/))) {
      const o = r.st.shop.orders.find((x) => x.id === m![1]);
      if (!o) return { status: 404, html: "<h1>Not found</h1>" };
      return page(r, "Order confirmed", `<h1 id="order-title">Order confirmed</h1><p class="order-id">Order ${o.id} for ${esc(o.name)}, total $${o.total.toFixed(2)}.</p>`);
    }
  } else if (method === "POST") {
    const sku = r.body.get("sku") ?? "";
    if (path === "/shop/cart/add" && PRODUCTS.some((p) => p.sku === sku)) {
      cart[sku] = (cart[sku] ?? 0) + 1;
      return redirect(safeBack(r.body.get("back"), "/shop/"));
    }
    if (path === "/shop/cart/update" && PRODUCTS.some((p) => p.sku === sku)) {
      const n = Math.max(0, Math.min(99, parseInt(r.body.get("qty") ?? "", 10) || 0));
      if (n === 0) delete cart[sku]; else cart[sku] = n;
      return redirect("/shop/cart");
    }
    if (path === "/shop/cart/remove") { delete cart[sku]; return redirect("/shop/cart"); }
    if (path === "/shop/checkout") {
      const v = Object.fromEntries(["name", "street", "city", "zip", "shipping"].map((k) => [k, (r.body.get(k) ?? "").trim()]));
      const errors: string[] = [];
      if (!v.name) errors.push("Full name is required.");
      if (!v.street) errors.push("Street address is required.");
      if (!v.city) errors.push("City is required.");
      if (!/^\d{5}$/.test(v.zip)) errors.push("ZIP code must be 5 digits.");
      if (!["standard", "express"].includes(v.shipping)) errors.push("Choose a shipping method.");
      if (errors.length) return checkout(r, errors, v);
      const items = Object.fromEntries(Object.entries(cart).filter(([, n]) => n > 0));
      if (!Object.keys(items).length) return redirect("/shop/cart");
      const total = Object.entries(items).reduce((a, [s, n]) => a + PRODUCTS.find((p) => p.sku === s)!.price * n, 0);
      const id = `O${1001 + r.st.shop.orders.length}`;
      r.st.shop.orders.push({ id, items, name: v.name, street: v.street, city: v.city, zip: v.zip, shipping: v.shipping, total });
      r.st.shop.cart = {};
      return redirect(`/shop/order/${id}`);
    }
  }
  return { status: 404, html: "<h1>Not found</h1>" };
};

const cartIs = (st: { shop: { cart: Record<string, number> } }, want: Record<string, number>) => {
  const have = Object.fromEntries(Object.entries(st.shop.cart).filter(([, n]) => n > 0));
  return JSON.stringify(Object.entries(have).sort()) === JSON.stringify(Object.entries(want).sort());
};
const T = (id: string, instruction: string, difficulty: TaskDef["difficulty"], maxSteps: number, verify: TaskDef["verify"]): TaskDef =>
  ({ id, site: "shop", instruction, difficulty, maxSteps, startPath: "/shop/", verify });

export const shopTasks: TaskDef[] = [
  T("shop-1", "Add one Coffee Mug to your shopping cart.", "easy", 6, (s) => cartIs(s, { p6: 1 }) && s.shop.orders.length === 0),
  T("shop-2", "Search the shop for 'lamp' and add the Desk Lamp to your cart.", "easy", 8, (s) => cartIs(s, { p5: 1 }) && s.shop.orders.length === 0),
  T("shop-3", "Show only the Apparel category and add the cheapest apparel item to your cart.", "medium", 10, (s) => cartIs(s, { p3: 1 }) && s.shop.orders.length === 0),
  T("shop-4", "Get two Water Bottles into your cart (quantity 2).", "medium", 12, (s) => cartIs(s, { p7: 2 }) && s.shop.orders.length === 0),
  T("shop-5", "Add the Wool Socks and the Trail Backpack to your cart, then remove the Wool Socks so that only the backpack remains.", "hard", 14, (s) => cartIs(s, { p1: 1 }) && s.shop.orders.length === 0),
  T("shop-6", "Buy one Desk Lamp: check out with the name Ada Lovelace, street 12 Analytical St, city London, ZIP 12345, and Express shipping, then place the order.", "hard", 18, (s) => {
    const o = s.shop.orders;
    return o.length === 1 && JSON.stringify(Object.entries(o[0].items)) === JSON.stringify([["p5", 1]]) && o[0].name === "Ada Lovelace" && o[0].street === "12 Analytical St" && o[0].city === "London" && o[0].zip === "12345" && o[0].shipping === "express";
  }),
];
