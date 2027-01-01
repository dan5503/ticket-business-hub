// Market: a mirror of DataPLT (DataIQ, Shows On Sale, Event Lookup, Presale Sheet, Presale Calls, Ticket Metrics).
// Everything here reads the hub's saved copy, so browsing, sorting and filtering never contact DataPLT. Only the Search and
// Refresh buttons ask for something new, and the daily limits for those are enforced in the database.
// Market numbers are shown on their own and never mixed into your sales or PLT's.
import { sb, h, s, fmtInt, fmtMoney, toast, copyText } from "./common.js";
import { exportCsv } from "./dashboard.js";
import { loadPrefs, savePrefs } from "./layout.js";
import { searchName, SAY } from "./market.js";

const NY = "America/New_York";
const lc = (v) => (v || "").trim().toLowerCase();
const nyDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: NY });
const addDay = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const clock = (t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: NY });
const stamp = (t) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: NY });
const link = (href, text, cls) => (/^https?:\/\//i.test(href || "") ? h("a", { class: cls || "", href, target: "_blank", rel: "noopener noreferrer" }, text) : h("span", { class: cls || "" }, text));

/* ---------- shared pieces ---------- */
const FMT = {
  text: (v) => String(v), number: (v) => fmtInt(Number(v)), currency: (v) => fmtMoney(Number(v), true), percent: (v) => `${(Number(v) * 100).toFixed(2)}%`,
  date: (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : `${d.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit" })} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`; }
};
const head = (title, badge, ...right) => h("div", { class: "dp-head" }, h("h1", { text: title }), badge, h("span", { class: "spacer" }), right);
const badge = (text, cls = "") => h("span", { class: `dp-badge ${cls}`, text });
const field = (label, el) => h("label", { class: "dp-f" }, h("span", { text: label }), el);
const blank = (text) => h("p", { class: "dp-empty", text });
const shell = (root, ...kids) => { const w = h("div", { class: "dp" }, kids); root.replaceChildren(w); return w; };

// a sortable table with column groups, a column picker saved to your account, and sticky headers
function grid({ id, cols, rows, sort, onSort, prefs, groups, match, repaint }) {
  const on = prefs.dp_cols?.[id], show = cols.filter((c) => (on ? on.includes(c.k) : !c.off));
  const val = (r, c) => (c.v ? c.v(r) : r[c.k]);
  const by = cols.find((c) => c.k === sort[0]) || show[0], empty = (v) => v == null || v === "";
  const list = [...rows].sort((a, b) => { const x = val(a, by), y = val(b, by); return empty(x) || empty(y) ? empty(x) - empty(y) : (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true, sensitivity: "base" })) * sort[1]; });
  const num = (c) => ["number", "currency", "percent"].includes(c.t);
  const gr = groups ? show.reduce((a, c) => { const l = a[a.length - 1]; if (l && l[0] === c.g) l[1]++; else a.push([c.g, 1]); return a; }, []) : null;
  const cell = (r, c) => {
    const v = val(r, c);
    if (c.render) return h("td", { class: num(c) ? "r" : "" }, c.render(r, v));
    if (c.t === "link") return h("td", {}, v ? link(v, "Open ↗", "dp-link") : h("span", { class: "dp-no", text: "-" }));
    if (empty(v)) return h("td", { class: num(c) ? "r" : "" }, h("span", { class: "dp-no", text: "-" }));
    const cls = c.t === "percent" ? (v > 0 ? "up" : v < 0 ? "down" : "") : c.green ? "dp-green" : c.name ? "dp-name" : "";
    return h("td", { class: `${num(c) ? "r" : ""} ${cls}`, title: c.t === "text" ? String(v) : null, text: FMT[c.t || "text"](v) });
  };
  const pick = h("details", { class: "dp-pick" }, h("summary", { text: `Columns (${show.length}/${cols.length})` }), h("div", { class: "dp-pop" }, cols.map((c) => h("label", {}, h("input", { type: "checkbox", checked: show.includes(c), onchange: (e) => {
    const cur = new Set(show.map((x) => x.k)); e.target.checked ? cur.add(c.k) : cur.delete(c.k); if (!cur.size) return;
    (prefs.dp_cols ||= {})[id] = cols.filter((x) => cur.has(x.k)).map((x) => x.k); savePrefs(); repaint();
  } }), c.l)), h("button", { type: "button", class: "small ghost", onclick: () => { if (prefs.dp_cols) delete prefs.dp_cols[id]; savePrefs(); repaint(); } }, "Back to standard")));
  const table = h("div", { class: "dp-scroll" }, h("table", { class: "dp-table" }, h("thead", {}, gr ? h("tr", { class: "dp-groups" }, gr.map(([g, n]) => h("th", { colspan: n, text: g }))) : null,
    h("tr", {}, show.map((c) => { const act = by === c, go = () => onSort(act ? [c.k, -sort[1]] : [c.k, num(c) ? -1 : 1]); return h("th", { class: `${num(c) ? "r" : ""} ${act ? "on" : ""}`, scope: "col", tabindex: "0", "aria-sort": act ? (sort[1] > 0 ? "ascending" : "descending") : "none", onclick: go, onkeydown: (e) => e.key === "Enter" && go() }, c.l, act ? (sort[1] > 0 ? " ↑" : " ↓") : ""); }))),
    h("tbody", {}, list.map((r) => h("tr", { class: match && match(r) ? "dp-match" : "" }, show.map((c) => cell(r, c)))))));
  return { table, pick, csv: () => exportCsv(show.map((c) => [c.k, c.l]), list.map((r) => Object.fromEntries(show.map((c) => [c.k, val(r, c)]))), id) };
}
function multi(label, options, chosen, onChange, show = (o) => o) {
  const sum = h("summary"), name = () => { sum.textContent = chosen.size ? `${label} (${chosen.size})` : label; box.classList.toggle("on", chosen.size > 0); };
  const box = h("details", { class: "dp-pick left" }, sum, h("div", { class: "dp-pop" }, options.map((o) => h("label", {}, h("input", { type: "checkbox", checked: chosen.has(o), onchange: (e) => { e.target.checked ? chosen.add(o) : chosen.delete(o); name(); onChange?.(); } }), show(o))), h("button", { type: "button", class: "small ghost", onclick: () => { chosen.clear(); box.querySelectorAll("input").forEach((i) => (i.checked = false)); name(); onChange?.(); } }, "Clear")));
  name(); return box;
}
document.addEventListener("click", (e) => document.querySelectorAll(".dp-pick[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));

/* ---------- searches ---------- */
const FULL = "id,kind,q,params,reason,status,created_at,done_at,dataiq,ticketmetric,extra,error", LITE = "id,kind,q,params,reason,status,created_at,done_at,error";
const listOf = (kind) => { const q = sb.from("market_checks").select(LITE).eq("kind", kind).neq("status", "expired"); return (kind === "lookup" ? q.or("reason.neq.auto,q.neq.") : q).order("created_at", { ascending: false }).limit(60).then((r) => (r.data || []).filter((c) => c.kind === kind)); }; // automatic venue and city sweeps are found by searching, not listed
const cache = new Map();
async function full(id) { if (!cache.has(id)) { const { data } = await sb.from("market_checks").select(FULL).eq("id", id).maybeSingle(); if (!data || data.status !== "done") return data; cache.set(id, data); } return cache.get(id); }
const budget = () => sb.rpc("market_status").then((r) => r.data, () => null);
const left = (st) => (!st ? "" : st.paused_until ? `Paused until ${stamp(st.paused_until)}, because a search was turned away.` : `${Math.max(0, st.cap - st.used)} of ${st.cap} searches left today`);
async function run(kind, q, params) {
  const { data, error } = await sb.rpc("market_search", { p_kind: kind, p_q: q, p_params: params });
  if (error) { toast("Couldn't start that search. Try again.", "error"); return null; }
  if (SAY[data.status]) { toast(SAY[data.status](data), "error"); return null; }
  if (data.status === "saved") toast("Already searched recently, so here's the saved answer.");
  else window.postMessage({ type: "hub-market-go" }, location.origin);
  return data.id;
}
// shared page logic for the three search tabs: pick a saved search, run a new one, wait for the answer
async function searchPage(root, { kind, form, draw, start }) {
  let list = [], st = null, cur = null, dead = false, timer = null;
  const out = h("div", { class: "dp-out" }), note = h("span", { class: "dp-left" }), saved = h("select", { "aria-label": "Saved searches", onchange: (e) => open(Number(e.target.value)) });
  const api = { note, saved: field("Saved searches", saved), go: async (q, params) => { const id = await run(kind, q, params); if (id && !dead) await refresh(id); }, repaint: () => paint(), show: (c) => { cur = c; clearTimeout(timer); paint(); } };
  form(api);
  const label = (c) => `${[c.q, kind === "lookup" && c.params?.venue].filter(Boolean).join(" · ") || "All events"} · ${stamp(c.done_at || c.created_at)}${c.reason === "auto" ? " · automatic" : c.reason === "seen" ? " · from DataPLT" : ""}`;
  function paint() {
    if (dead) return;
    note.textContent = left(st);
    const ok = list.filter((c) => c.status === "done" || c.id === cur?.id);
    saved.replaceChildren(...(ok.length ? ok : [null]).map((c) => (c ? h("option", { value: c.id, selected: c.id === cur?.id, text: label(c) }) : h("option", { text: "None yet" }))));
    out.replaceChildren(...[!cur ? blank("Nothing saved yet. Run a search above.") : cur.status === "failed" ? blank(`That search didn't work: ${cur.error || "no answer"}.`) : cur.status !== "done" ? blank("Searching… this can take up to a minute. Your computer needs Chrome open and signed in.") : draw(cur, api)].flat().filter(Boolean));
  }
  async function open(id) { cur = await full(id); paint(); wait(); }
  function wait() { clearTimeout(timer); if (!dead && cur && (cur.status === "queued" || cur.status === "running")) timer = setTimeout(async () => { cur = await full(cur.id); if (cur?.status === "done" || cur?.status === "failed") { [list, st] = await Promise.all([listOf(kind), budget()]); } paint(); wait(); }, 3000); }
  async function refresh(id) {
    [list, st] = await Promise.all([listOf(kind), budget()]);
    const pick = id ? { id } : start ? await start(list, api) : list.find((c) => c.status === "done") || list.find((c) => c.status !== "failed");
    cur = pick ? (pick.saved ? pick : await full(pick.id)) : null; paint(); wait();
  }
  root.querySelector(".dp").append(out); await refresh();
  return () => { dead = true; clearTimeout(timer); };
}

/* ---------- DataIQ ---------- */
const C = (k, l, t = "text", g = "", o = {}) => ({ k, l, t, g, ...o });
const IQ = [C("name", "Event name", "text", "Event", { name: true }), C("venue", "Venue name", "text", "Event"), C("city", "City", "text", "Event"), C("state", "State", "text", "Event"), C("date", "Event date", "date", "Event"),
  C("tn_listings_qty", "Qty of tickets on TN", "number", "Listings"), C("tn_get_in", "TN get in", "currency", "Get-in"), C("sales_qty_CD", "Qty sold today", "number", "Sales"), C("sales_qty_3_day", "Qty sold prior 3", "number", "Sales"), C("sales_qty_7_day", "Qty sold prior 7", "number", "Sales"),
  C("sales_qty_14_day", "Qty sold prior 14", "number", "Sales"), C("sales_qty_30_day", "Qty sold prior 30", "number", "Sales"), C("sales_total_qty", "Total qty sold", "number", "Sales", { green: true }), C("sales_total_sales", "Total sales volume", "currency", "Sales", { green: true }), C("atp", "ATP", "currency", "Sales"),
  C("sales_atp_change_1_day", "ATP change 1 day", "percent", "Price change"), C("sales_atp_change_7_day", "ATP change 7 day", "percent", "Price change"), C("sales_atp_change_30_day", "ATP change 30 day", "percent", "Price change"),
  C("venue_max_capacity", "Venue capacity", "number", "More", { off: true }), C("pre_sale", "Presale", "date", "More", { off: true }), C("pub_sale", "Public on sale", "date", "More", { off: true }), C("td_listings_qty", "Qty on TM+", "number", "More", { off: true }), C("sg_listings_qty", "Qty on SG", "number", "More", { off: true }), C("b2b_listings_qty", "Qty on B2B", "number", "More", { off: true }),
  C("td_get_in", "TM+ get in", "currency", "More", { off: true }), C("sg_get_in", "SG get in (before fees)", "currency", "More", { off: true }), C("b2b_get_in", "B2B get in", "currency", "More", { off: true })];
const CATS = { Concert: "Adult Contemporary|Alternative|Blues And Jazz|City|Classical|Country And Folk|Dance/Electronica|Hard Rock|K-Pop|Latin Music|Music Festivals|New Age|Other Concerts|Pop|Rap/Hip Hop|R&B|Reggae|Rock|World Music",
  Sport: "Baseball|Basketball|Boxing And Fighting|College|Extreme Sports|Football|Gymnastics|Hockey|Horse Racing|Lacrosse|Minor League Baseball|Mlb Baseball|Mls|Motorsports|Nascar Racing|Nba Basketball|Ncaa Basketball|Ncaa Football|Ncaa Womens Basketball|Nfl Football|Nhl Hockey|Other Sports|Pga Golf|Racing|Rodeo|Rugby|Skating|Soccer|Softball|Tennis|Ufl|Volleyball|Wnba|Wrestling|Wwe",
  Theater: "Arts And Theater|Ballet And Dance|Broadway|Circus|Cirque|Comedy|Family|Magic|Musical|Off-Broadway|Opera|Other Theater|Podcast|Public Speaking", Other: "Other" };
const CAT_LIST = Object.entries(CATS).flatMap(([g, l]) => l.split("|").map((x) => `${g}__${x}`));

function trend(plot) {
  const W = 1100, H = 250, L = 52, R = 48, B = 26, T = 10, max = Math.max(1, ...plot.map((p) => p.count || 0)), pm = Math.max(1, ...plot.map((p) => p.avg || 0)) * 1.1, bw = (W - L - R) / plot.length;
  const x = (i) => L + bw * (i + 0.5), y = (v, m) => H - B - ((H - B - T) * v) / m, day = (d) => new Date(String(d).slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const el = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "dp-chart", role: "img", "aria-label": "Tickets sold per day with average price" },
    [0, 0.25, 0.5, 0.75, 1].map((f) => s("g", {}, s("line", { x1: L, x2: W - R, y1: y(f, 1), y2: y(f, 1), class: "gl" }), s("text", { x: L - 6, y: y(f, 1) + 4, "text-anchor": "end" }, fmtInt(max * f)), s("text", { x: W - R + 6, y: y(f, 1) + 4 }, `$${Math.round(pm * f)}`))),
    plot.map((p, i) => s("rect", { x: x(i) - bw * 0.38, width: bw * 0.76, y: y(p.count || 0, max), height: Math.max(0, H - B - y(p.count || 0, max)), rx: 2, class: "bar" })),
    s("polyline", { class: "ln", points: plot.map((p, i) => `${x(i).toFixed(1)},${y(p.avg || 0, pm).toFixed(1)}`).join(" ") }), s("polyline", { class: "ln2", points: plot.map((p, i) => `${x(i).toFixed(1)},${y(p.min || 0, pm).toFixed(1)}`).join(" ") }),
    plot.map((p, i) => (i % Math.ceil(plot.length / 14) === 0 ? s("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, day(p.interval)) : null)),
    plot.map((p, i) => s("rect", { x: L + bw * i, width: bw, y: T, height: H - B - T, class: "hit" }, s("title", {}, `${day(p.interval)}: ${fmtInt(p.count)} tickets sold, average ${fmtMoney(p.avg)}, lowest ${fmtMoney(p.min)}`))));
  return el;
}
export async function renderDataiq(root) {
  const prefs = await loadPrefs(); let sort = ["sales_qty_3_day", -1]; const cats = new Set(), lgs = new Set();
  const inp = (ph, type = "text") => h("input", { type, placeholder: ph }), ev = inp("Event name…"), pf = inp("Performer…"), vn = inp("Venue…"), ct = inp("City…"), a = inp("", "date"), b = inp("", "date"), park = h("input", { type: "checkbox" });
  shell(root);
  return searchPage(root, { kind: "dataiq", form(api) {
    const reset = () => { [ev, pf, vn, ct, a, b].forEach((x) => (x.value = "")); park.checked = false; cats.clear(); lgs.clear(); catBox.replaceChildren(...mk()); };
    const mk = () => [field("League", multi("Leagues", ["MLB", "MLS", "NBA", "NCAA Football", "NFL", "NHL"], lgs)), field("Category", multi("Categories", CAT_LIST, cats, null, (o) => o.replace("__", ": ")))], catBox = h("span", { class: "dp-in" }, mk());
    root.querySelector(".dp").append(head("DataIQ Sales Analytics", null, api.note, api.saved), h("form", { class: "dp-bar", onsubmit: (e) => { e.preventDefault();
      const p = { event: ev.value.trim(), performer: pf.value.trim(), venue: vn.value.trim(), city: ct.value.trim(), leagues: lgs.size ? [...lgs] : null, categories: cats.size ? [...cats] : null, from: a.value, to: b.value, parking: park.checked || null, sort: "sales_qty_3_day" };
      Object.keys(p).forEach((k) => { if (!p[k]) delete p[k]; });
      api.go([p.event, p.performer, p.venue, p.city, p.leagues?.join(", "), p.categories && `${p.categories.length} categories`].filter(Boolean).join(" · ") || "Best sellers", p); } },
      field("Event name", ev), field("Performer", pf), field("Venue", vn), field("City", ct), catBox, field("Event date from", a), field("to", b), h("label", { class: "dp-chk" }, park, "Parking"), h("button", { type: "submit", class: "primary" }, "Search"), h("button", { type: "button", class: "ghost", onclick: reset }, "Reset")));
  }, draw(c, api) {
    const ex = (c.extra?.exchanges || []).filter((e) => e.sales > 0).sort((x, y) => y.sales - x.sales), top = Math.max(1, ...ex.map((e) => e.sales)), g = grid({ id: "dataiq", cols: IQ, rows: c.dataiq || [], sort, onSort: (x) => { sort = x; api.repaint(); }, prefs, repaint: api.repaint });
    return [h("div", { class: "dp-charts" }, h("section", { class: "dp-card" }, h("h2", { text: "Sales by Exchange" }), ex.length ? ex.map((e) => h("div", { class: "dp-ex", title: fmtMoney(e.sales) }, h("span", { text: e.exchange }), h("i", {}, h("b", { style: { width: `${(e.sales / top) * 100}%` } })), h("em", { text: `$${(e.sales / 1e6).toFixed(e.sales > 1e7 ? 0 : 1)}m` }))) : blank("Not saved for this search.")),
      h("section", { class: "dp-card" }, h("div", { class: "dp-ct" }, h("h2", { text: `Sales Trend · ${c.q || "All events"}` }), h("span", { class: "k1", text: "— ATP" }), h("span", { class: "k2", text: "— Lowest sale" }), h("span", { class: "k3", text: "■ Total tickets sold" })), c.extra?.chart?.length ? h("div", { class: "dp-cs" }, trend(c.extra.chart)) : blank("Not saved for this search."))),
      h("div", { class: "dp-tools" }, h("span", { class: "dp-left", text: `Showing ${fmtInt((c.dataiq || []).length)}${c.extra?.count > (c.dataiq || []).length ? ` of ${fmtInt(c.extra.count)}` : ""} events` }), h("span", { class: "spacer" }), h("button", { type: "button", class: "small", onclick: g.csv }, "Export CSV"), g.pick), g.table];
  } });
}

/* ---------- Ticket Metrics + Event Lookup ---------- */
// TicketMetric only has SeatGeek with fees in it; same formula as private.sg_base() in the database
const withBase = (rows) => (rows || []).map((r) => { const p = Number(r.sg_listing_lowest_price_with_fees); return p > 0 ? { ...r, sg_base: Math.round(Math.max(p < 62 ? (p - 5.5) / 1.15 : (p - 2.6) / 1.166, 1) * 100) / 100 } : r; });
const TM = [C("name", "Event name", "text", "Event", { name: true }), C("venueName", "Venue", "text", "Event"), C("city", "City", "text", "Event"), C("venueStateCode", "State", "text", "Event"), C("event_date", "Event date", "date", "Event"), C("capacity", "Capacity", "number", "Event"), C("primaryTicketsCount", "TM primary avail", "number", "Event"),
  C("combined_sold_24h_total_sold", "Agg. 1D+", "number", "Aggregate"), C("combined_sold_3d_total_sold", "Agg. 3D+", "number", "Aggregate"), C("combined_sold_7d_total_sold", "Agg. 7D+", "number", "Aggregate"), C("combined_sold_14d_total_sold", "Agg. 14D+", "number", "Aggregate"), C("combined_sold_30d_total_sold", "Agg. 30D+", "number", "Aggregate"), C("combined_sold_all_time_total_sold", "Agg. sold", "number", "Aggregate"), C("combined_sold_all_time_avg_price", "Agg. ATP", "currency", "Aggregate"),
  C("stubhub_url", "StubHub", "link", "Links"), C("ticketmaster_url", "Ticketmaster", "link", "Links"),
  C("primary_sold_percentage", "TM % sold", "number", "More", { off: true }), C("tm_price_min", "TM price min", "currency", "More", { off: true }), C("tm_price_max", "TM price max", "currency", "More", { off: true }), C("resale_tickets_count", "TM resale avail", "number", "More", { off: true }), C("resale_minimum_price", "TM resale min", "currency", "More", { off: true }),
  C("sh_listing_get_in_price2", "SH get-in (2+, before fees)", "currency", "More", { off: true }), C("sh_listing_tickets_count", "SH available", "number", "More", { off: true }), C("sg_base", "SG get-in (before fees, est.)", "currency", "More", { off: true }), C("sg_listing_num_tickets", "SG available", "number", "More", { off: true }), C("combined_sold_7d_avg_price", "Agg. ATP 7D", "currency", "More", { off: true }), C("combined_sold_all_time_total_amount", "Agg. revenue", "currency", "More", { off: true }), C("seatgeek_url", "SeatGeek", "link", "More", { off: true })];
export async function renderMetrics(root) {
  const prefs = await loadPrefs(); let sort = ["combined_sold_24h_total_sold", -1]; const cats = new Set();
  const ev = h("input", { type: "text", placeholder: "Event name contains…" }), vn = h("input", { type: "text", placeholder: "Venue or city…" }), d = () => h("input", { type: "date" }), a = d(), b = d(), sa = d(), sb2 = d();
  shell(root);
  return searchPage(root, { kind: "ticketmetric", form(api) {
    root.querySelector(".dp").append(head("Ticket Metrics", badge("Sales Pro"), api.note, api.saved), h("form", { class: "dp-bar", onsubmit: (e) => { e.preventDefault();
      const p = { event: ev.value.trim(), venue: vn.value.trim(), categories: cats.size ? [...cats] : null, from: a.value, to: b.value, sale_from: sa.value, sale_to: sb2.value, sort: "combined_sold_24h_total_sold" }; Object.keys(p).forEach((k) => { if (!p[k]) delete p[k]; });
      api.go([p.event, p.venue, p.categories?.join(", ")].filter(Boolean).join(" · ") || "Best sellers", p); } },
      field("Event", ev), field("Venue / City", vn), field("Event date from", a), field("to", b), field("Sale start from", sa), field("to", sb2), field("Category", multi("Categories", ["Concert", "Sports", "Theater", "Festival", "Add-On"], cats)), h("button", { type: "submit", class: "primary" }, "Search")));
  }, draw(c, api) {
    const rows = withBase(c.ticketmetric), g = grid({ id: "ticketmetrics", cols: TM, rows, sort, onSort: (x) => { sort = x; api.repaint(); }, prefs, groups: true, repaint: api.repaint });
    return [h("div", { class: "dp-tools" }, h("span", { class: "dp-green", text: `Sales Pro · ${fmtInt(rows.length)}${c.extra?.count > rows.length ? ` of ${fmtInt(c.extra.count)}` : ""} events` }), h("span", { class: "spacer" }), h("button", { type: "button", class: "small", onclick: g.csv }, "Export CSV"), g.pick), g.table];
  } });
}
// shows already picked up by any earlier search, so looking them up again costs nothing
async function fromSaved(q, v) {
  const { data: d } = await sb.rpc("market_saved", { p_q: searchName(q), p_venue: v }).then((r) => r, () => ({}));
  return d?.n ? { id: 0, saved: true, status: "done", q, params: v ? { venue: v } : {}, done_at: d.at, oldest: d.oldest, dataiq: d.dataiq, ticketmetric: d.ticketmetric } : null;
}
export async function renderLookup(root, args = []) {
  const prefs = await loadPrefs(), want = decodeURIComponent(args[0] || ""); let s1 = ["sales_total_qty", -1], s2 = ["combined_sold_all_time_total_sold", -1];
  const ar = h("input", { type: "search", placeholder: "Artist or event name…", value: want }), vn = h("input", { type: "text", placeholder: "Venue or city…" });
  shell(root);
  return searchPage(root, { kind: "lookup", start: (list) => { const n = lc(searchName(want)), hit = want && list.find((c) => c.status !== "failed" && [n, lc(want)].includes(lc(c.q))); return want ? hit || fromSaved(want, "") : list.find((c) => c.status === "done"); }, form(api) {
    root.querySelector(".dp").append(head("Event Lookup", h("span", { class: "dp-left", text: "DataIQ and TicketMetric side by side" }), api.note, api.saved), h("form", { class: "dp-bar", onsubmit: async (e) => { e.preventDefault(); const q = ar.value.trim(), v = vn.value.trim(); if (q.length < 3 && v.length < 3) return toast("Type at least 3 letters.", "error"); const s = await fromSaved(q, v); s ? api.show(s) : api.go(q, v ? { venue: v } : {}); } },
      field("Artist / Event", ar), field("Venue / City", vn), h("button", { type: "submit", class: "primary" }, "Search"), h("button", { type: "button", class: "ghost", onclick: () => { ar.value = vn.value = ""; ar.focus(); } }, "Clear")));
  }, draw(c, api) {
    const old = (l) => l && l[0] && "d" in l[0]; // an early check saved in a shorter format
    const iq = old(c.dataiq) ? c.dataiq.map((e) => ({ name: e.n, venue: e.v, city: e.c, state: e.st, date: e.d, atp: e.avg, sales_total_qty: e.sold, sales_qty_7_day: e.s7, sales_qty_30_day: e.s30, sg_get_in: e.sgg, sg_listings_qty: e.sgl })) : c.dataiq || [];
    const tm = old(c.ticketmetric) ? c.ticketmetric.map((e) => ({ name: e.n, venueName: e.v, city: e.c, venueStateCode: e.st, event_date: e.d, combined_sold_all_time_avg_price: e.avg, combined_sold_all_time_total_sold: e.sold, combined_sold_7d_total_sold: e.s7, combined_sold_30d_total_sold: e.s30, primaryTicketsCount: e.left })) : withBase(c.ticketmetric);
    const part = (title, ok, id, cols, rows, sort, set) => { const g = grid({ id, cols, rows, sort, onSort: (x) => { set(x); api.repaint(); }, prefs, groups: true, repaint: api.repaint }); return h("section", {}, h("div", { class: "dp-tools" }, h("h2", { text: title }), h("span", { class: "dp-left", text: ok ? `${fmtInt(rows.length)} events` : "Didn't answer this time" }), h("span", { class: "spacer" }), h("button", { type: "button", class: "small", onclick: g.csv }, "Export CSV"), g.pick), rows.length ? g.table : blank(`No ${title} events match. Try just the artist name.`)); };
    const again = c.saved && h("p", { class: "dp-tools" }, h("span", { class: "dp-left", text: `From saved searches, checked ${stamp(c.oldest)}${c.oldest === c.done_at ? "" : ` to ${stamp(c.done_at)}`}. There may be more shows.` }), h("button", { type: "button", class: "small", onclick: () => api.go(c.q, c.params) }, "Search live"));
    return [again, part("DataIQ", c.dataiq, "lookup_dataiq", IQ, iq, s1, (x) => (s1 = x)), part("TicketMetric", c.ticketmetric, "lookup_ticketmetric", TM, tm, s2, (x) => (s2 = x))];
  } });
}

/* ---------- Shows On Sale ---------- */
const TINT = { "TM US": "green", "TM CA": "yellow", AXS: "blue", SeatGeek: "orange", Evenue: "red" };
const WIN = [["0", "Today", 0, 0], ["1", "Tomorrow", 1, 1], ["3", "Next 3 days", 0, 2], ["7", "Next 7 days", 0, 7], ["-1", "Yesterday", -1, -1], ["-7", "Past 7 days", -7, -1]];
const SALE = [["any", "Pre, Public or Post"], ["pre", "Presales only"], ["pub", "Public sales only"]];
// "Amex pass = 800, Artist pass = DARKSKY" -> separate copy buttons; "No Password Required" stays plain text
export function passwords(row) {
  const t = row.presale_password || "";
  if (!t) return row.previous_passwords?.length ? h("span", { class: "dp-prev", text: `before: ${row.previous_passwords.join(", ")}` }) : h("span", { class: "dp-no", text: "-" });
  const parts = t.split(/,\s*(?=[^,=]+=)/).map((x) => x.split(/\s*=\s*/)), plain = (v) => /^(no password|n\/?a|tbd|tba|unique|see )/i.test(v.trim());
  return h("span", { class: "dp-pw" }, parts.map(([a, ...b]) => { const v = b.length ? b.join("=") : a, code = v.replace(/\s*\((un)?confirmed\)\s*$/i, ""); return h("span", {}, b.length ? h("small", { text: a }) : null, plain(v) ? h("span", { text: v }) : h("button", { type: "button", class: "dp-code", title: "Copy", onclick: (e) => { e.stopPropagation(); copyText(code, "Password copied"); } }, v)); }),
    row.previous_passwords?.length ? h("span", { class: "dp-prev", text: `before: ${row.previous_passwords.join(", ")}` }) : null);
}
const histKey = (n) => lc(searchName(n));
let histP = null;
const history = () => (histP ||= (async () => { const m = new Map(); for (let i = 0; i < 20; i++) { const { data } = await sb.from("artist_hist_cache").select("k,my_n,my_roi,plt_n,plt_roi").order("k").range(i * 1000, i * 1000 + 999); (data || []).forEach((r) => m.set(r.k, r)); if (!data || data.length < 1000) break; } return m; })().catch(() => { histP = null; return new Map(); }));
export const showHist = (m, name) => { const k = histKey(name); return m.get(k) || m.get(k.replace(/^the /, "")) || m.get(`the ${k}`) || null; };
const roi = (v) => (v == null ? "" : ` at ${Math.round(v)}%`);
const histCell = (r) => (r && (r.my_n || r.plt_n) ? h("span", { class: "dp-hist" }, r.my_n ? h("span", { class: r.my_roi > 0 ? "up" : "down", text: `You ${fmtInt(r.my_n)}${roi(r.my_roi)}` }) : null, r.plt_n ? h("span", { class: r.plt_roi > 0 ? "up" : "down", text: `PLT ${fmtInt(r.plt_n)}${roi(r.plt_roi)}` }) : null) : h("span", { class: "dp-no", text: "-" }));

export async function renderShows(root) {
  const prefs = await loadPrefs(), hist = await history(), ui = (prefs.dp_shows ||= { win: "0", sale: "any", grouped: true }); prefs.dp_star ||= [];
  const today = nyDay(Date.now()); let rows = [], pull = null, first = null, st = null, q = "", dead = false, fresh = false; const src = new Set(), cat = new Set(), state = new Set(), closed = new Set(); let hide = new Set(), tmOnly = false, hot = false, sort = ["name", 1], timer = null;
  const w = shell(root), box = h("div", { class: "dp-out" }), when = badge("Loading…"), info = h("span", { class: "dp-left" }), btn = h("button", { type: "button", class: "primary", onclick: pullNow }, "Refresh now");
  const find = h("input", { type: "search", placeholder: "Filter event, venue, city, source…", oninput: () => { q = lc(find.value); paint(); } }), filters = h("div", { class: "dp-chips" }), sel = (opts, v, fn) => h("select", { onchange: (e) => fn(e.target.value) }, opts.map(([k, t]) => h("option", { value: k, selected: k === v, text: t })));
  w.append(head("Shows On Sale", when, info, btn), h("div", { class: "dp-bar" }, field("Date window", sel(WIN, ui.win, (v) => { ui.win = v; savePrefs(); load(); })), field("Sale type", sel(SALE, ui.sale, (v) => { ui.sale = v; savePrefs(); paint(); })), h("div", { class: "dp-f grow" }, h("span", { text: "Search" }), find)), filters, box);
  const range = () => { const x = WIN.find((o) => o[0] === ui.win) || WIN[0]; return [addDay(today, x[2]), addDay(today, x[3])]; };
  async function load() {
    const [a, b] = range(), lo = new Date(`${a}T00:00:00-05:00`).getTime() - 3600e3, hi = new Date(`${b}T23:59:59-05:00`).getTime() + 3600e3, L = new Date(lo).toISOString(), H = new Date(hi).toISOString(); let all = [];
    for (let i = 0; i < 6; i++) { const { data, error } = await sb.from("dp_shows").select("id,row,pre_at,pub_at,first_seen,last_seen").or(`and(pre_at.gte.${L},pre_at.lte.${H}),and(pub_at.gte.${L},pub_at.lte.${H})`).order("id").range(i * 1000, i * 1000 + 999); if (error) break; all = all.concat(data); if (data.length < 1000) break; }
    const [p, f, s2] = await Promise.all([sb.from("dp_pulls").select("id,reason,status,created_at,done_at,found,added,error").order("created_at", { ascending: false }).limit(12).then((r) => r.data || []), sb.from("dp_pulls").select("done_at").eq("status", "done").order("done_at").limit(1).then((r) => r.data?.[0]), budget()]);
    if (dead) return; rows = all; pull = p; first = f; st = s2; paint(); later();
  }
  const busy = () => pull?.some((p) => p.status === "queued" || p.status === "running");
  function later() { clearTimeout(timer); if (!dead) timer = setTimeout(load, busy() ? 4000 : 5 * 60000); }
  async function pullNow() {
    btn.disabled = true; const { data, error } = await sb.rpc("dp_pull_request");
    if (error) toast("Couldn't ask for a refresh. Try again.", "error"); else if (data.status === "limit") toast(`That's today's ${data.cap} extra refreshes used. It still refreshes by itself.`, "error"); else if (data.status === "paused") toast("Refreshes are paused for a day because DataPLT turned one away.", "error"); else if (data.status === "fresh") toast("It refreshed in the last 15 minutes, so this is current."); else window.postMessage({ type: "hub-shows-go" }, location.origin);
    await load();
  }
  // the sale time that puts a show in the chosen window
  const saleOf = (r) => { const [a, b] = range(), t = [ui.sale !== "pub" && r.pre_at, ui.sale !== "pre" && r.pub_at].filter((x) => x && nyDay(x) >= a && nyDay(x) <= b).sort(); return t[0] || null; };
  const isNew = (r) => first && Date.parse(r.first_seen) > Date.parse(first.done_at) + 60000 && Date.now() - Date.parse(r.first_seen) < 24 * 3600e3;
  const starred = (r) => prefs.dp_star.some((x) => x.id === r.id);
  const star = (r) => { const i = prefs.dp_star.findIndex((x) => x.id === r.id); if (i < 0) prefs.dp_star.push({ id: r.id, n: r.row.event_name, at: saleOf(r), v: r.row.venue, u: r.row.ticket_url, p: r.row.presale_password || "" }); else prefs.dp_star.splice(i, 1); savePrefs(); paint(); };
  const good = (r) => { const x = showHist(hist, r.row.event_name); return !!x && ((x.my_n >= 5 && x.my_roi > 0) || (x.plt_n >= 20 && x.plt_roi > 0)); };
  const COLS = [["name", "Event name", (r) => r.row.event_name], ["date", "Event date", (r) => Date.parse(String(r.row.event_date || "").replace(/(\d)(AM|PM)/i, "$1 $2")) || null], ["venue", "Venue", (r) => r.row.venue], ["city", "City", (r) => r.row.city], ["state", "State", (r) => r.row.state], ["hist", "Your history · PLT's", (r) => { const x = showHist(hist, r.row.event_name); return x ? (x.my_n || 0) * 1000 + (x.plt_n || 0) : null; }], ["pre", "Presale (ET)", (r) => r.pre_at], ["pname", "Presale name", (r) => r.row.presale_name], ["pw", "Password", (r) => r.row.presale_password], ["pub", "Public sale (ET)", (r) => r.pub_at], ["price", "Price", (r) => r.row.price_range], ["cap", "Capacity", (r) => Number(String(r.row.venue_capacity || "").replace(/,/g, "")) || null], ["lim", "Limit", (r) => Number(r.row.ticket_limit) || null], ["src", "Source", (r) => r.row.ticket_source], ["added", "Added", (r) => Date.parse(String(r.row.date_added || "").replace(",", "")) || null]];
  function paint() {
    if (dead) return;
    const last = pull?.find((p) => p.status === "done"), fail = pull?.[0]?.status === "failed" ? pull[0] : null; btn.disabled = busy(); btn.textContent = busy() ? "Refreshing…" : "Refresh now";
    when.textContent = last ? `Updated ${stamp(last.done_at)} ET` : "Not loaded yet"; when.className = `dp-badge ${last && Date.now() - Date.parse(last.done_at) < 14 * 3600e3 ? "ok" : ""}`;
    const inWin = rows.filter((r) => saleOf(r)), uniq = (k) => [...new Set(inWin.map((r) => r.row[k]).filter(Boolean))].sort();
    const flip = (label, on, fn) => h("button", { type: "button", class: `dp-tog ${on ? "on" : ""}`, "aria-pressed": String(on), onclick: () => { fn(); paint(); } }, label);
    const list = inWin.filter((r) => { const x = r.row; return (!tmOnly || /^TM /.test(x.ticket_source || "")) && !hide.has(x.ticket_source) && (!src.size || src.has(x.ticket_source)) && (!cat.size || cat.has(x.event_type)) && (!state.size || state.has(x.state)) && (!hot || good(r)) && (!q || [x.event_name, x.venue, x.city, x.state, x.ticket_source, x.presale_name].some((v) => lc(v).includes(q))); });
    if (!filters.contains(document.activeElement) || !filters.querySelector("details[open]")) filters.replaceChildren(multi("Source", uniq("ticket_source"), src, paint), flip("Hide AXS", hide.has("AXS"), () => (hide.has("AXS") ? hide.delete("AXS") : hide.add("AXS"))), flip("Hide Evenue", hide.has("Evenue"), () => (hide.has("Evenue") ? hide.delete("Evenue") : hide.add("Evenue"))), flip("TM only", tmOnly, () => (tmOnly = !tmOnly)), multi("Category", uniq("event_type"), cat, paint), multi("State", uniq("state"), state, paint), flip("Sells well for us", hot, () => (hot = !hot)), h("span", { class: "spacer" }), h("button", { type: "button", class: "small", onclick: () => csv(list) }, "Export CSV"), flip("Grouped", ui.grouped, () => { ui.grouped = !ui.grouped; savePrefs(); }),
      h("div", { class: "dp-legend" }, "Row colors: ", Object.entries(TINT).map(([k, t]) => h("span", { class: `t-${t}`, text: k }))));
    info.textContent = `${fmtInt(list.length)} of ${fmtInt(inWin.length)} shows${last?.added && last.added < last.found ? ` · ${fmtInt(last.added)} added last time` : ""}${st ? ` · ${Math.max(0, st.pull_cap - st.pull_used)} extra refreshes left` : ""}`;
    const get = COLS.find((c) => c[0] === sort[0])[2], cmp = (a, b) => { const x = get(a), y = get(b); return x == null || x === "" ? (y == null || y === "" ? 0 : 1) : y == null || y === "" ? -1 : (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * sort[1]; };
    const tr = (r) => { const x = r.row; return h("tr", { class: TINT[x.ticket_source] ? `t-${TINT[x.ticket_source]}` : "" },
      h("td", { class: "dp-act" }, h("button", { type: "button", class: "dp-star", "aria-pressed": String(starred(r)), "aria-label": `Star ${x.event_name}`, onclick: () => star(r) }, starred(r) ? "★" : "☆"), h("a", { href: `#lookup/${encodeURIComponent(searchName(x.event_name))}`, title: "Look up in DataIQ and TicketMetric", "aria-label": `Look up ${x.event_name}`, text: "🔍" })),
      h("td", {}, link(x.ticket_url, [x.event_name, " ↗"], "dp-name"), isNew(r) ? h("span", { class: "dp-new", text: "New" }) : null), h("td", { text: x.event_date || "-" }), h("td", { text: x.venue || "-" }), h("td", { text: x.city || "-" }), h("td", { text: x.state || "-" }), h("td", {}, histCell(showHist(hist, x.event_name))),
      h("td", { text: r.pre_at ? stamp(r.pre_at) : "-" }), h("td", { class: "wrap", text: x.presale_name || "-" }), h("td", { class: "wrap" }, passwords(x)), h("td", { text: r.pub_at ? stamp(r.pub_at) : "-" }), h("td", { text: x.price_range || "-" }), h("td", { class: "r", text: x.venue_capacity || "-" }), h("td", { class: "r", text: x.ticket_limit || "-" }), h("td", { text: x.ticket_source || "-" }), h("td", { text: x.date_added || "-" })); };
    const groups = [...list.reduce((m, r) => { const k = saleOf(r); return m.set(k, [...(m.get(k) || []), r]); }, new Map())].sort((a, b) => a[0].localeCompare(b[0])), many = new Set(groups.map(([k]) => nyDay(k))).size > 1;
    const title = (k) => `${new Date(k).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: NY })} ${clock(k)}`, gid = (k) => `g${Date.parse(k)}`;
    const span = COLS.length + 1, heads = h("thead", {}, h("tr", {}, h("th", { text: "☆" }), COLS.map(([k, l]) => { const go = () => { sort = [k, sort[0] === k ? -sort[1] : 1]; paint(); }; return h("th", { class: sort[0] === k ? "on" : "", scope: "col", tabindex: "0", "aria-sort": sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none", onclick: go, onkeydown: (e) => e.key === "Enter" && go() }, l, sort[0] === k ? (sort[1] > 0 ? " ↑" : " ↓") : ""); })));
    const y = box.querySelector(".dp-scroll")?.scrollTop || 0, xs = box.querySelector(".dp-scroll")?.scrollLeft || 0;
    box.replaceChildren(...[fail ? h("p", { class: "dp-warn", text: `The last refresh didn't work: ${fail.error || "no answer"}. Showing the last good copy.` }) : null, ui.grouped && groups.length > 1 ? h("div", { class: "dp-times" }, groups.map(([k, l]) => h("button", { type: "button", onclick: () => { closed.delete(k); paint(); document.getElementById(gid(k))?.scrollIntoView({ block: "center" }); } }, `${many ? new Date(k).toLocaleDateString("en-US", { weekday: "short", timeZone: NY }) + " " : ""}${clock(k)} (${l.length})`))) : null,
      list.length ? h("div", { class: "dp-scroll tall" }, h("table", { class: "dp-table dp-shows" }, heads, ui.grouped ? groups.map(([k, l]) => h("tbody", {}, h("tr", { class: "dp-gh", id: gid(k) }, h("td", { colspan: span }, h("button", { type: "button", "aria-expanded": String(!closed.has(k)), onclick: () => { closed.has(k) ? closed.delete(k) : closed.add(k); paint(); } }, `${closed.has(k) ? "›" : "⌄"} ${title(k)}`, h("span", { class: "n", text: l.length })))), closed.has(k) ? null : l.sort(cmp).map(tr))) : h("tbody", {}, list.sort(cmp).map(tr)))) : blank(rows.length ? "No shows match those filters." : last ? "Nothing goes on sale in this window." : "Waiting for the first load. Your computer needs Chrome open and signed in to DataPLT.")].filter(Boolean));
    const sc = box.querySelector(".dp-scroll"); if (sc) { sc.scrollTop = y; sc.scrollLeft = xs; }
  }
  const csv = (l) => exportCsv(["event_name", "event_date", "venue", "city", "state", "presale_date_time", "presale_name", "presale_password", "public_sale_date_time", "price_range", "venue_capacity", "ticket_limit", "ticket_source", "ticket_url", "date_added"].map((k) => [k, k.replace(/_/g, " ")]), l.map((r) => r.row), "shows-on-sale");
  const ch = sb.channel(`dp-${Date.now()}`).on("postgres_changes", { event: "*", schema: "public", table: "dp_pulls" }, () => load()).subscribe();
  await load();
  return () => { dead = true; clearTimeout(timer); sb.removeChannel(ch); };
}
// starred shows still to come, for the Today page
export async function starredSoon(hours = 48) { const p = await loadPrefs(); return (p.dp_star || []).filter((x) => x.at && Date.parse(x.at) > Date.now() - 3600e3 && Date.parse(x.at) < Date.now() + hours * 3600e3).sort((a, b) => a.at.localeCompare(b.at)); }

/* ---------- Presale Sheet + Presale Calls (read-only copies) ---------- */
const doc = (k) => sb.from("dp_docs").select("body,updated_at").eq("k", k).maybeSingle().then((r) => r.data);
const BAND = ["#854d0e", "#075985", "#065f46", "#5b21b6", "#9f1239", "#9a3412", "#115e59", "#3730a3"];
export async function renderSheet(root) {
  const d = await doc("sheet"), w = shell(root), box = h("div", { class: "dp-out" }), open = new Set(); let q = "", tm = false; const src = new Set(), hide = new Set();
  const items = (d?.body?.rows || []).map((e) => { // same rule as DataPLT: your own time if you typed one, else the first sale after you starred it
    const r = e.row || {}, num = (t) => { const ms = Date.parse(String(t || "").replace(",", "").replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d)$/, "$1-05:00")); return Number.isFinite(ms) ? ms : null; };
    const from = e.starred_at ? Math.floor(Date.parse(e.starred_at) / 60000) * 60000 : -Infinity, times = [num(r.presale_date_time), num(r.public_sale_date_time)].filter((x) => x != null).sort((a, b) => a - b);
    return { ...e, r, at: num(e.sale_time_override) ?? times.find((x) => x >= from) ?? times[times.length - 1] ?? null }; });
  const today = nyDay(Date.now()), next = items.map((e) => e.at && nyDay(e.at)).filter((x) => x && x >= today).sort()[0]; if (next) open.add(next);
  const find = h("input", { type: "search", placeholder: "Search event name…", oninput: () => { q = lc(find.value); paint(); } }), tog = h("span", { class: "dp-in" });
  w.append(head("Presale Sheet", badge(`${fmtInt(items.length)} shows`), h("span", { class: "dp-left", text: d ? `Copied ${stamp(d.updated_at)} ET` : "" }), h("a", { class: "btn", href: "https://dataiq.primelioninc.com/presale-sheet", target: "_blank", rel: "noopener noreferrer", text: "Edit in DataPLT ↗" })), h("div", { class: "dp-chips" }, find, tog), box);
  function paint() {
    const flip = (l, on, fn) => h("button", { type: "button", class: `dp-tog ${on ? "on" : ""}`, "aria-pressed": String(on), onclick: () => { fn(); paint(); } }, l), hv = (k) => () => (hide.has(k) ? hide.delete(k) : hide.add(k));
    tog.replaceChildren(flip("Hide AXS", hide.has("AXS"), hv("AXS")), flip("Hide Evenue", hide.has("Evenue"), hv("Evenue")), flip("TM only", tm, () => (tm = !tm)));
    const list = items.filter((e) => (!q || lc(e.r.event_name).includes(q)) && !hide.has(e.r.ticket_source) && (!tm || /^TM /.test(e.r.ticket_source || "")) && (!src.size || src.has(e.r.ticket_source)));
    const days = [...list.reduce((m, e) => { const k = e.at ? nyDay(e.at) : "none"; return m.set(k, [...(m.get(k) || []), e]); }, new Map())].sort((a, b) => (a[0] === "none") - (b[0] === "none") || a[0].localeCompare(b[0])), H = ["Event", "Event date", "Venue", "City, state", "Presale / password", "Code", "Link", "Note"];
    box.replaceChildren(days.length ? h("div", { class: "dp-scroll tall" }, h("table", { class: "dp-table dp-shows" }, h("thead", {}, h("tr", {}, H.map((t) => h("th", { scope: "col", "aria-sort": "none", text: t })))), days.map(([k, l], i) => { const on = open.has(k) || !!q, times = [...l.reduce((m, e) => { const t = e.at ? clock(e.at) : "No time"; return m.set(t, [...(m.get(t) || []), e]); }, new Map())].sort((a, b) => (a[1][0].at || 0) - (b[1][0].at || 0));
      return h("tbody", {}, h("tr", { class: "dp-band", style: { background: BAND[i % BAND.length] } }, h("td", { colspan: H.length }, h("button", { type: "button", "aria-expanded": String(on), onclick: () => { open.has(k) ? open.delete(k) : open.add(k); paint(); } }, `★ ${on ? "⌄" : "›"} ${k === "none" ? "No sale date" : new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`, h("small", { text: ` (${l.length} show${l.length === 1 ? "" : "s"} · ${times.length} time${times.length === 1 ? "" : "s"})` })))),
        on ? times.map(([t, es]) => [h("tr", { class: "dp-gh" }, h("td", { colspan: H.length, text: `${t} (${es.length})` })), es.map((e) => h("tr", { class: `${TINT[e.r.ticket_source] ? `t-${TINT[e.r.ticket_source]}` : ""} ${e.bold ? "dp-bold" : ""}` }, h("td", {}, h("span", { class: "dp-name", text: e.r.event_name || "-" })), h("td", { text: e.r.event_date || "-" }), h("td", { text: e.r.venue || "-" }), h("td", { text: [e.r.city, e.r.state].filter(Boolean).join(", ") || "-" }), h("td", { class: "wrap" }, h("div", { text: e.r.presale_name || "" }), passwords(e.r)), h("td", {}, e.code ? h("button", { type: "button", class: "dp-code", onclick: () => copyText(e.code, "Code copied") }, e.code) : "-"), h("td", {}, link(e.link_override || e.r.ticket_url, "Open ↗", "dp-link")), h("td", { class: "wrap", text: e.note || "" })))]) : null); }))) : blank(d ? "No shows match." : "Waiting for the first copy of your sheet."));
  }
  paint();
}
export async function renderCalls(root) {
  const d = await doc("calls"), w = shell(root), box = h("div", { class: "dp-calls" }), weeks = (d?.body?.weeks || []).filter((x) => x.rows?.length); let cur = weeks[0], q = "";
  const tone = (t) => (/avoid/i.test(t) ? "bad" : /caution/i.test(t) ? "warn" : /\bhot\b|consider buying|^\s*buy\b/i.test(t) ? "good" : ""), find = h("input", { type: "search", placeholder: "Search events, codes or notes…", oninput: () => { q = lc(find.value); paint(); } });
  w.append(head("Presale Calls", null, h("span", { class: "dp-left", text: d ? `Copied ${stamp(d.updated_at)} ET` : "" })), h("div", { class: "dp-chips" }, weeks.length ? h("select", { "aria-label": "Week", onchange: (e) => { cur = weeks[e.target.selectedIndex]; paint(); } }, weeks.map((x) => h("option", { text: x.week }))) : null, find), box);
  const P = (t, v) => (v ? h("section", {}, h("h3", { text: t }), h("p", { text: v })) : null);
  function paint() {
    const list = (cur?.rows || []).filter((r) => !q || lc([r.event, r.codes_text, r.buying_approach, r.primary_details, r.analysis].join(" ")).includes(q)).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || (a.start_minutes || 0) - (b.start_minutes || 0));
    box.replaceChildren(...(list.length ? list.map((r) => h("details", { class: "dp-card" }, h("summary", {}, h("span", { class: "dp-left", text: [r.date ? new Date(r.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : r.date_text, r.start_time && `${r.start_time} ET`].filter(Boolean).join(" · ") }), h("b", { text: r.event }), r.rating != null ? h("span", { class: "dp-badge", text: `★ ${r.rating}` }) : null, r.buying_approach ? h("span", { class: `pill ${tone(r.buying_approach)}`, text: r.buying_approach }) : null),
      r.codes?.length ? h("section", {}, h("h3", { text: "Codes" }), h("div", { class: "dp-pw" }, r.codes.map((c) => h("span", {}, h("small", { text: c.label || "" }), h("button", { type: "button", class: "dp-code", onclick: () => copyText(c.value, "Code copied") }, c.value || "-"))))) : null, P("Recommended buys", r.recommended_buys), P("Primary market details", r.primary_details), P("Analysis", r.analysis), h("div", { class: "row" }, r.event_url ? link(r.event_url, "Tickets ↗", "btn") : null, r.vivid_url ? link(r.vivid_url, "Vivid Seats ↗", "btn") : null, h("a", { class: "btn", href: `#lookup/${encodeURIComponent(searchName(r.event))}`, text: "Look up" })))) : [blank(d ? "No calls match." : "Waiting for the first copy.")]));
  }
  paint();
}
