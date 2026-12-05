import type { PerturbationConfig } from "@wag/shared";

export interface Product { sku: string; name: string; category: string; price: number }
export const PRODUCTS: Product[] = [
  { sku: "p1", name: "Trail Backpack", category: "outdoor", price: 59 },
  { sku: "p2", name: "Camp Stove", category: "outdoor", price: 45 },
  { sku: "p3", name: "Wool Socks", category: "apparel", price: 12 },
  { sku: "p4", name: "Rain Jacket", category: "apparel", price: 89 },
  { sku: "p5", name: "Desk Lamp", category: "home", price: 30 },
  { sku: "p6", name: "Coffee Mug", category: "home", price: 9 },
  { sku: "p7", name: "Water Bottle", category: "outdoor", price: 18 },
  { sku: "p8", name: "Running Shoes", category: "apparel", price: 75 },
];

export interface Order {
  id: string;
  items: Record<string, number>;
  name: string; street: string; city: string; zip: string; shipping: string;
  total: number;
}

export interface Invoice { id: string; customer: string; amount: number; status: "paid" | "pending" | "overdue"; due: string }
const CUSTOMERS = ["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark", "Wayne", "Wonka"];
const STATUSES: Invoice["status"][] = ["paid", "pending", "overdue"];
export const INVOICES: Invoice[] = Array.from({ length: 24 }, (_, k) => {
  const i = k + 1;
  const d = new Date(Date.UTC(2025, 0, 5 + ((i * 11) % 24) * 3));
  return {
    id: `INV-${1000 + i}`,
    customer: CUSTOMERS[(i * 3) % 8],
    amount: 100 + ((i * 137) % 900),
    status: i === 14 ? "overdue" : STATUSES[(i * 5 + Math.floor(i / 4)) % 3],
    due: d.toISOString().slice(0, 10),
  };
});

export interface PortalUser { pw: string; role: "admin" | "member" | "viewer"; display: string; email: string; active: boolean; digest: boolean }
export interface Ticket {
  id: string; subject: string; category: string; priority: string; description: string;
  attachments: string[]; status: "open" | "closed"; replies: { from: string; text: string }[];
}

export interface State {
  cfg: PerturbationConfig;
  reqCount: number;
  shop: { cart: Record<string, number>; orders: Order[] };
  forms: {
    draft: Record<string, string>;
    submissions: Record<string, string | boolean>[];
    feedback: { rating: string; comment: string; contact: boolean; phone: string }[];
  };
  dashboard: { exports: { status: string; q: string; sort: string; dir: string; rows: number }[]; flagged: string[] };
  portal: {
    users: Record<string, PortalUser>;
    sessions: Record<string, string>;
    loginLog: string[];
    invites: { email: string; role: string }[];
    accessRequests: { user: string; reason: string }[];
    sidCounter: number;
  };
  flaky: { events: { name: string; value: string }[] };
  support: { tickets: Ticket[] };
}

export function freshState(cfg: PerturbationConfig): State {
  return {
    cfg,
    reqCount: 0,
    shop: { cart: {}, orders: [] },
    forms: { draft: {}, submissions: [], feedback: [] },
    dashboard: { exports: [], flagged: [] },
    portal: {
      users: {
        alice: { pw: "alicepw", role: "admin", display: "Alice Admin", email: "alice@corp.example", active: true, digest: false },
        bob: { pw: "bobpw", role: "member", display: "Bob Member", email: "bob@corp.example", active: true, digest: false },
        carol: { pw: "carolpw", role: "viewer", display: "Carol Viewer", email: "carol@corp.example", active: true, digest: false },
      },
      sessions: {}, loginLog: [], invites: [], accessRequests: [], sidCounter: 0,
    },
    flaky: { events: [] },
    support: {
      tickets: [
        { id: "T-1001", subject: "Login broken", category: "software", priority: "normal", description: "I cannot log in since this morning.", attachments: [], status: "open", replies: [{ from: "customer", text: "I cannot log in since this morning." }] },
        { id: "T-1002", subject: "Billing question", category: "billing", priority: "normal", description: "Why was I charged twice this month?", attachments: [], status: "open", replies: [{ from: "customer", text: "Why was I charged twice this month?" }] },
        { id: "T-1003", subject: "Dark mode request", category: "feature", priority: "low", description: "Please add a dark mode to the app.", attachments: [], status: "closed", replies: [{ from: "customer", text: "Please add a dark mode to the app." }, { from: "agent", text: "Thanks, we have logged this." }] },
      ],
    },
  };
}
