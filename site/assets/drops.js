// Drops: Lion Checker's live feed, mirrored into the hub by the Chrome extension the moment items appear there.
// Every item type is shown (restocks, general admission, price changes, map updates). On top of that, possible buys are judged
// against your sales and PLT's sales (kept separate) and against what Vivid already has listed.
import { sb, h, fmtMoney, fmtInt } from "./common.js";
import { loadPrefs, savePrefs } from "./layout.js";
import { loadMarket, marketSlot, watchMarket } from "./market.js";

const NY = "America/New_York";
const SITE = { ticketmaster: "Ticketmaster", seatgeek: "SeatGeek", axs: "AXS" };
const CHIP = { restock: "Restock", new_seats: "New seats", new_section: "New section", map_update: "Map update", low_stock: "Low stock", new_load: "New load", price_drop: "Price drop", price_increase: "Price increase", price_mixed: "Price change" };
const REC = "event_id,ts,rec,tags,updated_at", PAGE = 40, MAX = 6000;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem("lcf-" + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("lcf-" + k, JSON.stringify(v)); } catch {} } };
const UI = { tab: "all", q: "", site: "", size: 0, kind: "", layout: store.get("layout", "comfortable"), sound: store.get("sound", "off"), readTs: store.get("read", 0) };
const readOne = new Set();

