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
// Which artists were searched in the last 7 days (the numbers themselves come from saved shows, below). After the first load only changes are fetched.
let P = null, at = 0, since = null; const saved = new Map();
async function fetchChecks() {
  const { data, error } = await sb.rpc("market_light", { p_since: since });
  if (error || !data) return rowsOf();
  since = data.now;
  for (const r of data.rows) { const done = r.status === "done", k = `${r.q_norm}|${done}`; if (!(saved.get(k)?.id > r.id)) saved.set(k, r); if (done && saved.get(`${r.q_norm}|false`)?.id <= r.id) saved.delete(`${r.q_norm}|false`); }
  return rowsOf();
}
const rowsOf = () => [...saved.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
export function loadMarket(force) {
  if (!P || force || Date.now() - at > 60000) { at = Date.now(); P = fetchChecks().catch(rowsOf); }
  return P;
}
export function marketCheckFor(checks, name) {
  const n = lc(searchName(name)), full = lc(name);
  if (n.length < 3) return null;
  const same = (c) => c.q_norm === n || c.q_norm === full || lc(searchName(c.q)) === n || n === `the ${c.q_norm}` || c.q_norm === `the ${n}`;
  return checks.find((c) => c.status === "done" && same(c)) || checks.find((c) => (c.status === "queued" || c.status === "running") && same(c)) || null;
}
// How fast is it moving? At this week's pace, what share of what's listed on StubHub + SeatGeek would sell before the show?
export function pace(s) {
  const t = s.tm; if (!t) return null;
  const listed = (num(t.shl) || 0) + (num(t.sgl) || 0), days = Math.max(1, Math.round((Date.parse(String(s.d).slice(0, 10) + "T12:00:00") - Date.now()) / 86400000));
  if (listed < 20) return null;
  const share = ((num(t.s7) || 0) / 7) * days / listed;
  if ((num(t.s7) || 0) < 10) return ["bad", "Slow seller"];
  return share < 0.1 ? ["bad", "Slow seller"] : share >= 0.5 ? ["good", "Selling fast"] : ["", "Steady"];
}
const bits = (a) => a.filter(Boolean).join(", ");
// When is a Vivid click worth it? Only for a show that already looks good and has no Vivid price, or one over a day old.
// Opening one artist's page saves every date on it, so a click counts for the artist. If nothing came back, it stops asking for 12 hours.
const TRIED = "hub-vv-tried", onPhone = () => matchMedia("(pointer: coarse)").matches;
const tried = () => { try { return JSON.parse(localStorage.getItem(TRIED)) || {}; } catch { return {}; } };
const tryKey = (name) => searchName(name).toLowerCase();
const markTried = (name) => { const now = Date.now(), t = Object.fromEntries(Object.entries({ ...tried(), [tryKey(name)]: now }).filter(([, at]) => now - at < 12 * 3600000)); try { localStorage.setItem(TRIED, JSON.stringify(t)); } catch {} };
export function vividNeed(name, v, worth) {
  if (!worth || onPhone() || (v?.b && !vividOld(v)) || Date.now() - (tried()[tryKey(name)] || 0) < 12 * 3600000) return null;
  return v?.b ? "old" : "new";
}
const opened = (e, name, label) => { markTried(name); e.currentTarget.classList.add("did"); label.textContent = "Opened ✓"; };
// The short list at the top: click these, ignore the rest. list = [{ name, v, need }], best first
export function vividNote(list) {
  if (onPhone()) return h("p", { class: "muted small", text: "Vivid prices only save when you open Vivid in Chrome on your computer." });
  const go = [...new Map(list.filter((x) => x.need).map((x) => [tryKey(x.name), x])).values()];
  if (!go.length) return h("div", { class: "vv-next done" }, h("b", { text: "✓ No Vivid clicks needed" }), h("span", { text: "Nothing that looks good is missing a fresh Vivid price." }));
  return h("div", { class: "vv-next" }, h("b", { text: go.length === 1 ? "Click this one on Vivid" : `Click these on Vivid, best first` }), h("span", { text: "Each one opens in a new tab and its prices save here in a few seconds. Skip everything else." }),
    h("div", { class: "vv-go-list" }, go.slice(0, 5).map((x) => { const label = h("span", { text: x.need === "old" ? "Update" : "Check" }); return h("a", { class: `vv-cta ${x.need}`, href: vividUrl(x.v, x.name), target: "_blank", rel: "noopener noreferrer", onclick: (e) => opened(e, x.name, label) }, h("b", { text: searchName(x.name) }), label); }), go.length > 5 ? h("small", { class: "muted", text: `${fmtInt(go.length - 5)} more can wait` }) : ""));
}
export const vividBtn = (v, name) => h("a", { class: "btn small vv-btn", href: vividUrl(v, name), target: "_blank", rel: "noopener noreferrer", title: v?.p ? "Opens this show on Vivid Seats" : "Searches Vivid Seats for it", text: "Vivid Seats ↗" });
// Vivid's lowest ticket: before fees in green (the same price your Base Price extension shows), all-in small beside it
export const vividUrl = (v, name) => (v?.p ? `https://www.vividseats.com${v.p}` : `https://www.vividseats.com/search?searchTerm=${encodeURIComponent(searchName(name))}`);
export const vividOld = (v) => Boolean(v?.at) && Date.now() - Date.parse(v.at) > 24 * 3600000; // more than a day: prices have likely moved
export function vividPrice(v, name, other, need) {
  const link = { href: vividUrl(v, name), target: "_blank", rel: "noopener noreferrer" };
  const price = v?.b ? [h("b", { text: fmtMoney(Math.round(v.b)) }), v.a ? h("small", { text: `all-in ${fmtMoney(Math.round(v.a))}` }) : null, v.at && !need ? h("small", { class: "vv-age", text: ago(v.at) }) : null] : null;
  if (need) { const label = h("span", { text: need === "old" ? `Update, ${ago(v.at)}` : "Check Vivid" }); return h("span", { class: "vv vv-old" }, price, h("a", { ...link, class: `vv-cta ${need}`, title: "This one looks good. Open it on Vivid and the price saves here.", onclick: (e) => opened(e, name, label) }, label)); }
  return h("a", { ...link, class: `vv ${v?.b ? (vividOld(v) ? "vv-old" : "") : "vv-go"}`, title: v?.b ? `Lowest ticket on Vivid before fees${v.at ? `, saved ${ago(v.at)}` : ""}. Click to open it on Vivid and update the price.` : "No need to check this one yet. Click if you want to look." }, price || ["Vivid ↗", other > 0 ? h("small", { class: "vv-alt", text: `others ${fmtMoney(Math.round(other))}` }) : null]);
}
// Is the market moving? What every seller together sold today and which way the price went. Never your own sales.
export function marketMove(s) {
  const q = s?.iq, day = num(q?.day), chg = day >= 5 ? Math.round((num(q?.chg) || 0) * 100) : 0;
  if (day == null || !s.at || Date.now() - Date.parse(s.at) > 24 * 3600000) return null;
  return h("i", { class: "mkt", title: `Every seller together, not you. DataIQ, checked ${ago(s.at)}.` }, whoTag(false), ` ${fmtInt(day)} sold today`, chg ? h("span", { class: chg > 0 ? "up" : "down", text: `, price ${chg > 0 ? "up" : "down"} ${Math.abs(chg)}%` }) : "");
}
// ---- one click to this exact show on DataPLT. With the show's own id the page opens with its charts up; without one it searches the name and date. ----
const DATAPLT = "https://dataiq.primelioninc.com";
export function dpUrl(kind, { name, date, eventId }, s) {
  const x = s?.[kind], d = String(date || "").slice(0, 10), p = new URLSearchParams({ q: x?.ln || searchName(name) });
  if (d) { p.set("from", d); p.set("to", d); }
  if (x?.sid) p.set("event", x.sid); else if (eventId) p.set("tm", eventId);
  return `${DATAPLT}/${kind === "iq" ? "" : "ticket-metrics"}?${p}`;
}
export const dpBtns = (what, s) => [["iq", "DataIQ"], ["tm", "TicketMetric"]].map(([k, t]) => h("a", { class: `btn small dp-btn ${s?.[k]?.sid ? "" : "dp-find"}`, href: dpUrl(k, what, s), target: "_blank", rel: "noopener noreferrer", title: s?.[k]?.sid ? `Opens this exact show on ${t}` : `The hub hasn't matched this show on ${t} yet, so this searches for it by name and date`, text: `${t} ↗` }));
export const whoTag = (me) => h("span", { class: `who ${me ? "me" : "mk"}`, text: me ? "MY OWN" : "MARKET" });
// What every seller together is doing on this show. Boxed and labelled so it can't be mistaken for your own sales.
export function marketBlock(s, date, extra) {
  const q = s.iq, t = s.tm, v = s.vv, p = pace({ ...s, d: date }), day = num(q?.day), chg = day >= 5 ? Math.round((num(q?.chg) || 0) * 100) : 0;
  const box = (label, rows) => { const r = rows.filter(Boolean); return r.length ? h("div", { class: "mt-box" }, h("small", { text: label }), r.map(([k, x, c, sub]) => h("span", {}, h("b", { class: `mk-v ${c || ""}`, text: x }), ` ${k}`, sub ? h("small", { text: ` ${sub}` }) : ""))) : ""; };
  const listed = (num(t?.shl) || 0) + (num(t?.sgl) || 0);
  return h("section", { class: "mt-market" },
    h("h3", {}, whoTag(false), " All sellers together, not you", p ? h("span", { class: `pill ${p[0]}`, text: p[1] }) : ""),
    h("div", { class: "mt-boxes" },
      box("Sold this week", [q && ["DataIQ", fmtInt(num(q.s7) || 0)], t && ["TicketMetric", fmtInt(num(t.s7) || 0)]]),
      box("Average sale price", [q?.avg && ["DataIQ", fmtMoney(q.avg)], t?.avg && ["TicketMetric", fmtMoney(t.avg)]]),
      box("Cheapest listed now", [v?.b && ["Vivid", fmtMoney(Math.round(v.b)), vividOld(v) ? "warnc" : "", `before fees, ${ago(v.at)}`], t?.shg && ["StubHub", fmtMoney(t.shg), "", "before fees"], q?.sgg ? ["SeatGeek", fmtMoney(q.sgg), "", "before fees"] : t?.sgg && ["SeatGeek", `~${fmtMoney(Math.round(t.sgg))}`, "", "before fees"]]),
      box("Right now", [day != null && ["sold today", fmtInt(day)], chg && [`price ${chg > 0 ? "up" : "down"} since yesterday`, `${Math.abs(chg)}%`, chg > 0 ? "up" : "down"], listed && ["listed", fmtInt(listed)]])),
    h("div", { class: "mt-foot" }, s.at ? h("small", { class: "muted", text: `Checked ${ago(s.at)}` }) : "", extra || ""));
}
export const savedShow = (what) => hitFor(itemOf(what)); // the hub's saved market numbers for one show; never spends a search
export function marketLine(s, when) {
  const p = pace(s), q = s.iq, t = s.tm;
  return h("div", { class: "mk-line" }, s.vv?.b ? h("span", {}, h("b", { text: "Vivid get-in " }), vividPrice(s.vv)) : null, p ? h("span", { class: `pill ${p[0]}`, text: p[1] }) : null,
    q ? h("span", {}, h("b", { text: "DataIQ " }), bits([q.avg ? `avg ${fmtMoney(q.avg)}` : "", `${fmtInt(q.s7 || 0)} sold this week`, q.sgg ? `SeatGeek from ${fmtMoney(q.sgg)} before fees` : ""])) : null,
    t ? h("span", {}, h("b", { text: "TicketMetric " }), bits([t.avg ? `avg ${fmtMoney(t.avg)}` : "", `${fmtInt(t.s7 || 0)} sold this week`, `${fmtInt((num(t.shl) || 0) + (num(t.sgl) || 0))} listed`, t.shg ? `StubHub from ${fmtMoney(t.shg)} before fees` : ""])) : null,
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
// ---- saved numbers for a show, whichever search found it (artist, venue, city or type) ----
const HITS = new Map(); let want = new Map(), flush = null;
const itemOf = ({ name, date, city, venue, eventId }) => { const i = { id: eventId || null, d: String(date || "").slice(0, 10), n: searchName(name).replace(/^the\s+/i, ""), c: city || null, v: venue || null }; return { ...i, k: [i.id, i.d, i.n, i.c].join("|") }; };
// asks for every show on the page in one go
function hitFor(i) {
  if (!HITS.has(i.k)) HITS.set(i.k, new Promise((res) => {
    want.set(i.k, [i, res]);
    flush ||= setTimeout(async () => { const batch = [...want.values()]; want = new Map(); flush = null;
      for (let n = 0; n < batch.length; n += 200) { const part = batch.slice(n, n + 200); const { data } = await sb.rpc("market_match", { p_items: part.map((x) => x[0]) }).then((r) => r, () => ({})); part.forEach(([x, done]) => done(data?.[x.k] || null)); } }, 30);
  }));
  return HITS.get(i.k);
}
// shows "Checking…" and swaps in the answer by itself (it only re-reads the hub's own saved checks)
function pending(what) {
  const el = h("div", { class: "mk-line muted", text: "Checking the market…" }); let n = 0;
  const t = setInterval(async () => {
    if (++n > 120 || (n > 1 && !el.isConnected)) { clearInterval(t); if (el.isConnected) el.textContent = "Still waiting. Your computer needs Chrome open and signed in to Lion Checker."; return; }
    const c = marketCheckFor(await loadMarket(true), what.name);
    if (c && c.status !== "done") return;
    clearInterval(t); HITS.delete(itemOf(what).k);
    if (c) el.replaceWith(marketSlot([c], what)); else el.textContent = "That check didn't work. See Market › Event Lookup.";
  }, 4000);
  return el;
}
// the saved numbers for this show if there are any, otherwise "Check market"
export function marketSlot(checks, what) {
  const { name, date } = what, el = h("div", { class: "mk-slot" });
  hitFor(itemOf(what)).then((s) => {
    if (s) return el.replaceChildren(marketLine({ d: date, ...s }, s.at));
    const c = marketCheckFor(checks, name);
    if (c && c.status !== "done") return el.replaceChildren(pending(what));
    if (c) return el.replaceChildren(h("div", { class: "mk-line muted" }, "This show isn't in DataIQ or TicketMetric. ", h("a", { href: `#lookup/${encodeURIComponent(searchName(name))}`, text: "See other dates" })));
    const b = h("button", { type: "button", class: "small ghost mk-ask" }, "Check market");
    b.title = "Uses 1 of today's searches";
    b.onclick = async (e) => { e.preventDefault(); e.stopPropagation(); b.disabled = true; const r = await askMarket(name); if (r && !SAY[r.status]) b.replaceWith(pending(what)); else b.disabled = false; };
    el.replaceChildren(b);
  });
  return el;
}
export function watchMarket(fn) {
  let t = null; // one refresh per burst of changes
  const ch = sb.channel(`market-${Date.now()}-${Math.random()}`).on("postgres_changes", { event: "*", schema: "public", table: "market_pulse" }, () => { P = null; clearTimeout(t); t = setTimeout(() => { HITS.clear(); fn(); }, 1500); }).subscribe();
  return () => { clearTimeout(t); sb.removeChannel(ch); };
}
