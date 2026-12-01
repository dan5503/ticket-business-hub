// Today: one screen of what needs you now. Every card links to its full page.
import { sb, h, fetchAll, fmtMoney, fmtInt, fmtDate, todayISO } from "./common.js";
import { loadPrefs } from "./layout.js";

const NY = "America/New_York";
const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" });
const when = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: NY });
const sm = (v) => `${v >= 0 ? "+" : "-"}${fmtMoney(Math.abs(v), true)}`;
let showMoney = false;

function until(iso) {
  const ms = Date.parse(iso) - Date.now(), m = Math.round(ms / 60000);
  if (ms < 0) return { t: "live now", c: "up" };
  if (m < 60) return { t: `in ${m} min`, c: "down" };
  if (m < 24 * 60) return { t: `in ${Math.round(m / 60)}h`, c: "meh" };
  return { t: `in ${Math.round(m / 1440)}d`, c: "" };
}

export async function renderToday(root) {
  const now = Date.now(), today = todayISO();
  const in7 = new Date(now + 7 * 86400000).toISOString().slice(0, 10);
  const [orders, upcoming, sales, shows, prefs] = await Promise.all([
    sb.from("order_check").select("id,status,event_name,order_number,account,site,received_at,problems").in("status", ["missing", "mismatch"]).limit(20).then((r) => r.data || []),
    sb.from("deal_emails").select("id,kind,subject,artists,starts_at,ends_at,link,discount,event_name,pinned")
      .eq("done", false).or(`and(kind.in.(presale,onsale,signup),starts_at.gte.${new Date(now - 6 * 3600000).toISOString()},starts_at.lte.${new Date(now + 48 * 3600000).toISOString()}),and(kind.eq.deal,ends_at.gte.${new Date(now).toISOString()},ends_at.lte.${new Date(now + 48 * 3600000).toISOString()})`)
      .limit(80).then((r) => r.data || []),
    fetchAll("sales", "artist,profit,total_cost,quantity,sold_at,sold_date,created_at", "created_at").catch(() => []),
    sb.from("inventory_outlook").select("artist,venue,event_date,remaining_qty,remaining_cost").gte("event_date", today).lte("event_date", in7).gt("remaining_qty", 0).order("event_date").limit(200).then((r) => r.data || []),
    loadPrefs().catch(() => ({})),
  ]);
  const ids = upcoming.map((e) => e.id);
  const scores = ids.length ? new Map(((await sb.from("deal_priority").select("id,score").in("id", ids)).data || []).map((p) => [p.id, p.score])) : new Map();

  // ---------- money ----------
  const dayOf = (r) => (r.sold_at ? nyDay.format(new Date(r.sold_at)) : r.sold_date || nyDay.format(new Date(r.created_at)));
  const todayKey = nyDay.format(new Date()), monthKey = todayKey.slice(0, 7);
  const sum = (rows) => rows.reduce((a, r) => ({ n: a.n + 1, p: a.p + Number(r.profit || 0), t: a.t + Number(r.quantity || 0) }), { n: 0, p: 0, t: 0 });
  const tday = sum(sales.filter((r) => dayOf(r) === todayKey)), tmon = sum(sales.filter((r) => dayOf(r).startsWith(monthKey)));
  const dim = new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0).getDate(), dayNow = Number(todayKey.slice(8, 10)), daysLeft = dim - dayNow + 1;
  const goal = Number(prefs.goal) > 0 ? Number(prefs.goal) : [10000, 25000, 50000, 75000, 100000].find((g) => g > tmon.p) || 100000;
  const need = Math.max(0, goal - tmon.p);

  // ---------- cards ----------
  const card = (title, href, body, cls = "") => h("section", { class: `card today-card ${cls}` },
    h("div", { class: "card-head" }, h("h2", { class: "card-title", text: title }), h("span", { class: "spacer" }), href ? h("a", { class: "small", href, text: "Open ›" }) : ""), body);
  const blocks = [];

  if (orders.length) {
    const item = (o) => h("li", {},
      h("a", { href: "#inventory" }, h("b", { text: o.status === "missing" ? "Not on your orders sheet" : "Doesn't match your sheet" }), ` · ${o.event_name || "Order"} · `, h("span", { class: "num", text: o.order_number || "" })),
      h("span", { class: "sub", text: [o.account, o.site, o.problems].filter(Boolean).join(" · ") }));
    blocks.push(card(`⚠ Needs you now · ${orders.length}`, "#inventory", h("ul", { class: "today-list" }, orders.slice(0, 6).map(item)), "today-alert"));
  }

  const dl = upcoming.map((e) => ({ ...e, score: scores.get(e.id) || 0, at: e.kind === "deal" ? e.ends_at : e.starts_at }))
    .sort((a, b) => (b.score >= 75) - (a.score >= 75) || Date.parse(a.at) - Date.parse(b.at)).slice(0, 8);
  const PAGE = { signup: "#signups", deal: "#deals", presale: "#presales", onsale: "#presales" };
  const VERB = { signup: "Sign-up closes", presale: "Presale", onsale: "On sale", deal: "Deal ends" };
  blocks.push(card("Deadlines · next 48 hours", "#presales", dl.length ? h("ul", { class: "today-list" }, dl.map((e) => {
    const u = until(e.at);
    return h("li", {}, h("a", { href: PAGE[e.kind] || "#presales" },
      e.score >= 75 ? h("span", { class: "pill bad", text: "🔥 Big" }) : e.score >= 50 ? h("span", { class: "pill warn", text: "Worth a look" }) : "",
      " ", h("b", { text: (e.artists || [])[0] || e.event_name || e.subject }), ` · ${VERB[e.kind] || e.kind}${e.discount ? ` (${e.discount})` : ""} `,
      h("span", { class: u.c, text: u.t })), h("span", { class: "sub", text: when(e.at) }));
  })) : h("p", { class: "muted", text: "Nothing starting or closing in the next 48 hours." })));

  const mask = (v) => (showMoney ? v : "••••");
  const eye = h("button", { type: "button", class: "eye small ghost", onclick: () => { showMoney = !showMoney; renderToday(root); } }, showMoney ? "Hide" : "Show");
  const stat = (label, v, sub, c = "") => h("div", { class: "today-stat" }, h("span", { class: "lbl", text: label }), h("b", { class: showMoney ? c : "", text: v }), sub ? h("span", { class: "sub", text: sub }) : "");
  const pct = Math.min(100, Math.max(0, (tmon.p / goal) * 100));
  blocks.push(h("section", { class: "card today-card" },
    h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Money" }), h("span", { class: "spacer" }), eye, h("a", { class: "small", href: "#p/month", text: "Open ›" })),
    h("div", { class: "today-stats" },
      stat("Sold today", mask(sm(tday.p)), `${fmtInt(tday.n)} sale${tday.n === 1 ? "" : "s"} · ${fmtInt(tday.t)} tix`, tday.p >= 0 ? "up" : "down"),
      stat("This month (TAG)", mask(sm(tmon.p)), `${fmtInt(tmon.n)} sales`, tmon.p >= 0 ? "up" : "down"),
      stat(`To ${fmtMoney(goal, true)} goal`, mask(fmtMoney(need, true)), need > 0 ? `${mask(fmtMoney(need / daysLeft, true))}/day for ${daysLeft} day${daysLeft === 1 ? "" : "s"}` : "Goal reached 🎉")),
    h("div", { class: "goal-bar today-goal" }, h("i", { style: { width: showMoney ? `${pct}%` : "0%" } }))));

  const byShow = new Map();
  for (const s of shows) { const k = `${s.event_date}|${s.artist}|${s.venue || ""}`; const g = byShow.get(k) || { ...s, remaining_qty: 0, remaining_cost: 0 }; g.remaining_qty += Number(s.remaining_qty || 0); g.remaining_cost += Number(s.remaining_cost || 0); byShow.set(k, g); }
  const sl = [...byShow.values()].sort((a, b) => a.event_date.localeCompare(b.event_date));
  const tix = sl.reduce((t, s) => t + s.remaining_qty, 0);
  blocks.push(card(`Shows this week · ${fmtInt(tix)} tix still held`, "#inventory", sl.length ? h("ul", { class: "today-list" }, sl.slice(0, 10).map((s) => {
    const days = Math.round((Date.parse(s.event_date + "T12:00:00") - now) / 86400000);
    return h("li", {}, h("span", {}, h("b", { text: s.artist }), ` · ${fmtInt(s.remaining_qty)} tix left`), h("span", { class: `sub ${days <= 2 ? "down" : ""}`, text: `${fmtDate(s.event_date)}${days <= 0 ? " · today" : days === 1 ? " · tomorrow" : ` · in ${days} days`}${s.venue ? ` · ${s.venue}` : ""}` }));
  })) : h("p", { class: "muted", text: "No tickets held for shows in the next 7 days." })));

  // ---------- worth a look: Spotify moves for artists you hold ----------
  const held = [...new Set(((await sb.from("inventory_outlook").select("artist,discord_artist").gte("event_date", today).gt("remaining_qty", 0).limit(1000)).data || []).flatMap((r) => [r.discord_artist, r.artist]).filter(Boolean))];
  let movers = [];
  if (held.length) {
    const short = [...new Set(held.map((n) => n.split(/\s*[:(|]\s*|\s+[-–—]\s+/)[0].trim()).filter((n) => n.length > 1))].slice(0, 300);
    movers = ((await sb.from("spotify_movers").select("name,listeners,daily_change,pct_1d").in("name", short).not("daily_change", "is", null)).data || [])
      .sort((a, b) => Math.abs(b.pct_1d || 0) - Math.abs(a.pct_1d || 0)).slice(0, 4);
  }
  const big = (v) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  blocks.push(card("Worth a look · artists you hold", "#spotify", movers.length ? h("ul", { class: "today-list" }, movers.map((m) => h("li", {},
    h("span", {}, h("b", { text: m.name }), " ", h("span", { class: m.daily_change >= 0 ? "up" : "down", text: `${m.daily_change >= 0 ? "▲ +" : "▼ "}${big(m.daily_change)} Spotify listeners today (${m.pct_1d >= 0 ? "+" : ""}${Number(m.pct_1d).toFixed(1)}%)` })),
    h("span", { class: "sub", text: `${big(m.listeners)} monthly listeners` })))) : h("p", { class: "muted", text: "No big Spotify moves for artists you hold today." })));

  const hello = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: NY });
  root.replaceChildren(
    h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Today" }), h("p", { class: "sub", text: `${hello}. What needs you now. Tap any card to open the full page.` }))),
    h("div", { class: "today-grid" }, blocks));
}