const keyOf = (x) => `${x.event_id}|${Math.round(x.ts * 1000)}`;
const CA = new Set(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]); // shows in Canada are priced in Canadian dollars
const usd = (c, st) => (CA.has(st) ? "CA" : "") + fmtMoney(c / 100, true);
const stamp = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: NY });
const pct = (v) => (v == null ? "—" : `${Math.round(v)}%`);
const isPrice = (r) => /^price_/.test(r.k);
const todayNY = () => new Date().toLocaleDateString("en-CA", { timeZone: NY });
function ago(ts) {
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 5 ? "just now" : s < 60 ? `${Math.floor(s)}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}
function whenShow(d, t) {
  if (!d) return null;
  const txt = new Date(`${d}T${t || "12:00:00"}`), days = Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${todayNY()}T12:00:00Z`)) / 86400000);
  const day = `${txt.toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric" })} ${txt.getFullYear()}`;
  return [t ? `${day} · ${txt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : day, days === 0 ? "TODAY" : days === 1 ? "TOMORROW" : days > 1 ? `in ${days} days` : "", days === 0 ? "td" : days === 1 ? "tm" : ""];
}
function icon(paths, size = 15) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "lcf-i");
  for (const d of paths) { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}
const PIN = ["M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.800-7 11-7 11z", "M12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z"], CAL = ["M4 6h16v14H4z", "M4 10h16", "M8 3v4", "M16 3v4"],
  MAG = ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4"], HEART = ["M12 20s-8-5-8-11a4.500 4.500 0 0 1 8-2.700A4.500 4.500 0 0 1 20 9c0 6-8 11-8 11z"];

/* ---------- seat maps ---------- */
const evMap = new Map(), bodies = new Map(); // event -> { hash, comps } | null ; hash -> body
let mapWant = new Set(), mapTimer = null;
const mapWait = new Map(); // event -> [callbacks]
function needMap(ev, cb, none) {
  const m = evMap.get(ev);
  if (m && bodies.has(m.hash)) return cb(m, bodies.get(m.hash));
  if (m && !m.hash) return none && none();
  mapWait.set(ev, [...(mapWait.get(ev) || []), [cb, none]]); mapWant.add(ev);
  clearTimeout(mapTimer); mapTimer = setTimeout(loadMaps, 80);
}
// A brand-new drop can reach the page before its map is saved, so anything not found yet is asked for again for about two minutes.
const RETRY = [1500, 3000, 5000, 10000, 20000, 40000, 40000], mapTries = new Map();
async function loadMaps() {
  const evs = [...mapWant].slice(0, 60); evs.forEach((e) => mapWant.delete(e));
  if (!evs.length) return;
  try {
    const { data } = await sb.from("lc_event_map").select("event_id,hash,comps").in("event_id", evs);
    (data || []).forEach((m) => evMap.set(m.event_id, m));
    const hs = [...new Set((data || []).map((m) => m.hash).filter((x) => x && !bodies.has(x)))], parts = [];
    for (let i = 0; i < hs.length; i += 6) parts.push(hs.slice(i, i + 6));
    await Promise.all(parts.map(async (part) => { const r = await sb.from("lc_maps").select("hash,body").in("hash", part); (r.data || []).forEach((b) => bodies.set(b.hash, b.body)); }));
  } catch {}
  for (const ev of evs) {
    const m = evMap.get(ev), body = m && bodies.get(m.hash), w = mapWait.get(ev) || [];
    if (body) w.forEach(([cb]) => cb(m, body));
    else if (m && !m.hash) w.forEach(([, none]) => none && none());
    else {
      const n = mapTries.get(ev) || 0;
      if (n < RETRY.length) { mapTries.set(ev, n + 1); setTimeout(() => { mapWant.add(ev); loadMaps(); }, RETRY[n]); continue; }
      w.forEach(([, none]) => none && none());
    }
    mapWait.delete(ev); mapTries.delete(ev);
  }
  if (mapWant.size) loadMaps();
}
function litIds(x, m, body) {
  const want = new Set(), add = (s) => { if (s) { want.add(String(s).toUpperCase()); const n = body.names && body.names[s]; if (n) want.add(String(n).toUpperCase()); } };
  (x.rec.secs || []).forEach(add); if (x.rec.ga) { add(x.rec.ga.sec); add(x.rec.ga.s); }
  if (m.comps && m.comps.labels) (x.rec.ln || []).forEach((l) => { const c = m.comps.labels[l.raw]; if (c) { want.add(String(c).toUpperCase()); const d = m.comps.comps && m.comps.comps[c]; if (d && d.display) want.add(String(d.display).toUpperCase()); } });
  const ids = new Set(body.sh.filter((s) => s[0] && want.has(s[0].toUpperCase())).map((s) => s[0]));
  if (!ids.size) body.sh.forEach((s) => { const id = (s[0] || "").toUpperCase(); if (s[1] === "s" && [...want].some((w) => id.endsWith(" " + w))) ids.add(s[0]); }); // "UPPER 308"
  return ids;
}
function applyT(c, t) {
  for (const m of t.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (n.some((v) => !Number.isFinite(v))) continue;
    if (m[1] === "rotate") { c.translate(n[1] || 0, n[2] || 0); c.rotate((n[0] * Math.PI) / 180); c.translate(-(n[1] || 0), -(n[2] || 0)); }
    else if (m[1] === "translate") c.translate(n[0], n[1] || 0); else if (m[1] === "scale") c.scale(n[0], n[1] ?? n[0]); else if (m[1] === "matrix" && n.length === 6) c.transform(...n);
  }
}
const pathOf = (body, i) => { const c = (body._p ||= []); if (c[i] === undefined) { try { c[i] = new Path2D(body.sh[i][2]); } catch { c[i] = null; } } return c[i]; };
function drawMap(cv, body, lit, W, H, view = { k: 1, x: 0, y: 0 }) {
  const r = Math.min(3, (window.devicePixelRatio || 1) * 1.5); if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(W * r); cv.height = Math.round(H * r); cv.style.width = W + "px"; cv.style.height = H + "px"; }
  const c = cv.getContext("2d"), vb = body.vb, s = Math.min(cv.width / vb[2], cv.height / vb[3]) * view.k;
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
  c.setTransform(s, 0, 0, s, (cv.width - vb[2] * s) / 2 - vb[0] * s + view.x * r, (cv.height - vb[3] * s) / 2 - vb[1] * s + view.y * r);
  const col = body.sg ? { s: "#e2e4e8", x: "#111827", f: "#77914b", o: "#ffffff", g: "#d4d7dd" } : { s: "#0a6cdf", x: "#111827", f: "#77914b", o: "#ffffff", g: "#e6e9ee" };
  const paint = (i) => {
    const [id, k, , t] = body.sh[i], P = pathOf(body, i); if (!P) return;
    c.save(); if (t) applyT(c, t);
    c.fillStyle = lit.has(id) ? "#d02be0" : col[k] || col.g; c.fill(P);
    c.lineWidth = lit.has(id) ? 40 : 14; c.strokeStyle = lit.has(id) ? "#d02be0" : body.sg ? "#a9aeb8" : "#ffffff"; if (k !== "o" && k !== "f") c.stroke(P); c.restore();
  };
  body.sh.forEach((x, i) => lit.has(x[0]) || paint(i)); body.sh.forEach((x, i) => lit.has(x[0]) && paint(i)); // the dropped sections go on top
  for (const [x, y, z, str, t] of body.tx) { c.save(); if (t) applyT(c, t); c.font = `700 ${z}px Arial`; c.fillStyle = body.sg ? "#5b626e" : "#ffffff"; c.fillText(str, x, y); c.restore(); }
}
const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); e.target._draw(); } }), { rootMargin: "500px" }) : null;
function mapBox(x) {
  const box = h("button", { class: "lcf-map", type: "button", "aria-label": "Open the seat map", onclick: () => openMap(x) });
  box._draw = () => needMap(x.event_id, (m, body) => { const cv = h("canvas"); drawMap(cv, body, litIds(x, m, body), 168, 134); box.replaceChildren(cv); box.classList.add("on"); },
    () => { box.replaceChildren(h("span", { text: "No seat map yet" })); box.classList.add("on", "none"); box.disabled = true; });
  io ? io.observe(box) : box._draw();
  return box;
}
// The map window: move it by its title bar; drag, scroll or pinch the map itself; the ticket links stay on it.
let mapWin = null;
function openMap(x) {
  mapWin?.close();
  const r = x.rec, W = Math.min(620, innerWidth - 24), H = Math.min(430, innerHeight - 250), cv = h("canvas"), view = { k: 1, x: 0, y: 0 }, pts = new Map();
  let body = null, lit = null, raf = 0, dist = 0;
  const paint = () => { if (body && !raf) raf = requestAnimationFrame(() => { raf = 0; drawMap(cv, body, lit, W, H, view); }); };
  const zoom = (f, px = 0, py = 0) => { const k = Math.min(12, Math.max(1, view.k * f)), g = k / view.k; view.x = px - (px - view.x) * g; view.y = py - (py - view.y) * g; view.k = k; if (k === 1) view.x = view.y = 0; paint(); };
  const at = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2]; };
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, ...at(e)); }, { passive: false });
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, at(e)); dist = 0; });
  cv.addEventListener("pointermove", (e) => {
    const was = pts.get(e.pointerId); if (!was) return;
    const now = at(e); pts.set(e.pointerId, now);
    if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (dist) zoom(d / dist, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); dist = d; return; }
    view.x += now[0] - was[0]; view.y += now[1] - was[1]; paint();
  });
  for (const t of ["pointerup", "pointercancel"]) cv.addEventListener(t, (e) => { pts.delete(e.pointerId); dist = 0; });
  cv.addEventListener("dblclick", (e) => zoom(2, ...at(e)));
  const link = (href, text, cls) => (href ? h("a", { class: `btn ${cls || ""}`, href, target: "_blank", rel: "noopener noreferrer", text }) : null);
  const btn = (text, label, fn) => h("button", { type: "button", class: "icon", "aria-label": label, title: label, onclick: fn, text });
  const seats = [...(r.ga ? [h("div", { class: "lcf-seat" }, h("b", { text: r.ga.s || "General Admission" }), " ", r.ga.n ? tix(r.ga.n) : "", r.ga.p ? " · " : "", priceBit(r.ga.p, r.ga.o, r.st))] : []), ...(r.ln || []).map((l) => seatLine(l, x, null))];
  const bar = h("div", { class: "lcf-winbar" }, h("b", { text: r.l || "Seat map" }), btn("✕", "Close the map", () => mapWin.close()));
  const stage = h("div", { class: "lcf-stage", style: { width: W + "px", height: H + "px" } }, h("p", { class: "muted", text: "Loading the map…" }));
  const win = h("div", { class: "lcf lcf-win", role: "dialog", "aria-label": `Seat map for ${r.l || "this event"}` }, bar, stage,
    h("div", { class: "lcf-winzoom" }, btn("+", "Zoom in", () => zoom(1.5)), btn("−", "Zoom out", () => zoom(1 / 1.5)), btn("⟲", "Reset the map", () => zoom(0.0001))),
    h("div", { class: "lcf-winseats" }, seats.slice(0, 30)),
    h("div", { class: "lcf-winlinks" }, link(r.buy, `Open tickets on ${SITE[r.src] || "the ticket site"}`, "primary"), link(r.vv, "Vivid"), link(r.sh, "StubHub"), r.src !== "seatgeek" ? link(r.sk, "SeatGeek") : null));
  const place = (l, t) => { win.style.left = Math.min(innerWidth - 80, Math.max(80 - win.offsetWidth, l)) + "px"; win.style.top = Math.min(innerHeight - 44, Math.max(0, t)) + "px"; };
  let grab = null;
  bar.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; bar.setPointerCapture(e.pointerId); grab = [e.clientX - win.offsetLeft, e.clientY - win.offsetTop]; });
  bar.addEventListener("pointermove", (e) => grab && place(e.clientX - grab[0], e.clientY - grab[1]));
  for (const t of ["pointerup", "pointercancel"]) bar.addEventListener(t, () => { if (grab) store.set("win", [win.offsetLeft, win.offsetTop]); grab = null; });
  const esc = (e) => e.key === "Escape" && mapWin.close();
  mapWin = { close() { win.remove(); removeEventListener("keydown", esc); mapWin = null; } };
  addEventListener("keydown", esc); document.body.append(win);
  const saved = store.get("win", null), l = saved ? saved[0] : (innerWidth - win.offsetWidth) / 2, t = saved ? saved[1] : Math.max(12, (innerHeight - win.offsetHeight) / 2);
  innerWidth < 700 ? place((innerWidth - win.offsetWidth) / 2, 12) : place(Math.min(l, innerWidth - win.offsetWidth - 8), Math.min(t, Math.max(8, innerHeight - win.offsetHeight - 8)));
  needMap(x.event_id, (m, b) => { body = b; lit = litIds(x, m, b); stage.replaceChildren(cv); paint(); }, () => stage.replaceChildren(h("p", { class: "muted", text: "Lion Checker has no seat map for this show yet." })));
}

/* ---------- one card ---------- */
function vividTag(tag, price) {
  if (!tag || tag.min == null) return null;
  const hrs = (Date.now() / 1000 - (tag.fetched_at || 0)) / 3600, v = h("span", { class: "lcf-vv", text: "V" });
  if (hrs > 24) return h("span", { class: "lcf-tag old", title: "Vivid price is too old to trust" }, v, ` stale · ${Math.round(hrs)}h`);
  const diff = price > 0 ? Number(tag.min) - price / 100 : null;
  return h("span", { class: "lcf-tag", title: `Cheapest on Vivid near here${tag.n ? ` (${tag.n} listed)` : ""}${tag.min_fees ? `, ${fmtMoney(tag.min_fees)} with fees` : ""}` }, v, ` ${fmtMoney(tag.min)}`,
    diff != null ? h("b", { class: diff >= 0 ? "up" : "down", text: ` ${diff >= 0 ? "+" : "−"}${fmtMoney(Math.abs(diff))}` }) : null, hrs > 8 ? h("span", { class: "lcf-old", text: ` ${Math.round(hrs)}h old` }) : null);
}
function priceBit(p, o, st) {
  if (o != null && p != null && o !== p) {
    const d = o ? Math.round(((p - o) / o) * 100) : 0, dn = p < o;
    return [h("s", { text: usd(o, st) }), " → ", h("b", { class: dn ? "up" : "down", text: usd(p, st) }), h("span", { class: `lcf-pc ${dn ? "up" : "down"}`, text: ` ${dn ? "↓" : "↑"}${d > 0 ? "+" : ""}${d}%` })];
  }
  return p > 0 ? [h("b", { text: usd(p, st) })] : [];
}
// Lion Checker keys each Vivid price by the first seat of a run; a line split off that run uses the same price
const tagFor = (x, l) => { const t = x.tags || {}; if (!l.raw || t[l.raw]) return t[l.raw]; const row = l.raw.slice(0, l.raw.lastIndexOf(":") + 1), k = Object.keys(t).find((q) => q.startsWith(row)); return k && t[k]; };
const tix = (n) => h("b", { text: `(${fmtInt(n)} ticket${n === 1 ? "" : "s"})` });
function seatLine(l, x, names) {
  if (l.a == null) return h("div", { class: "lcf-seat" }, h("b", { text: `Section ${(names && names[l.s]) || l.s}` }), l.x ? h("span", { class: "down", text: " · removed" }) : x.rec.k === "new_section" ? h("span", { class: "up", text: " · new" }) : "");
  const seats = l.n > 1 ? `Seats ${l.a}–${l.z}` : `Seat ${l.a}`, pr = priceBit(l.p, l.o, x.rec.st);
  return h("div", { class: "lcf-seat" }, h("b", { text: `Section ${(names && names[l.s]) || l.s}` }), l.r ? ` · Row ${l.r}` : "", ` · ${seats} `, tix(l.n), pr.length ? " · " : "", pr, " ", vividTag(tagFor(x, l), CA.has(x.rec.st) ? 0 : l.p));
}
function verdictOf(pick, drop) {
  if (pick) return pick.verdict === "good" ? ["good", `Worth a look · ~${pct(pick.est_roi)} upside`] : ["warn", `Maybe · ~${pct(pick.est_roi)}`];
  if (drop && drop.vivid_ok && drop.vivid_level_floor != null && Number(drop.vivid_level_floor) <= Number(drop.price)) return ["bad", `Pass · Vivid same level from ${fmtMoney(drop.vivid_level_floor)}`];
  return null;
}
const mk = (href, cls, label, title) => (href ? h("a", { class: `lcf-mk ${cls}`, href, target: "_blank", rel: "noopener noreferrer", title, "aria-label": `Open on ${title}`, text: label }) : null);

function card(x, ctx) {
  const r = x.rec, g = r.ga, key = keyOf(x), pick = ctx.pick(key), v = verdictOf(pick, ctx.drop(key)), pm = isPrice(r), art = r.ar || r.l;
  const n = r.rel || (g && g.n) || (r.ln || []).reduce((t, l) => t + l.n, 0), when = whenShow(r.d, r.tm);
  const types = [...new Set([...(r.ln || []).map((l) => l.t), g && g.t].filter(Boolean))];
  let open = false;
  const lines = h("div", {}), unread = x.ts > UI.readTs && !readOne.has(key);
  const names = () => { const m = evMap.get(x.event_id), b = m && bodies.get(m.hash); return b && b.names; };
  const fill = () => {
    const all = [...(g ? [h("div", { class: "lcf-seat" }, h("b", { text: g.s || "General Admission" }), " ", g.n ? tix(g.n) : "", g.p ? " · " : "", priceBit(g.p, g.o, r.st), " ", vividTag((x.tags || {}).GA, CA.has(r.st) ? 0 : g.p))] : []), ...(r.ln || []).map((l) => seatLine(l, x, names()))];
    
    if (r.k === "low_stock" && r.sl) all.unshift(h("div", { class: "lcf-seat" }, h("b", { text: `${fmtInt(r.sl.count)} left` }), r.sl.prev != null ? ` · was ${fmtInt(r.sl.prev)}` : "", r.sl.threshold != null ? ` · alert at ${fmtInt(r.sl.threshold)}` : ""));
    if (r.k === "new_load") all.unshift(h("div", { class: "lcf-seat", text: [r.ps ? `${r.pn || "Presale"}: ${stamp(r.ps)} ET` : "", r.os ? `On sale: ${stamp(r.os)} ET` : ""].filter(Boolean).join(" · ") || "On-sale time not announced yet" }));
    lines.replaceChildren(...(open ? all : all.slice(0, 2)), ...((all.length - 2 + (r.more || 0)) > 0 && !open ? [h("button", { type: "button", class: "lcf-more", onclick: toggle, text: `View all ${fmtInt(all.length + (r.more || 0))} groups` })] : []),
      ...(open ? [h("div", { class: "lcf-sub", text: [r.av != null ? `${fmtInt(r.av)} seats available right now` : "", r.tk ? `${fmtInt(r.tk)} just taken` : "", `dropped ${new Date(x.ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: NY })} ET`].filter(Boolean).join(" · ") })] : []));
  };
  const toggle = () => { open = !open; det.textContent = open ? "Less ‹" : "Details ›"; fill(); };
  const det = h("button", { type: "button", class: "lcf-det", onclick: toggle, text: "Details ›" });
  fill();
  const hist = pick ? [pick.my_n ? `you: ${fmtInt(pick.my_n)} sold at ${pct(pick.my_roi)}` : "", pick.plt_n ? `PLT: ${fmtInt(pick.plt_n)} sold at ${pct(pick.plt_roi)}` : "", pick.vivid_level_floor != null ? `Vivid same level from ${fmtMoney(pick.vivid_level_floor)}` : ""].filter(Boolean).join(" · ") : "";
  const heart = h("button", { type: "button", class: `lcf-ib${ctx.wished(art) ? " on" : ""}`, title: "Add to wishlist", "aria-label": `Wishlist ${art}`, "aria-pressed": String(ctx.wished(art)), onclick: () => ctx.wish(art) }, icon(HEART, 16));
  const un = unread ? h("span", { class: "lcf-un", text: "Unread" }) : null;
  const el = h("article", { class: `lcf-card k-${r.k}${pick && pick.verdict === "good" ? " lcf-hot" : ""}` },
    h("div", { class: "lcf-main" },
      h("div", { class: "lcf-title", text: r.l || "Event" }),
      h("div", { class: "lcf-tags" },
        pm ? h("span", { class: "lcf-kind", text: `~${fmtInt((r.ln || []).reduce((t, l) => t + l.n, 0) || 1)} repriced` }) : n && r.k !== "low_stock" && r.k !== "map_update" && r.k !== "new_section" ? h("span", { class: "lcf-badge" }, h("b", { text: fmtInt(n) }), ` ticket${n === 1 ? "" : "s"}`) : null,
        r.k === "new_section" && r.rel ? h("span", { class: "lcf-kind", text: `🆕 ${fmtInt(r.rel)} new section${r.rel === 1 ? "" : "s"}` }) : null, r.k === "map_update" && r.tk ? h("span", { class: "lcf-kind", text: `−${fmtInt(r.tk)} seats` }) : null,
        r.dl ? h("span", { class: "lcf-deal", text: `💸 ${fmtInt(r.dl.n)} deal${r.dl.n === 1 ? "" : "s"} · ${usd(r.dl.u, r.st)} under Vivid` }) : null,
        h("span", { class: `lcf-kind c-${r.k}`, text: CHIP[r.k] || "Restock" }),
        h("a", { class: "lcf-ib", href: `#p/sales/find/${encodeURIComponent(art)}`, title: "See your past sales", "aria-label": `Your past sales of ${art}` }, icon(MAG, 16)), heart,
        v ? h("span", { class: `pill ${v[0]}`, text: v[1] }) : null),
      h("div", { class: "lcf-meta" }, icon(PIN), h("b", { text: r.v || "Venue unknown" }), r.c ? ` · ${[r.c, r.st].filter(Boolean).join(", ")}` : ""),
      when ? h("div", { class: "lcf-meta" }, icon(CAL), h("b", { text: when[0] }), h("span", { class: `lcf-in ${when[2]}`, text: when[1] })) : null,
      h("div", { class: "lcf-box" },
        h("div", { class: "lcf-row" },
          r.buy ? h("a", { class: "lcf-site", href: r.buy, target: "_blank", rel: "noopener noreferrer", text: SITE[r.src] || r.src }) : h("span", { class: "lcf-site", text: SITE[r.src] || r.src || "" }),
          types.length ? h("span", { class: "lcf-offer", text: `· ${types.slice(0, 2).join(", ")}${types.length > 2 ? ` +${types.length - 2}` : ""}` }) : null, det,
          h("span", { class: "lcf-t" }, h("span", { text: `${new Date(x.ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: NY })} ET ·` }), h("span", { class: "lcf-ago", "data-ts": x.ts, text: ago(x.ts) }), un)),
        lines, hist ? h("div", { class: "lcf-sub", text: hist }) : null, pick ? marketSlot(ctx.market(), { name: art, date: r.d, city: r.c, venue: r.v, eventId: x.event_id }) : null, ctx.foot ? ctx.foot(x) : null)),
    mapBox(x),
    h("div", { class: "lcf-side" }, mk(r.sh, "mk-stub", "S", "StubHub"), mk(r.vv, "mk-vivid", "V", "Vivid Seats"), mk(r.sk, "mk-sg", "S", "SeatGeek")));
  el.addEventListener("click", () => { if (un && un.isConnected) { readOne.add(key); un.remove(); ctx.read(); } });
  el._names = fill;
  return el;
}

