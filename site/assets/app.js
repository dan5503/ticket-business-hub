import { sb, $, $$, h, requireSession, clearDataCache, forgetRecent, toast, fmtMoney, fmtPct, loadGifts, giftFix, emailLink } from "./common.js";
import { makePortfolio, MY_TABS, PLT_TABS } from "./portfolio.js";
import { renderInventory } from "./inventory.js";
import { startSortableTables } from "./sortable.js";
import { renderDiscord } from "./discord.js";
import { renderSpotify } from "./spotify.js";
import { renderLearning } from "./learning.js";
import { renderGoals } from "./goals.js";
import { renderPlaybook } from "./playbook.js";
import { renderNotes } from "./notes.js";
import { startPush, pushLine, pushOn } from "./push.js";
import { renderDeals, renderPresales, renderSignups } from "./deals.js";
import { renderDrops } from "./drops.js";
import { renderCodes, loadQuickCodes, netClass, mountCardButton } from "./codes.js";
import { renderConnections, loadConnections } from "./connections.js";
import { renderVault } from "./vault.js";
import { renderToday } from "./today.js";
import { renderSearch } from "./search.js";
import { renderDataiq, renderShows, renderLookup, renderSheet, renderCalls, renderMetrics } from "./dataplt.js";

await requireSession();
// No auto-logout: you stay signed in until you press Log out (in the gear menu).

$("#signout").onclick = async () => { await clearDataCache(); await sb.auth.signOut(); location.replace("index.html"); };

/* ---------- menu: 4 areas, the pages of the current area underneath ---------- */
const GROUPS = [
  ["today", "Today", "🏠", [["today", "Today", "today"], ["goals", "Goals", "goals"]]],
  ["money", "Money", "💰", [["p/month", "Your sales", "p"], ["p/sales", "Sales list", "p-list"], ["inventory", "Inventory", "inventory"], ["plt/overview", "PLT sales", "plt"]]],
  ["buying", "Buying", "🎟", [["presales", "Presales", "presales"], ["playbook", "Playbook", "playbook"], ["signups", "Sign-ups", "signups"], ["drops", "Drops", "drops"], ["deals", "Deals", "deals"], ["codes", "Codes & Cards", "codes"], ["notes", "Notes", "notes"], ["logins", "Logins", "logins"]]],
  ["research", "Research", "📈", [["learning", "Learning Center", "learning"], ["spotify", "Social & Charts", "spotify"]]],
  ["market", "Market", "📊", [["dataiq", "DataIQ", "dataiq"], ["shows", "Shows On Sale", "shows"], ["lookup", "Event Lookup", "lookup"], ["sheet", "Presale Sheet", "sheet"], ["calls", "Presale Calls", "calls"], ["metrics", "Ticket Metrics", "metrics"]]],
];
const TOOLS = { connections: "Connections", discord: "Discord sales sync", search: "Search" };
const groupOf = (key) => GROUPS.find(([, , , pages]) => pages.some(([, , k]) => k === key));
const lastIn = (() => { try { return JSON.parse(localStorage.getItem("hub-last-page") || "{}"); } catch { return {}; } })();
const dots = {};
function paintNav(key) {
  const g = groupOf(key);
  if (g) { const page = location.hash.slice(1).replace(/^(deals|presales|signups)\/(email|item|movers)\/.+$/, "$1") || g[3][0][0]; lastIn[g[0]] = page; try { localStorage.setItem("hub-last-page", JSON.stringify(lastIn)); } catch {} }
  // go back to the last page used in that area, but only if that page still belongs to it (pages can move between areas)
  const href = (gr) => { const last = lastIn[gr[0]], top = (x) => (x || "").split("/")[0]; return `#${last && gr[3].some(([hsh]) => top(hsh) === top(last)) ? last : gr[3][0][0]}`; };
  const btn = (gr, cls) => h("a", { class: `${cls} ${g && g[0] === gr[0] ? "active" : ""}`, href: href(gr), "data-group": gr[0] },
    cls === "bb" ? h("span", { class: "bb-i", text: gr[2] }) : "", h("span", { text: gr[1] }), (gr[0] === "buying" ? dots.big : gr[0] === "money" ? dots.orders : dots[gr[0]]) ? h("i", { class: "dot" }) : "");
  $("#groups").replaceChildren(...GROUPS.map((gr) => btn(gr, "grp")));
  $("#bottombar").replaceChildren(...GROUPS.map((gr) => btn(gr, "bb")));
  const sub = key === "p" && /^#p\/sales(\/|$)/.test(location.hash) ? "p-list" : key;
  $("#subnav").replaceChildren(...(g && g[3].length > 1 ? g[3].map(([hsh, t, k]) => h("a", { href: `#${hsh}`, class: k === sub ? "active" : "", "data-nav": k }, t, k === "inventory" && dots.orders ? h("i", { class: "dot" }) : ""))
    : TOOLS[key] ? [h("span", { class: "muted small", text: TOOLS[key] })] : []));
}
function setDot(name, title) { if (title) dots[name] = title; else delete dots[name]; paintNav(currentKey); }
let currentKey = "";

