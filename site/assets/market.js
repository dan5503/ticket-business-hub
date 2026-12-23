// Market check: DataIQ and TicketMetric for one artist or team, through your own Lion Checker login.
// Searches are rationed on purpose (daily cap, one at a time, answers reused for a day). The rules live in the database,
// so nothing in the hub can go around them. Opening pages never spends a search; only a "Check market" button does.
// These numbers are the whole resale market. They are shown on their own and never mixed into your sales or PLT's.
import { sb, h, fmtMoney, fmtInt, fmtDate, todayISO, toast } from "./common.js";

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
    P = sb.from("market_checks").select(COLS).gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString()).order("created_at", { ascending: false }).limit(120).then((r) => r.data || [], () => []);
  }
  return P;
}
export function marketCheckFor(checks, name) {
  const n = lc(searchName(name)), full = lc(name);
  if (n.length < 3) return null;
  const same = (c) => c.q_norm === n || c.q_norm === full || lc(searchName(c.q)) === n || n === `the ${c.q_norm}` || c.q_norm === `the ${n}`;
  return checks.find((c) => c.status === "done" && same(c)) || checks.find((c) => (c.status === "queued" || c.status === "running") && same(c)) || null;
}
// both services' rows for one show, joined by event id or by date (and city/venue when several share a date)
export function shows(check) {
  const out = [], word = (v) => lc(v).replace(/[^a-z0-9 ]/g, "").split(" ").filter((w) => w.length > 3);
  const place = (a, b) => (a.c && b.c && lc(a.c) === lc(b.c)) || word(a.v).some((w) => word(b.v).includes(w));
  (check.dataiq || []).forEach((d) => out.push({ d: d.d, n: d.n, v: d.v, c: d.c, st: d.st, iq: d }));
  (check.ticketmetric || []).forEach((t) => {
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
const SAY = { limit: (r) => `That's today's ${r.cap} searches used. It resets at midnight ET.`, paused: () => "Market checks are paused for now, because a search was turned away. They start again by themselves within a day.", invalid: () => "Type at least 3 letters." };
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
    if (c) el.replaceWith(marketSlot([c], what)); else el.textContent = "That check didn't work. See Research › Market check.";
  }, 4000);
  return el;
}
// "Check market" where there's no saved answer, or the line where there is one
export function marketSlot(checks, what) {
  const { name, date, city, venue, eventId } = what;
  const c = marketCheckFor(checks, name), s = showFor(c, { date, city, venue, eventId });
  if (s) return marketLine(s, c.done_at);
  if (c && c.status !== "done") return pending(what);
  if (c) return h("div", { class: "mk-line muted" }, "This show isn't in DataIQ or TicketMetric. ", h("a", { href: `#market/${encodeURIComponent(searchName(name))}`, text: "See other dates" }));
  const b = h("button", { type: "button", class: "small ghost mk-ask" }, "Check market");
  b.title = "Uses 1 of today's searches";
  b.onclick = async (e) => { e.preventDefault(); e.stopPropagation(); b.disabled = true; const r = await askMarket(name); if (r && !SAY[r.status]) b.replaceWith(pending(what)); else b.disabled = false; };
  return b;
}
export function watchMarket(fn) {
  const ch = sb.channel(`market-${Date.now()}-${Math.random()}`).on("postgres_changes", { event: "*", schema: "public", table: "market_checks" }, () => { P = null; fn(); }).subscribe();
  return () => sb.removeChannel(ch);
}

