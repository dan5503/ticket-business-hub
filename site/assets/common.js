// Shared helpers used by every page.
// Refuse to run inside someone else's frame (clickjacking protection).
if (window.top !== window.self) { document.documentElement.replaceChildren(); throw new Error("framed"); }
const cfg = window.HUB_CONFIG;

export const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
export const CONFIG = cfg;

/* ---------- tiny safe DOM builder (never uses innerHTML with data) ---------- */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- SVG builder ---------- */
const SVGNS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

/* ---------- formatting ---------- */
const money0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const money2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-US");
export const fmtMoney = (v, cents = false) => (v == null || isNaN(v) ? "—" : (cents ? money2 : money0).format(v));
export const fmtMoneyShort = (v) => {
  if (v == null || isNaN(v)) return "—";
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k`;
  return `${sign}$${Math.round(a)}`;
};
export const fmtInt = (v) => (v == null || isNaN(v) ? "—" : int.format(Math.round(v)));
export const fmtPct = (v, d = 1) => (v == null || !isFinite(v) ? "—" : `${v.toFixed(d)}%`);
export function fmtDate(iso) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
export function fmtDateTime(iso, fallbackDate) {
  if (!iso) return fallbackDate ? fmtDate(fallbackDate) : "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
export function monthLabel(key, long = false) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", long ? { month: "long", year: "numeric" } : { month: "short", year: "2-digit" });
}
export const signClass = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ---------- toasts ---------- */
export function toast(msg, kind = "") {
  let box = $("#toasts");
  if (!box) { box = h("div", { id: "toasts", role: "status", "aria-live": "polite" }); document.body.append(box); }
  const t = h("div", { class: `toast ${kind}`, text: msg });
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

export function niceError(err) {
  const m = (err && (err.message || err.error_description || String(err))) || "Something went wrong";
  if (/Invalid login credentials/i.test(m)) return "Wrong email or password.";
  if (/Email not confirmed/i.test(m)) return "Please confirm your email first (check your inbox).";
  if (/Sign-ups are closed|Database error saving new user/i.test(m)) return "This hub is private. Sign-ups are closed.";
  if (/rate limit/i.test(m)) return "Too many attempts. Please wait a minute and try again.";
  return m;
}

/* ---------- auth ---------- */
export async function requireSession() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { location.replace("index.html"); throw new Error("redirect"); }
  sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_OUT") location.replace("index.html"); });
  return data.session;
}

// Sign out automatically after 30 minutes without activity.
export function startIdleTimer(minutes = 30) {
  let t;
  const reset = () => { clearTimeout(t); t = setTimeout(async () => { await sb.auth.signOut(); location.replace("index.html?idle=1"); }, minutes * 60000); };
  ["mousemove", "keydown", "click", "touchstart", "scroll"].forEach((e) => addEventListener(e, reset, { passive: true }));
  reset();
}

/* ---------- data ---------- */
// Supabase returns max 1000 rows per request. We page in parallel (several pages at once) instead of one by one.
// Big sales tables (yours and PLT) are also kept on this device: the first load saves them, and after that
// only rows added or changed since last time are downloaded. If rows were removed, it quietly reloads in full.
const INCREMENTAL = new Set(["sales", "plt_sales_clean"]);
const mem = new Map();

async function countRows(table) {
  const { count, error } = await sb.from(table).select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}
async function pagesParallel(table, columns, order, total, filter) {
  const pages = Math.max(1, Math.ceil(total / 1000)), out = new Array(pages);
  let next = 0;
  async function worker() {
    while (next < pages) {
      const i = next++;
      let q = sb.from(table).select(columns);
      if (filter) q = filter(q);
      const { data, error } = await q.order(order, { ascending: true }).order("id").range(i * 1000, i * 1000 + 999);
      if (error) throw error;
      out[i] = data;
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, pages) }, worker));
  const rows = out.flat();
  // rows may have been added while paging: pick up any stragglers past the counted end
  if (out[pages - 1]?.length === 1000) {
    for (let from = pages * 1000; ; from += 1000) {
      let q = sb.from(table).select(columns); if (filter) q = filter(q);
      const { data, error } = await q.order(order, { ascending: true }).order("id").range(from, from + 999);
      if (error) throw error;
      rows.push(...data); if (data.length < 1000) break;
    }
  }
  return rows;
}
async function pagesSequential(table, columns, order) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(columns).order(order, { ascending: true }).order("id").range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

// tiny IndexedDB wrapper (falls back to memory only if the browser blocks it)
let dbp = null;
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open("hub-cache", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("t");
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}
async function idbGet(k) {
  const db = await idb(); if (!db) return null;
  return new Promise((res) => { try { const r = db.transaction("t").objectStore("t").get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); } catch { res(null); } });
}
async function idbPut(k, v) {
  const db = await idb(); if (!db) return;
  try { db.transaction("t", "readwrite").objectStore("t").put(v, k); } catch { /* storage full or blocked: memory cache still works */ }
}
export async function clearDataCache() {
  mem.clear();
  const db = await idb(); if (!db) return;
  try { db.transaction("t", "readwrite").objectStore("t").clear(); } catch { /* ignore */ }
}

const cmp = (order) => (a, b) => {
  const x = a[order], y = b[order];
  if (x !== y) return x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

// Short memory so pages opened one after another don't download the same thing twice.
const memo = new Map();
const MEMO_MS = 60 * 1000;
export function forgetRecent() { memo.clear(); mem.forEach((c) => (c.checked = 0)); }

export async function fetchAll(table, columns, order = "created_at") {
  const mk = `${table}|${columns}|${order}`, hit = memo.get(mk);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.p.then((r) => r.slice()); // a copy, so one page sorting it can't affect another
  const p = fetchAllNow(table, columns, order);
  memo.set(mk, { p, at: Date.now() });
  p.catch(() => memo.delete(mk));
  return p.then((r) => r.slice());
}

async function fetchAllNow(table, columns, order) {
  if (!INCREMENTAL.has(table)) {
    // One request gets the first 1000 rows AND the total, so views are only computed once for small results;
    // any further pages are then fetched in parallel.
    try {
      const { data, count, error } = await sb.from(table).select(columns, { count: "exact" }).order(order, { ascending: true }).order("id").range(0, 999);
      if (error) throw error;
      if (data.length < 1000 || (count != null && count <= 1000)) return data;
      const pages = Math.ceil((count || 0) / 1000), out = [data];
      let next = 1;
      async function worker() {
        while (next < pages) {
          const i = next++;
          const r = await sb.from(table).select(columns).order(order, { ascending: true }).order("id").range(i * 1000, i * 1000 + 999);
          if (r.error) throw r.error;
          out[i] = r.data;
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, pages - 1) }, worker));
      return out.flat();
    } catch { return pagesSequential(table, columns, order); }
  }
  const cols = [...new Set([...columns.split(","), "id", "updated_at"])].join(",");
  const { data: sess } = await sb.auth.getSession();
  const key = `${sess?.session?.user?.id || "anon"}|${table}|${cols}|${order}`;
  let c = mem.get(key) || (await idbGet(key));
  try {
    if (c?.rows?.length) {
      const since = c.max;
      const [total, changed] = await Promise.all([
        countRows(table),
        pagesParallel(table, cols, "updated_at", 1000, (q) => q.gt("updated_at", since)),
      ]);
      if (changed.length) {
        const byId = new Map(c.rows.map((r) => [r.id, r]));
        changed.forEach((r) => byId.set(r.id, r));
        c = { rows: [...byId.values()].sort(cmp(order)), max: changed.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), since) };
      }
      if (c.rows.length === total) {
        mem.set(key, c);
        if (changed.length) idbPut(key, c);
        return c.rows;
      }
      // rows were removed somewhere: fall through to a full reload
    }
    const total = await countRows(table);
    const rows = await pagesParallel(table, cols, order, total);
    c = { rows, max: rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), "") };
    mem.set(key, c); idbPut(key, c);
    return rows;
  } catch (e) {
    if (c?.rows) return c.rows; // offline or hiccup: show what we have
    throw e;
  }
}

// Same sale tiers as the Discord sales notifier (by ROI %)
const TIERS = [[50, "massive", "🚀", "Massive"], [30, "fantastic", "💎", "Fantastic"], [20, "profitable", "✅", "Profitable"], [10, "ehh", "😐", "Ehh"], [0, "even", "➖", "Break even"]];
export function roiTier(roi) {
  if (roi == null || isNaN(roi)) return { k: "na", emoji: "", label: "" };
  if (roi < 0) return { k: "loss", emoji: "📉", label: "Loss" };
  const t = TIERS.find(([min]) => roi >= min);
  return { k: t[1], emoji: t[2], label: t[3] };
}
// was the deal's offer really seen? Ticketmaster's seat map is checked each morning; "gone" can also be the user's own call
export const loadDealChecks = () => sb.from("deal_checks").select("email_id,status,note,by_user,checked_at").then((r) => new Map((r.data || []).map((c) => [String(c.email_id), c])), () => new Map());
export const dealSeen = (c) => c?.status === "live" && Date.now() - Date.parse(c.checked_at) < 36 * 3600000;
// opens the page an email landed on, with that exact email at the top
export const emailLink = (e) => (e.kind === "deal" ? "#deals/email/" : e.kind === "signup" ? "#signups/item/" : "#presales/item/") + e.id;
/* ---------- orders bought with a free gift card: counted at the regular ticket price, with the real numbers kept in r.real and the extra in r.gift ---------- */
let giftsP = null, giftsAt = 0;
export const orderKey = (o) => String(o || "").replace(/[\s#]/g, "").toUpperCase();
export function loadGifts(fresh) {
  if (fresh || !giftsP || Date.now() - giftsAt > 60000) {
    giftsAt = Date.now();
    giftsP = sb.from("gift_orders").select("order_norm,regular_cost").then(({ data, error }) => { if (error) giftsP = null; return new Map((data || []).map((g) => [g.order_norm, Number(g.regular_cost)])); }, () => { giftsP = null; return new Map(); });
  }
  return giftsP;
}
export function giftFix(r, gifts) {
  const per = gifts && gifts.get(orderKey(r.order_number)), q = Number(r.quantity || 0);
  if (!per || !q || r.real) return r;
  const paid = Number(r.total_cost || 0), was = Number(r.profit || 0), cost = Math.round(per * q * 100) / 100, profit = Math.round((was + paid - cost) * 100) / 100, roi = (profit / cost) * 100;
  return { ...r, total_cost: cost, cost_per: per, profit, roi, result: roiTier(roi).label.toUpperCase(), gift: Math.round((was - profit) * 100) / 100, real: { cost: paid, per: paid / q, profit: was } };
}
export const ROI_TIERS = [...TIERS.map(([min, k, e, l], i) => ({ k, emoji: e, label: l, range: i === 0 ? `${min}%+` : `${min}–${TIERS[i - 1][0]}%` })), { k: "loss", emoji: "📉", label: "Loss", range: "below 0" }];

export async function copyText(text, label = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(`${label} ✓`, "ok"); }
  catch { toast("Couldn't copy. Your browser blocked it.", "error"); }
}

export function modal(title, body, actions) {
  const bg = h("div", { class: "modal-bg" });
  const close = () => bg.remove();
  const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": title },
    h("h2", { text: title }), body, h("div", { class: "foot" }, actions(close)));
  bg.append(box);
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  addEventListener("keydown", function esc(e) { if (e.key === "Escape") { close(); removeEventListener("keydown", esc); } });
  document.body.append(bg);
  const first = box.querySelector("input,select,textarea");
  if (first) first.focus();
  return close;
}

/* ---------- seat numbers and purchase info for a sale, from the orders sheet (matched on order number, section and row) ---------- */
let ordersP = null, ordersAt = 0;
export function loadOrders() {
  if (!ordersP || Date.now() - ordersAt > 5 * 60000) {
    ordersAt = Date.now();
    ordersP = fetchAll("order_details", "id,order_number,quantity,total_cost,purchase_date,seats_text,bought_on,card,show_text,full_name", "id").then((rows) => {
      const m = new Map(); rows.forEach((r) => { const k = r.order_number.trim().toUpperCase(); m.set(k, [...(m.get(k) || []), r]); }); return m;
    }).catch(() => { ordersP = null; return new Map(); });
  }
  return ordersP;
}
const bare = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+(?=.)/, "");
export function seatInfo(sale, orders) {
  const list = orders.get(String(sale.order_number || "").trim().toUpperCase());
  if (!list) return null;
  const out = { order: list[0], seats: "", exact: false };
  for (const o of list) for (const line of String(o.seats_text || "").split("\n")) {
    const m = line.match(/^\s*Sec(?:tion)?\.?\s+(.+?)\s*[,•]?\s*Row\s+([A-Za-z0-9-]+?)\s*[,•]?\s*(?:Seats?\s*|\s)(\d[\d\s,–-]*)/i);
    if (!m || bare(m[1]) !== bare(sale.section) || bare(m[2]) !== bare(sale.row_name)) continue;
    const txt = m[3].trim().replace(/\s*[-–]\s*/g, "–").replace(/[,–]$/, ""), r = txt.match(/^(\d+)–(\d+)$/), n = r ? r[2] - r[1] + 1 : txt.split(",").length;
    // sold the whole block = those exact seats; otherwise we only know which block they came out of
    const exact = n === Number(sale.quantity);
    if (!out.seats || (exact && !out.exact)) { out.order = o; out.exact = exact; out.seats = exact ? (n === 1 ? `Seat ${txt}` : `Seats ${txt}`) : `${sale.quantity} of seats ${txt}`; }
  }
  return out;
}