/* search: button in the top bar, or press / anywhere */
addEventListener("keydown", (e) => {
  if (e.key === "/" && !e.target.closest?.("input,textarea,select,[contenteditable]")) { e.preventDefault(); location.hash = "#search"; }
});

/* gear menu */
const gear = $("#gear"), gearMenu = $("#gear-menu");
gear.onclick = (e) => { e.stopPropagation(); const open = gearMenu.classList.toggle("hidden") === false; gear.setAttribute("aria-expanded", String(open)); };
document.addEventListener("click", (e) => { if (!gearMenu.contains(e.target) && e.target !== gear) gearMenu.classList.add("hidden"); });
gearMenu.addEventListener("click", (e) => { if (e.target.closest("a")) gearMenu.classList.add("hidden"); });

/* card-presale codes in the top bar: tap to copy */
async function paintQuick() {
  const list = await loadQuickCodes().catch(() => []);
  $("#qcodes").replaceChildren(...list.map((q) => h("button", { type: "button", class: `qchip qc-${netClass(q.label)}`, title: `Copy ${q.label} presale code`,
    onclick: async () => { try { await navigator.clipboard.writeText(q.code); toast(`${q.label} ${q.code} copied ✓`, "ok"); } catch { toast("Couldn't copy", "error"); } } },
    h("span", { text: q.label }), h("b", { class: "num", text: q.code }))));
}
paintQuick(); addEventListener("quickcodes", paintQuick);
mountCardButton($("#cardbtn"), $("#cardpop"));

/* ---------- clock (New York time) ---------- */
const clock = $("#clock");
const tick = () => {
  const now = new Date();
  const d = now.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  const t = now.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour12: false });
  clock.replaceChildren(`${d} · `, h("b", { text: t }), " NY");
};
tick(); setInterval(tick, 1000);