/* ---------- the page ---------- */
let sort = ["d", 1];
export async function renderMarket(root, args = []) {
  let q = decodeURIComponent(args[0] || ""), checks = [], st = null, dead = false;
  const input = h("input", { type: "search", class: "big-search", placeholder: "Artist or team", "aria-label": "Artist or team", value: q });
  const go = h("button", { type: "button", class: "primary" }, "Check market"), left = h("p", { class: "small muted" }), out = h("div", { class: "stack" });
  root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Market check" }), h("p", { class: "sub", text: "How each show is selling on the resale market right now, from DataIQ and TicketMetric. Looking at saved answers is free; each new search counts toward the daily limit." }))),
    h("form", { class: "row mk-form", onsubmit: (e) => { e.preventDefault(); ask(); } }, h("div", { class: "grow" }, input), go), left, out);
  input.oninput = () => { q = input.value; paint(); };
  async function ask() {
    q = input.value; const c = marketCheckFor(checks, q);
    if (c && c.status === "done" && Date.now() - Date.parse(c.done_at) < (st?.reuse_hours || 24) * 3600e3) return paint();
    go.disabled = true; await askMarket(q); await load();
  }
  async function load() {
    const [a, b] = await Promise.all([loadMarket(true), sb.rpc("market_status").then((r) => r.data, () => null)]);
    if (dead) return; checks = a; st = b; paint();
  }
  const COL = [["d", "Show date", "", (s) => s.d], ["v", "Venue", "", (s) => s.v], ["pace", "Pace", "", (s) => ({ "Selling fast": 3, Steady: 2, "Slow seller": 1 }[pace(s)?.[1]] ?? null)],
    ["ia", "DataIQ avg", "r", (s) => num(s.iq?.avg)], ["i7", "DataIQ 7 days", "r", (s) => num(s.iq?.s7)], ["i30", "DataIQ 30 days", "r", (s) => num(s.iq?.s30)], ["it", "DataIQ sold", "r", (s) => num(s.iq?.sold)],
    ["ta", "TicketMetric avg", "r", (s) => num(s.tm?.avg)], ["t7", "TicketMetric 7 days", "r", (s) => num(s.tm?.s7)], ["t30", "TicketMetric 30 days", "r", (s) => num(s.tm?.s30)], ["tt", "TicketMetric sold", "r", (s) => num(s.tm?.sold)],
    ["shg", "StubHub from", "r", (s) => num(s.tm?.shg)], ["shl", "StubHub listed", "r", (s) => num(s.tm?.shl)], ["sgg", "SeatGeek from", "r", (s) => num(s.tm?.sgg) ?? num(s.iq?.sgg)], ["sgl", "SeatGeek listed", "r", (s) => num(s.tm?.sgl) ?? num(s.iq?.sgl)], ["left", "Box office left", "r", (s) => num(s.tm?.left)]];
  const MONEY = new Set(["ia", "ta", "shg", "sgg"]);
  function results(c) {
    const get = COL.find((x) => x[0] === sort[0])[3];
    const rows = shows(c).filter((s) => String(s.d).slice(0, 10) >= todayISO()).sort((a, b) => { const x = get(a), y = get(b); return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * sort[1]; });
    const missing = [!c.dataiq && "DataIQ", !c.ticketmetric && "TicketMetric"].filter(Boolean).join(" and ");
    return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: `${c.q} · ${fmtInt(rows.length)} upcoming show${rows.length === 1 ? "" : "s"}` }), h("span", { class: "tc-meta", text: `checked ${ago(c.done_at)}` })),
      missing ? h("p", { class: "small neg", text: `${missing} didn't answer this time.` }) : null,
      rows.length ? h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, COL.map(([k, t, al]) => {
        const set = () => { sort = sort[0] === k ? [k, -sort[1]] : [k, al ? -1 : 1]; paint(); };
        return h("th", { class: `sortable ${al}`, "aria-sort": sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none", scope: "col", tabindex: "0", onclick: set, onkeydown: (e) => e.key === "Enter" && set() }, t, sort[0] === k ? (sort[1] > 0 ? " ▲" : " ▼") : "");
      }))), h("tbody", {}, rows.map((s) => h("tr", {}, COL.map(([k, , al, g]) => {
        if (k === "d") return h("td", { class: "num", text: fmtDate(String(s.d).slice(0, 10)) });
        if (k === "v") return h("td", {}, s.v || "—", h("span", { class: "sub", text: [[s.c, s.st].filter(Boolean).join(", "), lc(s.n) !== lc(c.q) ? s.n : ""].filter(Boolean).join(" · ") }));
        if (k === "pace") { const p = pace(s); return h("td", {}, p ? h("span", { class: `pill ${p[0]}`, text: p[1] }) : "—"); }
        const v = g(s); return h("td", { class: `num ${al}`, text: v == null ? "—" : MONEY.has(k) ? fmtMoney(v) : fmtInt(v) });
      })))))) : h("p", { class: "muted", text: "Neither service lists an upcoming show under that name. Try a shorter or different spelling." }),
      h("p", { class: "note-line", text: "Pace: if this week's StubHub and SeatGeek sales kept up until the show, would they clear under 10% of what's listed there (slow seller) or half or more (selling fast)? Averages cover the whole venue, floor and upper level together." }));
  }
  function paint() {
    const c = q.trim().length > 2 ? marketCheckFor(checks, q) : null, n = st ? Math.max(0, st.cap - st.used) : null;
    left.textContent = st ? st.paused_until ? "Paused: a search was turned away, so the hub stopped asking for a day." : `${n} of ${st.cap} searches left today. The same artist is reused for ${st.reuse_hours} hours.` : "";
    const waiting = c && c.status !== "done"; go.disabled = !!waiting || q.trim().length < 3; go.textContent = waiting ? "Checking…" : c ? "Saved below" : "Check market";
    const recent = checks.filter((x, i, l) => (x.status === "done" || x.status === "failed") && l.findIndex((y) => y.q_norm === x.q_norm) === i).slice(0, 20);
    out.replaceChildren(waiting ? h("p", { class: "muted", text: "Checking both services. This takes a few seconds with this computer's Chrome open, or up to a minute or two from your phone while your computer is on." }) : "", c && c.status === "done" ? results(c) : "",
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Saved from the last 7 days" })), recent.length ? h("ul", { class: "today-list" }, recent.map((x) => h("li", {},
        h("a", { href: `#market/${encodeURIComponent(x.q)}`, onclick: () => { q = input.value = x.q; paint(); scrollTo(0, 0); } }, h("b", { text: x.q }), x.reason === "auto" ? h("span", { class: "pill", text: "automatic" }) : ""),
        h("span", { class: "sub", text: x.status === "failed" ? `didn't work · ${x.error || "no answer"}` : `${fmtInt(shows(x).length)} shows · checked ${ago(x.done_at)}` })))) : h("p", { class: "muted", text: "Nothing checked yet. Search an artist above, or use Check market on a drop or on Sell soon." })));
  }
  await load();
  const off = watchMarket(load);
  return () => { dead = true; off(); };
}
