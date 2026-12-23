// Market check: DataIQ and TicketMetric for one artist or team, through your own Lion Checker login.
// Searches are rationed on purpose (daily cap, one at a time, answers reused for a day). The rules live in the database,
// so nothing in the hub can go around them. Opening pages never spends a search; only a "Check market" button does.
// These numbers are the whole resale market. They are shown on their own and never mixed into your sales or PLT's.
import { sb, h, fmtMoney, fmtInt, toast } from "./common.js";

const lc = (v) => (v || "").trim().toLowerCase();
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

// "The Marshall Tucker Band with special guest Foghat" -> "The Marshall Tucker Band"; "Steelers at Titans" -> "Titans"
export function searchName(name) {
  let s = String(name || "").replace(/\([^)]*\)/g, " ").replace(/\s+(with special guests?|w\/|with|featuring|feat\.?|ft\.?)\s.*$/i, "").replace(/\s+presents?:?\s.*$/i, "").replace(/\s*[:|–—]\s.*$/, "").replace(/\s-\s.*$/, "").replace(/\s+/g, " ").trim();
  const at = s.match(/^.+?\s(?:at|@)\s(.+)$/i), vs = s.match(/^(.+?)\svs?\.?\s.+$/i);
  if (at) s = at[1]; else if (vs) s = vs[1];
  return s.slice(0, 100);
}

/* ---------- saved checks ---------- */
let P = null, at = 0;
const COLS = "id,q,q_norm,reason,status,created_at,done_at,dataiq,ticketmetric,error";
export function loadMarket(force) {
  if (!P || force || Date.now() - at > 60000) {
    at = Date.now();
    P = sb.from("market_checks").select(COLS).eq("kind", "lookup").gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString()).order("created_at", { ascending: false }).limit(120).then((r) => r.data || [], () => []);
  }
  return P;
}
export function marketCheckFor(checks, name) {
  const n = lc(searchName(name)), full = lc(name);
  if (n.length < 3) return null;
  const same = (c) => c.q_norm === n || c.q_norm === full || lc(searchName(c.q)) === n || n === `the ${c.q_norm}` || c.q_norm === `the ${n}`;
  return checks.find((c) => c.status === "done" && same(c)) || checks.find((c) => (c.status === "queued" || c.status === "running") && same(c)) || null;
}
const n0 = (v) => (Number(v) > 0 ? Number(v) : null);
export const iqShort = (e) => ("d" in e ? e : { id: e.tm_id || null, d: e.date, n: e.name, v: e.venue, c: e.city, st: e.state, avg: e.sales_total_qty ? n0(e.atp) : null, sold: e.sales_total_qty, s7: e.sales_qty_7_day, s30: e.sales_qty_30_day, sgg: n0(e.sg_get_in), sgl: e.sg_listings_qty });
export const tmShort = (e) => ("d" in e ? e : { id: e.tm_event_id || null, d: e.event_date, n: e.name, v: e.venueName, c: e.city, st: e.venueStateCode, avg: n0(e.combined_sold_all_time_avg_price), sold: e.combined_sold_all_time_total_sold, s7: e.combined_sold_7d_total_sold, s30: e.combined_sold_30d_total_sold,
  shg: n0(e.sh_listing_get_in_price2), shl: e.sh_listing_tickets_count, sgg: n0(e.sg_listing_lowest_price_with_fees), sgl: e.sg_listing_num_tickets, left: e.primaryTicketsCount });