/* ---------- ticker tape of recent sales ---------- */
const tapeTrack = $("#tape-track");
let tapeRows = [];
function paintTape() {
  if (!tapeRows.length) { tapeTrack.replaceChildren(h("span", { class: "tape-item muted", text: "Waiting for your first sale…" })); return; }
  const items = tapeRows.map((r) => {
    const p = Number(r.profit || 0), up = p >= 0;
    const d = (r.sold_at ? new Date(r.sold_at) : r.sold_date ? new Date(r.sold_date + "T12:00:00") : new Date()).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return h("span", { class: "tape-item" }, h("b", { text: r.artist || "Sale" }),
      h("span", { class: up ? "up" : "down", text: `${up ? "▲" : "▼"} ${up ? "+" : "-"}${fmtMoney(Math.abs(p), true)} (${up ? "+" : ""}${fmtPct(r.roi == null ? null : Number(r.roi), 2)})` }),
      h("span", { class: "d", text: d }));
  });
  tapeTrack.replaceChildren(...items, ...items.map((n) => n.cloneNode(true)));
  tapeTrack.style.animationDuration = `${Math.max(30, tapeRows.length * 5)}s`;
}
async function loadTape() {
  const { data } = await sb.from("sales").select("artist,profit,roi,sold_at,sold_date,created_at,order_number,quantity,total_cost").order("sold_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(25);
  const gifts = await loadGifts(); tapeRows = (data || []).map((r) => giftFix(r, gifts)); paintTape();
}
loadTape();

/* ---------- notifications ---------- */
const NKEY = "hub-notes", PKEY = "hub-note-prefs";
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
let notes = load(NKEY, []);
const prefs = load(PKEY, { sound: true, desktop: false });
const bell = $("#bell"), count = $("#bell-count"), panel = $("#notes");
const baseTitle = document.title;

/* ---------- big presale alerts (🔥 75+ and "worth a look" 50+) ---------- */
let bigs = [];
const bigBar = h("div", { class: "big-bar hidden", role: "status" });
$("#view").before(bigBar);
async function markSeen(ids) {
  if (!ids.length) return;
  await sb.from("deal_alerts").upsert(ids.map((id) => ({ email_id: id, seen_at: new Date().toISOString() })), { onConflict: "email_id" });
  bigs = bigs.filter((b) => !ids.includes(b.id)); paintBig(); paintBell();
}
function paintBig() {
  if (!bigs.length) { bigBar.classList.add("hidden"); bigBar.replaceChildren(); return; }
  const top = bigs[0];
  const due = top.starts_at ? new Date(top.starts_at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) : "";
  bigBar.classList.remove("hidden");
  bigBar.className = `big-bar ${top.score >= 75 ? "big" : "worth"}`;
  bigBar.replaceChildren(
    h("b", { text: top.score >= 75 ? "🔥 Big one" : "Worth a look" }),
    h("span", { text: `${(top.artists || [])[0] || top.subject}${due ? ` · ${top.kind === "signup" ? "sign up by" : "starts"} ${due}` : ""}${bigs.length > 1 ? ` · +${bigs.length - 1} more` : ""}` }),
    h("span", { class: "spacer" }),
    h("a", { class: "btn small", href: emailLink(top), onclick: () => markSeen([top.id]) }, "Open"),
    h("button", { type: "button", class: "small ghost", onclick: () => markSeen(bigs.map((b) => b.id)) }, bigs.length > 1 ? "Dismiss all" : "Dismiss"));
}
async function loadBig() {
  const { data } = await sb.from("deal_alerts_pending").select("id,kind,subject,artists,starts_at,score").is("seen_at", null).order("score", { ascending: false }).limit(20);
  bigs = data || []; paintBig(); paintBell(); setDot("big", bigs.length ? "New big presale" : null);
}
loadBig(); setInterval(loadBig, 10 * 60000);

// orders that came in by email but aren't on the Google orders sheet
const orderBar = h("div", { class: "big-bar big hidden", role: "alert" });
bigBar.after(orderBar);
async function loadOrders() {
  const { data } = await sb.from("order_check").select("id,status,event_name,order_number").in("status", ["missing", "mismatch"]).limit(50);
  const n = (data || []).length, miss = (data || []).filter((d) => d.status === "missing").length;
  orderBar.classList.toggle("hidden", !n); setDot("orders", n ? "Order not on your sheet" : null);
  if (n) orderBar.replaceChildren(h("b", { text: `⚠ ${miss ? `${miss} order${miss === 1 ? "" : "s"} not on your Google sheet` : `${n} order${n === 1 ? "" : "s"} don't match your sheet`}` }),
    h("span", { text: `${data[0].event_name || ""} ${data[0].order_number || ""}${n > 1 ? ` · +${n - 1} more` : ""}` }), h("span", { class: "spacer" }),
    h("a", { class: "btn small", href: "#inventory" }, "Review"));
}
loadOrders(); setInterval(loadOrders, 10 * 60000);

// the extension reports whether your Discord sales channels are being followed; say so when they stop
const feedBar = h("div", { class: "big-bar worth hidden", role: "alert" });
orderBar.after(feedBar);
async function loadFeed() {
  const { data } = await sb.from("ext_state").select("state,at").maybeSingle();
  const on = data?.state?.ok && Date.now() - Date.parse(data.at) < 20 * 60000; // computer on and Chrome open
  const down = on ? [["mine", "#danielbehnam-sales"], ["plt", "#plt-sales"]].filter(([k]) => data.state.state?.[k] !== "live" && Date.now() - (data.state.ok[k] || 0) > 10 * 60000).map(([, n]) => n) : [];
  feedBar.classList.toggle("hidden", !down.length);
  if (down.length) feedBar.replaceChildren(h("b", { text: "⚠ New sales aren't coming in" }), h("span", { text: `Open ${down.join(" and ")} on discord.com in Chrome and switch Live on in the ALLPWST panel. Missed sales are picked up on their own.` }));
}
loadFeed(); setInterval(loadFeed, 5 * 60000);
// a red dot on the gear when a connection is down
async function loadLinks() { const l = await loadConnections().catch(() => null); if (!l) return; const n = l.filter((c) => c.s === "down" || (c.s === "paused" && !c.until)).length; gear.classList.toggle("has-dot", n > 0); gear.title = n ? "A connection needs a look" : ""; $("#cx-count").textContent = n ? String(n) : ""; }
setTimeout(loadLinks, 2500); setInterval(loadLinks, 5 * 60000);

function paintBell() {
  const unread = notes.filter((n) => !n.read).length + bigs.length;
  count.textContent = unread > 9 ? "9+" : String(unread);
  count.classList.toggle("hidden", !unread);
  document.title = unread ? `(${unread}) New sale · ${baseTitle}` : baseTitle;
}
function paintPanel() {
  const soundBtn = h("button", { type: "button", class: "icon", onclick: () => { prefs.sound = !prefs.sound; save(PKEY, prefs); paintPanel(); if (prefs.sound) chime(); } }, `Sound: ${prefs.sound ? "on" : "off"}`);
  const deskBtn = h("button", { type: "button", class: "icon", onclick: async () => {
    if (!("Notification" in window)) return toast("This browser doesn't support desktop alerts.", "error");
    if (!prefs.desktop) {
      const p = await Notification.requestPermission();
      if (p !== "granted") return toast("Desktop alerts are blocked. Allow notifications for this site in your browser settings.", "error");
    }
    prefs.desktop = !prefs.desktop; save(PKEY, prefs); paintPanel();
  } }, `Desktop alerts: ${prefs.desktop ? "on" : "off"}`);
  panel.replaceChildren(
    ...(bigs.length ? [h("div", { class: "notes-head" }, h("b", { text: "Big presales" })),
      ...bigs.map((b) => h("a", { class: "note unread big-note", href: emailLink(b), onclick: () => markSeen([b.id]) },
        h("div", { class: "a", text: `${b.score >= 75 ? "🔥 " : ""}${(b.artists || [])[0] || b.subject}` }),
        h("div", { class: "p up", text: String(b.score) }),
        h("div", { class: "m", text: b.subject || "" })))] : []),
    pushLine(),
    h("div", { class: "notes-head" }, h("b", { text: "New sales" }), h("span", { class: "spacer" }), soundBtn, deskBtn),
    ...(notes.length ? notes.slice(0, 40).map((n) => {
      const up = n.profit >= 0;
      return h("div", { class: `note ${n.read ? "" : "unread"}` },
        h("div", { class: "a", text: n.artist || "Sale" }),
        h("div", { class: `p ${up ? "up" : "down"}`, text: `${up ? "+" : "-"}${fmtMoney(Math.abs(n.profit), true)}` }),
        h("div", { class: "m", text: `${n.qty ? `${n.qty} tickets, ` : ""}${n.venue ? `${n.venue}, ` : ""}${new Date(n.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` }));
    }) : [h("div", { class: "note" }, h("div", { class: "m", text: "New sales will show up here the moment they arrive, while the hub is open." }))]),
    notes.length ? h("div", { class: "notes-head" }, h("button", { type: "button", class: "icon ghost", onclick: () => { notes = []; save(NKEY, notes); paintBell(); paintPanel(); } }, "Clear all")) : "");
}
bell.onclick = (e) => {
  e.stopPropagation();
  const open = panel.classList.toggle("hidden") === false;
  bell.setAttribute("aria-expanded", String(open));
  if (open) { paintPanel(); notes.forEach((n) => (n.read = true)); save(NKEY, notes); paintBell(); }
};
document.addEventListener("click", (e) => { if (!panel.contains(e.target) && e.target !== bell) panel.classList.add("hidden"); });
paintBell();

function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.14;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    });
  } catch {}
}