/* ---------- the page ---------- */
let audio = null;
function chime() {
  try {
    audio ||= new AudioContext(); const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(1320, t + 0.09); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.36);
  } catch {}
}
export async function renderDrops(root) {
  const prefs = await loadPrefs(); prefs.lc_wish ||= [];
  const feed = new Map(), cards = new Map(), picks = new Map(), drops = new Map(), dropKey = new Map(); // all by "event|ms"
  let marketRows = await loadMarket();
  let phantom = [], shown = PAGE, newest = "", dead = false, live = false, timer = null, pend = false;
  const wishKey = (a) => String(a || "").toLowerCase();
  const ctx = {
    market: () => marketRows, pick: (k) => picks.get(k), drop: (k) => drops.get(k), wished: (a) => prefs.lc_wish.includes(wishKey(a)),
    wish(a) { const k = wishKey(a), i = prefs.lc_wish.indexOf(k); i < 0 ? prefs.lc_wish.push(k) : prefs.lc_wish.splice(i, 1); savePrefs(); cards.clear(); paint(); }, read: () => tabsPaint()
  };

  const list = h("div", { class: "lcf-list" }), status = h("span", { class: "lcf-live" }), tabs = h("div", { class: "lcf-tabs", role: "tablist" });
  const more = h("button", { type: "button", class: "lcf-btn lcf-morebtn", onclick: () => showMore() }, "Load older");
  const sel = (label, val, opts, fn) => h("label", { class: "lcf-lab" }, label, h("select", { onchange: (e) => fn(e.target.value) }, opts.map(([v, t]) => h("option", { value: v, selected: v === String(val), text: t }))));
  root.replaceChildren(h("section", { class: `lcf ${UI.layout}` },
    tabs,
    h("div", { class: "lcf-bar" },
      h("input", { type: "search", placeholder: "Search feed by event, venue, city or section…", "aria-label": "Search the feed", value: UI.q, oninput: (e) => { UI.q = e.target.value.toLowerCase().trim(); shown = PAGE; paint(); clearTimeout(qT); qT = setTimeout(() => older(true), 350); } }),
      sel("Layout", UI.layout, [["comfortable", "Comfortable"], ["compact", "Compact"]], (v) => { UI.layout = v; store.set("layout", v); root.firstChild.className = `lcf ${v}`; }),
      sel("Site", UI.site, [["", "All sites"], ["ticketmaster", "Ticketmaster"], ["seatgeek", "SeatGeek"], ["axs", "AXS"]], (v) => { UI.site = v; shown = PAGE; paint(); older(true); }),
      sel("Tickets", UI.size, [["0", "Any"], ["2", "2+"], ["4", "4+"], ["10", "10+"]], (v) => { UI.size = Number(v); shown = PAGE; paint(); older(true); }),
      sel("Show", UI.kind, [["", "Everything"], ["restock", "Restocks"], ["price", "Price changes"], ["new", "New seats and sections"], ["new_load", "New loads"], ["map_update", "Map updates"]], (v) => { UI.kind = v; shown = PAGE; paint(); older(true); }),
      sel("Sound", UI.sound, [["off", "Off"], ["all", "Every drop"], ["buys", "Worth a look only"]], (v) => { UI.sound = v; store.set("sound", v); if (v !== "off") chime(); }),
      h("button", { type: "button", class: "lcf-btn", onclick: () => { UI.readTs = Date.now() / 1000; store.set("read", UI.readTs); cards.clear(); paint(); } }, "Mark all read"), status),
    list, more));

  // same tabs and rules as Lion Checker: All holds every type except stock alerts, which live on Stock Monitor
  const live4 = (x) => x.rec.k !== "low_stock";
  const inTab = {
    all: live4, wish: (x) => ctx.wished(x.rec.ar || x.rec.l), // Concerts = everything that isn't sports (theater and comedy too); an unknown type shows in both
    music: (x) => live4(x) && x.rec.k !== "new_load" && x.rec.sg !== "Sports", sports: (x) => live4(x) && x.rec.k !== "new_load" && (!x.rec.sg || x.rec.sg === "Sports"),
    presale: (x) => live4(x) && x.rec.pr === true, stock: (x) => x.rec.k === "low_stock", map: (x) => x.rec.k === "map_update" || x.rec.k === "new_section", added: (x) => x.rec.k === "new_load"
  };
  const TABS = [["all", "All"], ["picks", "Worth a look"], ["wish", "Wishlist"], ["music", "Concerts"], ["sports", "Sports"], ["presale", "Presales"], ["stock", "Stock Monitor"], ["map", "Map Updates"], ["added", "Added Shows"]];
  if (!TABS.some(([k]) => k === UI.tab)) UI.tab = "all";
  const inKind = (r) => !UI.kind || (UI.kind === "price" ? isPrice(r) : UI.kind === "new" ? r.k === "new_seats" || r.k === "new_section" : r.k === UI.kind);
  // older items for the open tab, from the hub's saved history
  let qT = null, olderBusy = false, olderAgain = false; const done = new Set();
  const viewKey = () => [UI.tab, UI.kind, UI.site, UI.size, UI.q].join("|");
  async function older(first) {
    if (UI.tab === "picks" || UI.tab === "wish" || dead) return;
    if (olderBusy) { olderAgain = true; return; }
    const vk = viewKey(), have = sorted.filter(inTab[UI.tab]).filter(match);
    if (done.has(vk) || (first && have.length >= PAGE)) return;
    olderBusy = true; more.textContent = "Loading…";
    let q = sb.from("lc_feed").select(REC), k = "rec->>k";
    q = UI.tab === "stock" ? q.eq(k, "low_stock") : UI.tab === "map" ? q.in(k, ["map_update", "new_section"]) : UI.tab === "added" ? q.eq(k, "new_load") : q.neq(k, "low_stock");
    if (UI.tab === "music") q = q.neq(k, "new_load").or("rec->>sg.neq.Sports,rec->>sg.is.null"); if (UI.tab === "sports") q = q.neq(k, "new_load").or("rec->>sg.eq.Sports,rec->>sg.is.null"); if (UI.tab === "presale") q = q.eq("rec->>pr", "true");
    if (UI.kind) q = UI.kind === "price" ? q.like(k, "price%") : UI.kind === "new" ? q.in(k, ["new_seats", "new_section"]) : q.eq(k, UI.kind);
    if (UI.site) q = q.eq("rec->>src", UI.site);
    const term = UI.q.replace(/[^\p{L}\p{N} '-]/gu, " ").trim();
    if (term) q = q.or(["l", "ar", "v", "c"].map((f) => `rec->>${f}.ilike."%${term}%"`).join(","));
    if (have.length && !first) q = q.lt("ts", have[have.length - 1].ts);
    try { const { data, error } = await q.order("ts", { ascending: false }).limit(100); if (!error) { data.forEach((r) => take(r)); if (data.length < 100) done.add(vk); } } catch {}
    olderBusy = false; more.textContent = "Load older"; paint();
    if (olderAgain) { olderAgain = false; older(true); }
  }
  async function showMore() { shown += PAGE; paint(); const n = sorted.filter(inTab[UI.tab] || (() => false)).filter(match).length; if (n < shown) await older(); }
  const qty = (r) => r.rel || (r.ga && r.ga.n) || (r.ln || []).reduce((t, l) => t + l.n, 0);
  const match = (x) => {
    const r = x.rec;
    if (UI.site && r.src !== UI.site) return false;
    if (UI.size && qty(r) < UI.size) return false;
    if (!inKind(r)) return false;
    return !UI.q || `${r.l} ${r.ar || ""} ${r.v || ""} ${r.c || ""} ${r.st || ""} ${x.event_id} ${(r.secs || []).join(" ")}`.toLowerCase().includes(UI.q);
  };
  const isUnread = (x) => x.ts > UI.readTs && !readOne.has(keyOf(x));
  const pickItems = () => [...picks].map(([k, p]) => feed.get(k) || pickItem(p)).concat(phantom.map(pickItem)).sort((a, b) => b.ts - a.ts);
  // a saved pick whose feed item has already rolled off: rebuild the card from the pick
  function pickItem(p) {
    if (p._item) return p._item;
    const ts = p._ts || Date.parse(p.pinged_at) / 1000, sn = (p.seats || []).map((s) => String(s).split(":").pop()), c = p.price != null ? Math.round(p.price * 100) : null, src = { SG: "seatgeek", AXS: "axs" }[p.site] || String(p.site || "ticketmaster").toLowerCase();
    p._item = { event_id: p.event_id, ts, tags: null, _pick: p, rec: { k: "restock", l: p.event_name || p.artist, ar: p.artist, v: p.venue, d: String(p.event_date || "").slice(0, 10), src, buy: p.buy_link, vv: p.vivid_url, sh: p.stubhub_url, rel: p.qty, av: p.available, secs: [p.section],
      ln: sn.length ? [{ s: p.section, r: p.row_name, a: sn[0], z: sn[sn.length - 1], n: p.qty || sn.length, p: c }] : [], ga: sn.length ? null : { s: `Section ${p.section || "?"}${p.row_name ? ` · Row ${p.row_name}` : ""}`, sec: p.section, n: p.qty, p: c } } };
    if (!p.lc_drop_id) picks.set(keyOf(p._item), p);
    return p._item;
  }
  ctx.foot = (x) => {
    const p = picks.get(keyOf(x)) || x._pick;
    if (UI.tab !== "picks" || !p) return null;
    return h("button", { type: "button", class: "lcf-det", text: "Not interested", onclick: async () => {
      const { error } = await sb.from("drop_picks").update({ dismissed_at: new Date().toISOString() }).eq("id", p.id);
      if (!error) { picks.forEach((v, k) => v.id === p.id && picks.delete(k)); phantom = phantom.filter((q) => q.id !== p.id); cards.clear(); paint(); }
    } });
  };

  let sorted = [];
  function tabsPaint() {
    tabs.replaceChildren(...TABS.map(([k, t]) => {
      const n = k === "picks" ? new Set([...picks.values(), ...phantom].map((p) => p.id)).size : sorted.reduce((c, x) => c + (inTab[k](x) && isUnread(x) ? 1 : 0), 0);
      return h("button", { type: "button", role: "tab", "aria-selected": String(UI.tab === k), class: UI.tab === k ? "on" : "", onclick: () => { UI.tab = k; shown = PAGE; cards.clear(); paint(); older(true); } }, t, n ? h("span", { class: "n", text: n > 50 && k !== "picks" ? "50+" : fmtInt(n) }) : null);
    }));
  }
  function paint() {
    if (dead) return;
    sorted = [...feed.values()].sort((a, b) => b.ts - a.ts);
    if (sorted.length > MAX) { sorted.slice(MAX).forEach((x) => { feed.delete(keyOf(x)); cards.delete(keyOf(x)); }); sorted.length = MAX; }
    const seen = new Set(), items = (UI.tab === "picks" ? pickItems().filter((x) => !seen.has(keyOf(x)) && seen.add(keyOf(x))) : sorted.filter(inTab[UI.tab])).filter(match);
    const els = items.slice(0, shown).map((x) => { const k = keyOf(x); if (!cards.has(k)) cards.set(k, card(x, ctx)); return cards.get(k); });
    // only touch what changed, so the page doesn't jump while you read
    const keep = new Set(els); [...list.children].forEach((c) => { if (!keep.has(c)) c.remove(); });
    els.forEach((el, i) => { if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null); });
    if (!els.length) list.replaceChildren(h("p", { class: "muted lcf-none", text: UI.q || UI.site || UI.size ? "Nothing in the feed matches those filters." : UI.tab === "picks" ? "No drops worth a look in the last 3 days." : UI.tab === "wish" ? "Tap the heart on a drop to follow that artist or team here." : "Nothing here yet. The feed needs Chrome open on your computer and signed in to Lion Checker." }));
    more.hidden = items.length <= shown && (UI.tab === "picks" || UI.tab === "wish" || done.has(viewKey()));
    tabsPaint();
  }
  const soon = () => { if (!pend) { pend = true; setTimeout(() => { pend = false; paint(); }, 16); } };
  function take(row, isNew) {
    if (!row || !row.rec || typeof row.ts !== "number") return;
    const k = keyOf(row), old = feed.get(k), at = row.updated_at || "";
    if (at > newest) newest = at;
    if (old && at && old.updated_at === at) return;
    // the same drop arrives twice (straight from the extension, then from the database): redraw only if something was filled in
    const same = old && old.rec.v === row.rec.v && old.rec.d === row.rec.d && Object.keys(row.tags || {}).join() === Object.keys(old.tags || {}).join();
    if (old && !row.tags) row.tags = old.tags;
    if (same) { old.updated_at = at || old.updated_at; return; }
    feed.set(k, row); if (!old || Object.keys(row.tags || {}).join() !== Object.keys(old.tags || {}).join() || old.rec.v !== row.rec.v || old.rec.d !== row.rec.d) cards.delete(k);
    if (!old && isNew && UI.sound === "all" && row.rec.k !== "map_update" && Date.now() / 1000 - row.ts < 120) chime();
    soon();
  }
  function takePick(p, isNew) {
    if (p.dismissed_at) return;
    const k = p.lc_drop_id && dropKey.get(p.lc_drop_id);
    if (k) { picks.set(k, p); p._ts = Number(k.split("|")[1]) / 1000; cards.delete(k); } else if (!phantom.some((q) => q.id === p.id)) phantom.push(p);
    if (isNew && UI.sound === "buys") chime();
    soon();
  }
  const takeDrop = (d) => { const k = `${d.event_id}|${Math.round(Date.parse(d.ts))}`; dropKey.set(d.id, k); drops.set(k, d); if (d.checked_at) { cards.delete(k); soon(); } };

  const DROP = "id,event_id,ts,price,vivid_ok,vivid_level_floor,checked_at";
  const [f, d, p] = await Promise.all([
    sb.from("lc_feed").select(REC).neq("rec->>k", "low_stock").order("ts", { ascending: false }).limit(300),
    sb.from("lc_drops").select(DROP).gte("ts", new Date(Date.now() - 72 * 3600e3).toISOString()).eq("candidate", true).order("ts", { ascending: false }).limit(1000),
    sb.from("drop_picks").select("*").is("dismissed_at", null).gte("pinged_at", new Date(Date.now() - 72 * 3600e3).toISOString()).order("pinged_at", { ascending: false }).limit(300),
  ]);
  if (f.error) throw f.error;
  (d.data || []).forEach(takeDrop); (f.data || []).forEach((r) => take(r)); (p.data || []).forEach((r) => takePick(r));
  paint(); older(true);

  // live: pushed by the database the moment an item is saved, with a quick re-check behind it in case the connection drops
  const ch = sb.channel(`lcf-${Date.now()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "lc_feed" }, (e) => take(e.new, true))
    .on("postgres_changes", { event: "*", schema: "public", table: "lc_drops" }, (e) => e.new && e.new.id && takeDrop(e.new))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "drop_picks" }, (e) => takePick(e.new, true))
    .subscribe((s) => { live = s === "SUBSCRIBED"; if (live) catchUp(); });
  // with the extension in this browser, items come straight from it (no database trip)
  const direct = (e) => {
    if (e.source !== window || e.origin !== location.origin || !e.data || e.data.type !== "lcf-rows" || !Array.isArray(e.data.rows)) return;
    for (const r of e.data.rows) { if (r.rec) take({ tags: null, updated_at: "", ...r }, true); else { const o = feed.get(keyOf(r)); if (o && r.tags) take({ ...o, tags: r.tags, updated_at: "" }, true); } }
  };
  addEventListener("message", direct);
  const offMarket = watchMarket(async () => { marketRows = await loadMarket(true); picks.forEach((v, k) => cards.delete(k)); if (UI.tab === "picks") cards.clear(); soon(); });
  let busy = false, last = 0;
  async function catchUp() {
    if (busy || dead || !newest) return;
    busy = true; last = Date.now();
    try { const { data } = await sb.from("lc_feed").select(REC).gt("updated_at", newest).order("updated_at").limit(500); (data || []).forEach((r) => take(r, true)); } catch {}
    busy = false;
  }
  const auto = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { if (es[0].isIntersecting && !more.hidden && !olderBusy) showMore(); }, { rootMargin: "600px" }) : null;
  auto?.observe(more);
  const vis = () => { if (document.visibilityState === "visible") catchUp(); };
  document.addEventListener("visibilitychange", vis);
  timer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    list.querySelectorAll(".lcf-ago").forEach((el) => { const t = ago(Number(el.dataset.ts)); if (el.textContent !== t) el.textContent = t; });
    const top = sorted.length ? sorted[0].ts : 0, quiet = Date.now() / 1000 - top > 600;
    status.textContent = quiet ? `No new drops since ${ago(top)}. Is Chrome open and signed in to Lion Checker?` : live ? "Live" : "Reconnecting…";
    status.className = `lcf-live ${quiet || !live ? "off" : "on"}`;
    if (Date.now() - last > (live ? 15000 : 4000)) catchUp();
  }, 1000);
  return () => { dead = true; offMarket(); mapWin?.close(); clearInterval(timer); document.removeEventListener("visibilitychange", vis); removeEventListener("message", direct); auto?.disconnect(); sb.removeChannel(ch); };
}