// both services' rows for one show, joined by event id or by date (and city/venue when several share a date)
export function shows(check) {
  const out = [], word = (v) => lc(v).replace(/[^a-z0-9 ]/g, "").split(" ").filter((w) => w.length > 3);
  const place = (a, b) => (a.c && b.c && lc(a.c) === lc(b.c)) || word(a.v).some((w) => word(b.v).includes(w));
  (check.dataiq || []).map(iqShort).forEach((d) => out.push({ d: d.d, n: d.n, v: d.v, c: d.c, st: d.st, iq: d }));
  (check.ticketmetric || []).map(tmShort).forEach((t) => {
    const hit = out.find((o) => o.iq && !o.tm && ((t.id && o.iq.id === t.id) || (String(o.d).slice(0, 10) === String(t.d).slice(0, 10) && place(o, t))));
    if (hit) hit.tm = t; else out.push({ d: t.d, n: t.n, v: t.v, c: t.c, st: t.st, tm: t });
  });
  return out.sort((a, b) => String(a.d).localeCompare(String(b.d)));
}
export function showFor(check, { date, city, venue, eventId }) {
  if (!check || check.status !== "done") return null;
  const all = shows(check), id = eventId && all.find((s) => s.tm?.id === eventId || s.iq?.id === eventId);
  if (id) return id;
  const day = all.filter((s) => String(s.d).slice(0, 10) === String(date || "").slice(0, 10));
  if (day.length < 2) return day[0] || null;
  const v = lc(venue);
  return day.find((s) => city && lc(s.c) === lc(city)) || day.find((s) => v && (lc(s.v).includes(v) || v.includes(lc(s.v)))) || null;
}
// How fast is it moving? At this week's pace, what share of what's listed on StubHub + SeatGeek would sell before the show?
export function pace(s) {
  const t = s.tm; if (!t) return null;
  const listed = (num(t.shl) || 0) + (num(t.sgl) || 0), days = Math.max(1, Math.round((Date.parse(String(s.d).slice(0, 10) + "T12:00:00") - Date.now()) / 86400000));
  if (listed < 20) return null;
  const share = ((num(t.s7) || 0) / 7) * days / listed;
  return share < 0.1 ? ["bad", "Slow seller"] : share >= 0.5 ? ["good", "Selling fast"] : ["", "Steady"];
}
const bits = (a) => a.filter(Boolean).join(", ");
export function marketLine(s, when) {
  const p = pace(s), q = s.iq, t = s.tm;
  return h("div", { class: "mk-line" }, p ? h("span", { class: `pill ${p[0]}`, text: p[1] }) : null,
    q ? h("span", {}, h("b", { text: "DataIQ " }), bits([q.avg ? `avg ${fmtMoney(q.avg)}` : "", `${fmtInt(q.s7 || 0)} sold this week`, q.sgg ? `SeatGeek from ${fmtMoney(q.sgg)}` : ""])) : null,
    t ? h("span", {}, h("b", { text: "TicketMetric " }), bits([t.avg ? `avg ${fmtMoney(t.avg)}` : "", `${fmtInt(t.s7 || 0)} sold this week`, `${fmtInt((num(t.shl) || 0) + (num(t.sgl) || 0))} listed`, t.shg ? `StubHub from ${fmtMoney(t.shg)}` : ""])) : null,
    when ? h("span", { class: "muted", text: `checked ${ago(when)}` }) : null);
}

/* ---------- asking for a check ---------- */
export const SAY = { limit: (r) => `That's today's ${r.cap} searches used. It resets at midnight ET.`, paused: () => "Market checks are paused for now, because a search was turned away. They start again by themselves within a day.", invalid: () => "Type at least 3 letters." };
export async function askMarket(name) {
  const { data, error } = await sb.rpc("market_request", { p_q: searchName(name) });
  if (error) { toast("Couldn't ask for that check. Try again.", "error"); return null; }
  if (SAY[data.status]) { toast(SAY[data.status](data), "error"); return data; }
  window.postMessage({ type: "hub-market-go" }, location.origin); // with the extension in this browser it starts right away; otherwise your computer picks it up within a minute
  P = null; return data;
}
// shows "Checking…" and swaps in the answer by itself (it only re-reads the hub's own saved checks)
function pending(what) {
  const el = h("div", { class: "mk-line muted", text: "Checking the market…" }); let n = 0;
  const t = setInterval(async () => {
    if (++n > 40 || (n > 1 && !el.isConnected)) { clearInterval(t); if (el.isConnected) el.textContent = "Still waiting. Your computer needs Chrome open and signed in to Lion Checker."; return; }
    const c = marketCheckFor(await loadMarket(true), what.name);
    if (c && c.status !== "done") return;
    clearInterval(t);
    if (c) el.replaceWith(marketSlot([c], what)); else el.textContent = "That check didn't work. See Market › Event Lookup.";
  }, 4000);
  return el;
}
// "Check market" where there's no saved answer, or the line where there is one
export function marketSlot(checks, what) {
  const { name, date, city, venue, eventId } = what;
  const c = marketCheckFor(checks, name), s = showFor(c, { date, city, venue, eventId });
  if (s) return marketLine(s, c.done_at);
  if (c && c.status !== "done") return pending(what);
  if (c) return h("div", { class: "mk-line muted" }, "This show isn't in DataIQ or TicketMetric. ", h("a", { href: `#lookup/${encodeURIComponent(searchName(name))}`, text: "See other dates" }));
  const b = h("button", { type: "button", class: "small ghost mk-ask" }, "Check market");
  b.title = "Uses 1 of today's searches";
  b.onclick = async (e) => { e.preventDefault(); e.stopPropagation(); b.disabled = true; const r = await askMarket(name); if (r && !SAY[r.status]) b.replaceWith(pending(what)); else b.disabled = false; };
  return b;
}
export function watchMarket(fn) {
  const ch = sb.channel(`market-${Date.now()}-${Math.random()}`).on("postgres_changes", { event: "*", schema: "public", table: "market_checks" }, () => { P = null; fn(); }).subscribe();
  return () => sb.removeChannel(ch);
}