function announce(r) {
  const profit = Number(r.profit || 0), up = profit >= 0;
  const n = { artist: r.artist, venue: r.venue, qty: r.quantity, profit, roi: r.roi, at: r.sold_at || new Date().toISOString(), read: false };
  notes.unshift(n); notes = notes.slice(0, 100); save(NKEY, notes); paintBell();
  if (!panel.classList.contains("hidden")) paintPanel();
  toast(`${up ? "▲" : "▼"} New sale: ${r.artist || "Unknown"}  ${up ? "+" : "-"}${fmtMoney(Math.abs(profit), true)}${r.roi != null ? ` (${fmtPct(Number(r.roi))})` : ""}`, "sale");
  if (prefs.sound) chime();
  if (prefs.desktop && "Notification" in window && Notification.permission === "granted") {
    pushOn().then((on) => { if (!on) new Notification(`New sale: ${r.artist || "Unknown"}`, { body: `${up ? "+" : "-"}${fmtMoney(Math.abs(profit), true)} profit${r.quantity ? `, ${r.quantity} tickets` : ""}${r.venue ? ` at ${r.venue}` : ""}`, icon: "assets/icon-192.png", tag: `sale-${r.id}` }); }).catch(() => {});
  }
  tapeRows.unshift(r); tapeRows = tapeRows.slice(0, 25); paintTape();
}

/* ---------- live feed ---------- */
const live = $("#live");
addEventListener("hub-changed", () => markPagesOld()); // something was marked done or gone: kept pages reload next time
sb.channel("sales-live")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "sales" }, (p) => {
    const r = p.new || {};
    announce(r);
    mine.onNewSale(r);
    markPagesOld();
  })
  .subscribe((status) => live.classList.toggle("on", status === "SUBSCRIBED"));

// a drop worth a look just landed (Lion Checker via the extension, or Phantom): pop it up right away
sb.channel("drops-live")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "drop_picks" }, (p) => {
    const d = p.new || {};
    if (d.dismissed_at) return;
    const msg = `🎟 ${d.verdict === "good" ? "Drop worth a look" : "Possible drop"}: ${d.artist || ""}${d.section ? ` · sec ${d.section}` : ""}${d.price ? ` · ${fmtMoney(d.price)}` : ""}${d.est_roi ? ` · ~${Math.round(d.est_roi)}% upside` : ""}`;
    toast(msg);
    markPagesOld();
    if (currentKey === "today") route();
  })
  .subscribe();

/* ---------- two separate books: your sales and PLT company sales ---------- */
const mine = makePortfolio({ base: "p", table: "sales", tabs: MY_TABS, showTag: true, inventory: true,
  emptyText: "Open #danielbehnam-sales on discord.com in Chrome, click the ALLPWST Discord Data extension and choose “Sync All History”. Your sales will stream in here." });
const plt = makePortfolio({ base: "plt", table: "plt_sales_clean", tabs: PLT_TABS, showTag: false, inventory: false,
  title: "PLT Sales", subtitle: "Company-wide sales from #plt-sales. Kept completely separate from your own numbers, TAG and inventory.",
  emptyText: "Open #plt-sales on discord.com in Chrome, click the ALLPWST Discord Data extension and choose “Sync All History”. Company sales will appear here, separate from yours." });

/* ---------- routing ---------- */
const views = { connections: renderConnections, notes: renderNotes, goals: renderGoals, playbook: renderPlaybook, search: renderSearch, today: renderToday, codes: renderCodes, logins: renderVault, learning: renderLearning, inventory: renderInventory, spotify: renderSpotify, presales: renderPresales, signups: renderSignups, deals: renderDeals, drops: renderDrops, discord: renderDiscord, dataiq: renderDataiq, shows: renderShows, lookup: renderLookup, sheet: renderSheet, calls: renderCalls, metrics: renderMetrics, market: renderLookup };
// The hub stays open for days, so it looks for a newer version every 10 minutes and when you come back to it.
// It switches over the next time you change pages or return to the tab, never while you're typing.
let update = null;
{
  const bar = h("div", { class: "big-bar worth hidden", role: "status" }); orderBar.after(bar);
  const loaded = Date.parse(document.lastModified) || Date.now();
  let ready = 0, checked = 0;
  const go = () => { try { if (sessionStorage.getItem("hub-ver") === String(ready)) return false; sessionStorage.setItem("hub-ver", String(ready)); } catch {} location.reload(); return true; };
  const typing = () => { const a = document.activeElement; return a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
  const check = async () => {
    if (ready || Date.now() - checked < 60000) return; checked = Date.now();
    try {
      const at = Date.parse((await fetch("app.html", { method: "HEAD", cache: "no-store" })).headers.get("last-modified"));
      if (!(at > loaded + 5000) || Date.now() - at < 11 * 60000) return; // browsers may keep the old files for 10 minutes after an update
      ready = at; update = () => !typing() && go();
      bar.replaceChildren(h("b", { text: "The hub was updated" }), h("span", { text: "It switches over when you change pages." }), h("button", { type: "button", class: "small", text: "Update now", onclick: () => { try { sessionStorage.removeItem("hub-ver"); } catch {} go(); } })); bar.classList.remove("hidden");
    } catch {}
  };
  setInterval(check, 10 * 60000); setTimeout(check, 15000);
  addEventListener("visibilitychange", async () => { if (document.visibilityState !== "visible") return; await check(); if (update) update(); });
}
let cleanup = null, lastKey = "", seq = 0, page = null;
// Pages you've opened stay in memory. Going back to one shows it instantly; if it's more than 2 minutes old it
// quietly refreshes in the background and swaps in when ready. A new sale marks every kept page as old.
const kept = new Map(); // page key -> { el, hash, at, scroll }
const FRESH_MS = 2 * 60 * 1000;
function markPagesOld() { kept.forEach((k) => (k.at = 0)); forgetRecent(); }
async function draw(key, root, rest) {
  return key === "p" ? mine.renderPortfolio(root, rest) : key === "plt" ? plt.renderPortfolio(root, rest) : views[key](root, rest);
}
async function route() {
  if (update && update()) return;
  const my = ++seq;
  const hash = decodeURIComponent(location.hash.slice(1));
  const [top, ...rest] = hash.split("/");
  const key = views[top] ? top : top === "plt" ? "plt" : top === "p" ? "p" : "today";
  if (lastKey && kept.has(lastKey) && lastKey !== key) kept.get(lastKey).scroll = window.scrollY;
  currentKey = key; paintNav(key);
  $("#tape").classList.toggle("hidden", key === "plt"); // your personal ticker stays off the company page
  if (typeof cleanup === "function") cleanup();
  cleanup = null;
  const view = $("#view");
  const k = kept.get(key);
  if (key !== lastKey && k && k.hash === hash) {
    // instant: show the kept page
    page = k.el; view.replaceChildren(page); window.scrollTo(0, k.scroll || 0); lastKey = key;
    if (Date.now() - k.at < FRESH_MS) return;
    const fresh = h("div", { class: "page" });
    try {
      await draw(key, fresh, rest);
      if (my !== seq) return;
      const y = window.scrollY; page = fresh; view.replaceChildren(fresh); window.scrollTo(0, y);
      kept.set(key, { el: fresh, hash, at: Date.now(), scroll: y });
    } catch (err) { console.error(err); }
    return;
  }
  if (key !== lastKey || !page) {
    page = h("div", { class: "page" }, h("div", { class: "empty" }, "Loading…"));
    view.replaceChildren(page);
    window.scrollTo(0, 0);
  }
  lastKey = key;
  const root = page;
  try {
    const c = await draw(key, root, rest);
    if (my === seq) { cleanup = c; if (typeof c !== "function") kept.set(key, { el: root, hash, at: Date.now(), scroll: 0 }); }
    else if (typeof c === "function") c();
  } catch (err) {
    console.error(err);
    if (my === seq) root.replaceChildren(h("div", { class: "card empty" }, h("h2", { text: "Couldn't load this page" }), h("p", { text: err.message || String(err) })));
  }
}
startSortableTables();
// The hub always opens on Today (desktop and the phone home-screen app). A plain refresh keeps the page you're on,
// and coming back after 30+ minutes away also starts you on Today.
{
  const nav = performance.getEntriesByType?.("navigation")?.[0]?.type;
  const go = new URLSearchParams(location.search).get("go"); // opened from a notification
  if (/^[a-z0-9/-]+$/i.test(go || "")) history.replaceState(null, "", `${location.pathname}#${go}`);
  else if (nav !== "reload" && location.hash && !location.hash.startsWith("#today")) history.replaceState(null, "", "#today");
  let hiddenAt = 0;
  addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 30 * 60000 && !location.hash.startsWith("#today")) location.hash = "#today";
  });
}
addEventListener("hashchange", route);
route();
startPush();
