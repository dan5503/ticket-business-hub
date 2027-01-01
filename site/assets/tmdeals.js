// Live list of Ticketmaster's own deals page (2-for-1, 4-packs, code offers). The extension reads it every 4 hours.
// One line per show and venue; click it for every date, both sales histories (yours and PLT, kept apart), the market check, and your Play / Watch / Pass.
import { sb, h, toast, niceError, fmtInt, fmtMoney, fmtDate, copyText } from "./common.js";
import { pushLine } from "./push.js";
import { loadMine, losing, mineTag, mineBlock } from "./mine.js";
import { loadMarket, marketSlot, dpBtns, dpUrl, marketBlock, marketMove, vividNeed, vividOld, vividPrice, vividBtn, vividNote, watchMarket, searchName } from "./market.js";

const OFFER = { "2for1": { t: "2 for 1", code: "TMN241", tip: "Buy two, pay for one, with this code (fees not included)" }, "4pack": { t: "4-Pack", tip: "Pick the Me+3 or 4-Pack ticket type at checkout. The saving varies by show." }, TMNTX: { t: "Up to 50% off", code: "TMNTX", tip: "Use this passcode. The saving varies by show." } };
const MARK = { play: ["✓", "good", "Play"], watch: ["◉", "warn", "Keep an eye on"], pass: ["✕", "bad", "Pass"] };
const VERDICT = { good: ["Worth a look", "good"], maybe: ["Mixed", "warn"], few: ["Only 1 or 2 sales", ""], weak: ["Weak history", "bad"], none: ["No history", ""] };
const UI = { mark: "new", verdict: "all", major: "All", offer: "all", stock: "all", when: "all", state: "", q: "", sort: ["best", -1], show: 60, open: null, stay: new Set(), filters: false };
const FEES = 1.27, HALF = 0.92; // when there's no real price yet: across the deals we could check, the cheapest ticket with fees came to about 1.27x the listed "from" price, or 0.92x on 2-for-1 (cheap tiers are often gone)
const n = (v) => (v == null ? null : Number(v));
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`; };
const day = (r) => r.local_at.slice(0, 10), clock = (r) => { const [H, M] = r.local_at.slice(11, 16).split(":").map(Number); return `${H % 12 || 12}:${String(M).padStart(2, "0")} ${H < 12 ? "AM" : "PM"}`; };
export const keyOf = (r) => `${(r.artists[0] || r.name).toLowerCase()}|${(r.venue || "").toLowerCase()}`;

// What one ticket really costs you, fees included: what you typed from checkout, else TicketMetric's cheapest primary ticket
// (matches Ticketmaster's checkout), else an estimate.
export const costOf = (r, hit, paid) => (Number(paid) > 0 ? { v: Number(paid), src: "you" } : r.ended ? null : Number(hit?.tm?.pmin) > 0 ? { v: Number(hit.tm.pmin), src: "tm" } : r.lo ? { v: r.lo * (r.offers.includes("2for1") ? HALF : FEES), src: "est" } : null);
// Is the advertised price still on Ticketmaster? Compares it with TicketMetric's cheapest primary ticket left (fees included).
// Checked on 387 live deals: a 2-for-1 that's still there costs about 0.55 to 0.95x the listed price, one that's gone 1.15x and up; other offers sit near 1.2x while the cheapest seats last.
export function stockOf(r, hit) {
  if (r.ended) return { s: "gone", t: `This deal came off Ticketmaster's deals page around ${fmtDate(new Date(r.ended).toLocaleDateString("en-CA"))}. You marked the show, so it stays here until the event` };
  const p = Number(hit?.tm?.pmin) || 0, lo = Number(r.lo) || 0, two = r.offers.includes("2for1");
  if (hit?.tm?.left === 0) return { s: "gone", t: "No Ticketmaster tickets were left" };
  if (!p || !lo) return { s: "", t: "TicketMetric hasn't checked this one yet, so look on Ticketmaster" };
  if (two ? p >= lo * 1.15 && p - lo * 0.5 > 14 : p > lo * 1.5 && p - lo > 12) return { s: "gone", t: two ? `Only the regular price is showing (${fmtMoney(p, true)} with fees). The half-price tickets are gone or need the code.` : `The ${fmtMoney(lo)} tickets are gone. Cheapest left is ${fmtMoney(p, true)} with fees.` };
  if (two ? p <= lo * 0.95 : p <= lo * 1.5) return { s: "yes", t: `Ticketmaster lists ${fmtMoney(p, true)} with fees as its lowest price, but those seats can already be gone. Check the seat map before counting on it` };
  return { s: "", t: `Can't tell. Cheapest left is ${fmtMoney(p, true)} with fees.` };
}
const cheapest = (cs) => { const a = cs.filter(Boolean), real = a.filter((c) => c.src !== "est"); return (real.length ? real : a).sort((x, y) => x.v - y.v)[0] || null; };
export function judge(rows, c) {
  const x = rows.find((r) => r.h)?.h, cost = c?.v ?? null;
  const own = rows.some((r) => r.held || r.here);
  if (!x) return { v: "none", cost, s: own ? 900 : 0 };
  const my = n(x.my_n) || 0, pl = n(x.plt_n) || 0, sales = my + pl, roi = ((n(x.my_roi) || 0) * my + (n(x.plt_roi) || 0) * pl) / (sales || 1);
  const low = [n(x.my_p25), n(x.plt_p25)].filter((v) => v > 0), sells = low.length ? Math.min(...low) : null, room = sells && cost ? sells / cost - 1 : null;
  if (sales < 3) return { v: "few", cost, sells, room, roi, sales, s: (own ? 1200 : 0) + 300 + Math.min(200, (room || 0) * 60) };
  const v = roi < 0 ? "weak" : sales >= 5 && roi >= 12 && room != null && room >= 0.15 ? "good" : "maybe";
  return { v, cost, sells, room, roi, sales, s: (own ? 1200 : 0) + (v === "good" ? 1000 : v === "maybe" ? 500 : 100) + Math.min(200, (room || 0) * 60) + Math.min(100, sales) };
}

const numbers = (old = {}) => sb.rpc("tm_deals_market").then((r) => r.data || old, () => old); // DataIQ and TicketMetric for every live deal we have them for

export async function renderTmDeals(box, mark) {
  if (mark) UI.mark = mark;
  box.replaceChildren(h("p", { class: "muted", text: "Loading live deals…" }));
  const [list, st, mk, checks, nums, own] = await Promise.all([sb.rpc("tm_deals_list"), sb.from("tm_deals_state").select("*").maybeSingle(), sb.from("tm_marks").select("k,mark,note,at,paid"), loadMarket().catch(() => []), numbers(), loadMine()]);
  if (list.error) throw list.error;
  const rows = list.data || [], state = st.data, marks = new Map((mk.data || []).map((m) => [m.k, m])); let market = checks || [], hits = nums, mine = own; UI.stay.clear();
  const groups = [...rows.reduce((m, r) => { const k = keyOf(r); (m.get(k) || m.set(k, []).get(k)).push(r); return m; }, new Map())].map(([k, rs]) => {
    rs.sort((a, b) => Boolean(a.ended) - Boolean(b.ended) || a.starts_at.localeCompare(b.starts_at));
    return { k, ended: rs.every((x) => x.ended), rows: rs, r: rs[0], name: rs[0].artists[0] || rs[0].name, offers: [...new Set(rs.flatMap((x) => x.offers))], lo: Math.min(...rs.map((x) => x.lo ?? Infinity)), hi: Math.max(...rs.map((x) => x.hi ?? 0)), first: rs.map((x) => x.first_seen).sort().at(-1) };
  });
  const markOf = (g) => marks.get(g.k)?.mark || "new", fresh = (g) => { const m = marks.get(g.k); return m && Date.parse(g.first) > Date.parse(m.at); };
  // Lowest resale ticket against your cost, for the date with the most room. "Buy only if resale isn't already cheaper."
  // Vivid's price before fees decides when we have it; otherwise the lowest on StubHub or SeatGeek.
  function price(g) {
    g.m = null; const paid = marks.get(g.k)?.paid; g.c = cheapest(g.rows.map((r) => costOf(r, hits[r.id], paid))); g.j = judge(g.rows, g.c);
    for (const r of g.rows) {
      const s = hits[r.id], other = Math.min(...[s?.tm?.shg, s?.iq?.sgg || s?.tm?.sgg].map(Number).filter((v) => v > 0)), vv = n(s?.vv?.b) || null, low = vv == null ? other : vividOld(s.vv) ? Math.min(vv, other) : vv, c = costOf(r, s, paid), cost = c?.v ?? null, real = Boolean(c && c.src !== "est");
      if (!s || !Number.isFinite(low)) continue;
      const m = { low, vv: s.vv, other: Number.isFinite(other) ? other : null, cost, c, real, room: cost ? low / cost - 1 : null, avg: s.tm?.avg || s.iq?.avg || null, week: Math.max(Number(s.tm?.s7) || 0, Number(s.iq?.s7) || 0), wk: [s.iq && ["DataIQ", Number(s.iq.s7) || 0], s.tm && ["TicketM", Number(s.tm.s7) || 0]].filter(Boolean), date: day(r), id: r.id };
      const listed = (Number(s.tm?.shl) || 0) + (Number(s.tm?.sgl) || 0); m.slow = Boolean(s.tm || s.iq) && (m.week < 10 || (listed > 0 && m.week / listed < 0.005)); // hardly any of what's listed is selling
      if (!g.m || (m.real && !g.m.real) || (m.real === g.m.real && (m.room ?? -9) > (g.m.room ?? -9))) g.m = m;
    }
  }
  groups.forEach(price);
  const signal = (g) => (g.ended ? ["Deal ended", "muted"] : g.m?.room != null ? (g.m.room >= 0.3 ? (g.m.slow ? ["Slow seller", "warn"] : g.m.real ? ["Room", "good"] : ["Check cost", "warn"]) : g.m.room >= 0 ? ["Thin", "warn"] : ["Resale cheaper", "bad"]) : VERDICT[g.j.v]);

  const stock = (g) => { const q = g.rows.find((x) => x.id === g.m?.id) || g.rows.find((x) => hits[x.id]) || g.r; return { ...stockOf(q, hits[q.id]), at: hits[q.id]?.at }; };
  const stockTag = (k, long) => h("small", { class: `tl-stock ${k.s}`, title: `${k.t}${k.at ? `, checked ${ago(k.at)}` : ""}.` }, k.t.startsWith("This deal") ? "ended" : k.s === "yes" ? "check seats" : k.s === "gone" ? "✕ gone" : k.t.startsWith("Can") ? "not sure" : "not checked", long && k.at ? ` ${ago(k.at)}` : "");
  // a Vivid click is worth it when the show looks good, or you're buying or watching it
  const vvOf = (g) => g.m?.vv || g.rows.map((q) => hits[q.id]?.vv).find(Boolean);
  const needVivid = (g) => { const m = markOf(g); return vividNeed(g.name, vvOf(g), m !== "pass" && (["play", "watch"].includes(m) || (g.m?.room != null ? g.m.room >= 0.3 && !g.m.slow : g.j.v === "good"))); };

  async function setMark(g, mark, note, paid) {
    const old = marks.get(g.k), next = { k: g.k, mark: mark || old?.mark || "seen", note: note ?? old?.note ?? null, paid: paid === undefined ? old?.paid ?? null : paid, at: new Date().toISOString() };
    const off = old && mark && old.mark === mark, keep = off && (old.note || old.paid); if (keep) next.mark = "seen"; // un-marking keeps your note and price
    const { error } = off && !keep ? await sb.from("tm_marks").delete().eq("k", g.k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    off && !keep ? marks.delete(g.k) : marks.set(g.k, next);
    if (paid === undefined) UI.stay.delete(g.k); price(g); paint();
  }
  const costText = (c) => (c ? `${c.src === "est" ? "~" : ""}${fmtMoney(Math.round(c.v))}` : "–"), costTip = (c) => (!c ? "" : c.src === "you" ? "The checkout price you typed in" : c.src === "tm" ? "Ticketmaster's lowest listed price, fees included. Those seats may already be gone." : "Estimate with fees. The cheapest tier may be gone, so check Ticketmaster.");
  const book = (label, c, sales, roi, cost, sold) => h("div", { class: `tmd-book ${c}` }, h("b", { text: label }), sales ? h("span", {}, `${fmtInt(sales)} sale${sales === 1 ? "" : "s"} · `, h("b", { class: roi < 0 ? "down" : "up", text: `${roi > 0 ? "+" : ""}${Math.round(roi)}% ROI` }), ` · bought ${fmtMoney(n(cost))} → sold ${fmtMoney(n(sold))}`) : h("span", { class: "muted", text: "no sales on record" }));

  const pc = (v) => `${v > 0 ? "+" : ""}${Math.round(v)}%`;
  const hist = (sales, roi) => (sales ? h("span", {}, h("b", { class: roi < 0 ? "down" : "up", text: pc(roi) }), h("small", { text: ` ${fmtInt(sales)}` })) : h("span", { class: "tl-no", text: "–" }));
  // click opens the full picture, and counts as "looked at"
  function toggle(g) {
    if (UI.open === g.k) { UI.open = null; return paint(); }
    UI.open = g.k;
    if (!marks.has(g.k)) { UI.stay.add(g.k); const m = { k: g.k, mark: "seen", note: null, paid: null, at: new Date().toISOString() }; marks.set(g.k, m); sb.from("tm_marks").upsert(m, { onConflict: "owner_id,k" }).then(({ error }) => { if (error) { marks.delete(g.k); toast(niceError(error), "error"); } }); }
    paint();
  }
  function row(g) {
    const { r, j } = g, x = g.rows.find((q) => q.h)?.h, m = marks.get(g.k), open = UI.open === g.k, [sig, tone] = signal(g), tag = mineTag(g.rows.map((q) => mine[q.id])), move = tag || m?.mark === "watch" ? marketMove(hits[(g.rows.find((q) => mine[q.id] && hits[q.id]) || g.rows.find((q) => hits[q.id]) || r).id]) : null;
    return h("div", { class: `tl-item ${open ? "open" : ""} ${m ? `is-${m.mark}` : ""} ${losing(g.rows.map((q) => mine[q.id])) ? "is-losing" : ""}` },
      h("div", { class: "tl-row", onclick: (e) => { if (!e.target.closest("button.tl-m, a, button.code")) toggle(g); } },
        h("button", { type: "button", class: "tl-name", "aria-expanded": String(open) }, h("b", { text: g.name }), h("small", { text: [r.venue, [r.city, r.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") }), tag || move || fresh(g) ? h("span", { class: "tl-tags" }, tag || "", move || "", fresh(g) ? h("i", { text: "New dates" }) : "") : ""),
        h("span", { class: "tl-date" }, fmtDate(day(r)).replace(/, \d{4}$/, ""), g.rows.length > 1 ? h("small", { text: `${g.rows.length} dates` }) : ""),
        h("span", { class: "tl-offer", text: g.offers.map((o) => OFFER[o]?.t).join(", ") || "–" }),
        h("span", { class: "tl-n", "data-l": "Cost" }, (g.m?.c || g.c) ? h("b", { class: (g.m?.c || g.c).src === "est" ? "tl-est" : "", title: costTip(g.m?.c || g.c), text: costText(g.m?.c || g.c) }) : h("span", { class: "tl-no", text: "–" }), stockTag(stock(g))),
        h("span", { class: "tl-n", "data-l": "Vivid" }, vividPrice(vvOf(g), g.name, g.m?.other, needVivid(g))),
        h("span", { class: "tl-n tl-sh" }, g.m?.other ? fmtMoney(Math.round(g.m.other)) : h("span", { class: "tl-no", text: "–" })),
        h("span", { class: "tl-sig" }, h("span", { class: `pill ${tone}`, text: !g.ended && g.m?.room != null ? `${sig} ${pc(g.m.room * 100)}` : sig })),
        h("span", { class: "tl-n tl-hide tl-wk" }, g.m?.wk.length ? g.m.wk.map(([src, v]) => h(m?.mark === "watch" ? "a" : "span", m?.mark === "watch" ? { class: "dp-num", href: dpUrl(src === "DataIQ" ? "iq" : "tm", { name: g.name, date: g.m.date, eventId: g.m.id }, hits[g.m.id]), target: "_blank", rel: "noopener noreferrer", title: `Open this show on ${src === "DataIQ" ? src : "TicketMetric"}` } : {}, h("small", { text: src }), h("b", { text: fmtInt(v) }))) : h("span", { class: "tl-no", text: "–" })),
        h("span", { class: "tl-n", "data-l": "My ROI" }, hist(n(x?.my_n), n(x?.my_roi))), h("span", { class: "tl-n", "data-l": "PLT ROI" }, hist(n(x?.plt_n), n(x?.plt_roi))),
        h("span", { class: "tl-marks" }, Object.entries(MARK).map(([k, [t, c, l]]) => h("button", { type: "button", class: `tl-m ${m?.mark === k ? `on ${c}` : ""}`, title: l, "aria-label": `${l}: ${g.name}`, "aria-pressed": String(m?.mark === k), onclick: () => setMark(g, k) }, t)))),
      open ? detail(g, x, m) : "");
  }
  // what's behind the Vivid price, for the date shown, and a way to refresh it
  function vividRow(g, r) {
    const v = hits[r.id]?.vv, b = h("button", { type: "button", class: "small ghost" }, v ? "Refresh" : "Check Vivid now");
    b.onclick = async () => { b.disabled = true; const { error } = await sb.rpc("vivid_ask", { p_id: r.id }); if (error) { b.disabled = false; return toast(niceError(error), "error"); } const { data: until } = await sb.rpc("vivid_paused"); if (until) { b.textContent = `Vivid checks are paused until ${new Date(until).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}. Use the link for now.`; return; }
      window.postMessage({ type: "hub-vivid-go" }, location.origin); b.textContent = "Asked. If Vivid lists it, the price fills in by itself."; };
    return h("div", { class: "mk-line" }, h("b", { text: "Vivid get-in" }), v?.b ? [h("b", { class: "up", text: fmtMoney(n(v.b)) }), h("span", { class: "muted", text: "before fees" }), v.a ? h("span", { text: `all-in ${fmtMoney(n(v.a))}` }) : "", v.q ? h("span", { text: `${fmtInt(v.q)} tickets listed` }) : "", h("span", { class: "muted", text: `for ${fmtDate(day(r))}, checked ${ago(v.at)}` })] : h("span", { class: "muted", text: "No price saved for this show yet." }), b);
  }
  function detail(g, x, m) {
    const { r } = g, best = g.rows.find((q) => q.id === g.m?.id) || g.rows.find((q) => hits[q.id]);
    const note = h("input", { value: m?.note || "", placeholder: "Your note…", maxlength: "1000", "aria-label": `Note on ${g.name}`, onchange: (e) => { UI.stay.add(g.k); setMark(g, null, e.target.value.trim()); } });
    const kv = (k, ...v) => h("div", {}, h("small", { text: k }), h("span", {}, v));
    const shown = best || r, c = g.m?.c || costOf(shown, hits[shown.id], m?.paid), vb = n(hits[shown.id]?.vv?.b);
    const paid = h("input", { type: "number", min: "0", step: "0.01", inputmode: "decimal", class: "tl-paid", value: m?.paid ?? "", placeholder: "Checkout price per seat", "aria-label": `Checkout price per seat for ${g.name}`, onchange: (e) => { UI.stay.add(g.k); setMark(g, null, undefined, Number(e.target.value) > 0 ? Number(e.target.value) : null); } });
    return h("div", { class: "tl-detail" },
      h("div", { class: "tl-links" }, shown.url ? h("a", { class: "btn small primary", href: shown.url, target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster ↗" }) : "", vividBtn(hits[shown.id]?.vv, g.name), m?.mark === "watch" ? dpBtns({ name: g.name, date: day(shown), eventId: shown.id }, hits[shown.id]) : "", h("span", { class: `tl-stock big ${stockOf(shown, hits[shown.id]).s}`, text: `${stockOf(shown, hits[shown.id]).t.replace(/\.$/, "")}${hits[shown.id]?.tm && !shown.ended ? `. Checked ${ago(hits[shown.id].at)}` : ""}.` })),
      g.rows.map((q) => mineBlock(mine[q.id], day(q))),
      c ? h("p", { class: "tl-math" }, "Your cost with fees ", h("b", { text: `${c.src === "est" ? "about " : ""}${fmtMoney(c.v, true)}` }), c.src === "you" ? " (from your checkout)" : c.src === "est" ? " (estimate, check Ticketmaster)" : ` (lowest listed price, checked ${ago(hits[shown.id].at)})`,
        vb ? [" · Vivid get-in ", h("b", { text: fmtMoney(vb, true) }), " · ", h("b", { class: vb > c.v ? "up" : "down", text: `${vb >= c.v ? "+" : "-"}${fmtMoney(Math.abs(vb - c.v), true)} a ticket` }), h("span", { class: "muted", text: " before your selling fee" })] : "") : "",
      h("div", { class: "tl-kv" }, kv("Listed price", Number.isFinite(g.lo) ? (g.hi > g.lo ? `${fmtMoney(g.lo)} to ${fmtMoney(g.hi)}` : fmtMoney(g.lo)) : "not shown"),
        kv("Offer", g.offers.map((o) => OFFER[o] && h("button", { type: "button", class: "code", title: OFFER[o].tip, disabled: !OFFER[o].code, onclick: () => copyText(OFFER[o].code, `Copied ${OFFER[o].code}`) }, OFFER[o].t + (OFFER[o].code ? ` · ${OFFER[o].code}` : "")))),
        r.sp ? kv("Spotify listeners", r.sp >= 1e6 ? `${(r.sp / 1e6).toFixed(1)}M` : `${Math.round(r.sp / 1e3)}K`) : "", r.genre ? kv("Type", r.genre) : "", r.onsale_at ? kv("On sale since", fmtDate(r.onsale_at.slice(0, 10))) : ""),
      g.offers.includes("2for1") ? "" : h("p", { class: "muted small", text: "The saving on this offer isn't published, so an estimated cost is the full price plus fees. You may pay less." }),
      h("div", { class: "tmd-books" }, h("small", { class: "muted", text: "Every past sale of this artist, any show. You and PLT kept apart." }), book("MY OWN", "me", n(x?.my_n), n(x?.my_roi), x?.my_cost, x?.my_sold), book("PLT", "plt", n(x?.plt_n), n(x?.plt_roi), x?.plt_cost, x?.plt_sold),),
      best && (hits[best.id].tm || hits[best.id].iq) ? marketBlock(hits[best.id], day(best), vividRow(g, best)) : [vividRow(g, best || r), marketSlot(market, { name: g.name, date: day(r), city: r.city, venue: r.venue, eventId: r.id })],
      h("div", { class: "table-wrap" }, h("table", { class: "small" }, h("thead", {}, h("tr", {}, ["Date", "Show", "Listed", "Offer", "Cost with fees", "Vivid get-in", "Average sale", ""].map((t) => h("th", { text: t })))), h("tbody", {}, g.rows.map((d) => { const s = hits[d.id];
        return h("tr", {}, h("td", { text: `${fmtDate(day(d))}, ${clock(d)}` }), h("td", { text: d.name }), h("td", { class: "num", text: d.lo ? (d.hi > d.lo ? `${fmtMoney(d.lo)} to ${fmtMoney(d.hi)}` : fmtMoney(d.lo)) : "—" }), h("td", { text: d.offers.map((o) => OFFER[o]?.t).join(", ") || "—" }), h("td", { class: "num", title: costTip(costOf(d, s, m?.paid)), text: costText(costOf(d, s, m?.paid)) }),
          h("td", {}, vividPrice(s?.vv, g.name)), h("td", { text: s ? [s.tm?.avg && `TicketMetric ${fmtMoney(s.tm.avg)}`, s.iq?.avg && `DataIQ ${fmtMoney(s.iq.avg)}`].filter(Boolean).join(" · ") || "no sales yet" : "—" }), h("td", {}, h("a", { href: d.url, target: "_blank", rel: "noopener noreferrer", text: "Tickets ↗" }))); })))),
      h("div", { class: "tl-foot" }, note, paid, m ? h("small", { class: "muted", text: `${m.mark === "seen" ? "Looked at" : `Marked ${MARK[m.mark][2]}`} ${ago(m.at)}` }) : ""));
  }

  let alerts = null;
  const vnote = h("div", { class: "vv-note" }), rank = (g) => (["play", "watch"].includes(markOf(g)) ? 1e6 : 0) + COLS.find((c) => c[0] === "best")[2](g), tellVivid = () => vnote.replaceChildren(vividNote([...groups].sort((a, b) => rank(b) - rank(a)).map((g) => ({ name: g.name, v: vvOf(g), need: needVivid(g) }))));
  const top = h("div", { class: "tmd-status" }), bar = h("div", {}), out = h("div", { class: "tl" });
  const sel = (label, k, opts) => { const e = h("select", { class: "auto-w", "aria-label": label }, opts.map(([v, t]) => h("option", { value: v, text: t, selected: UI[k] === v }))); e.onchange = () => { UI[k] = e.value; UI.show = 60; paint(); }; return e; };
  const search = h("input", { type: "search", value: UI.q, placeholder: "Search artist, team, venue, city…", "aria-label": "Search deals", oninput: () => { UI.q = search.value; UI.show = 60; paint(); } });
  const until = { today: 1, week: 7, month: 30 }, now = Date.now();
  const base = (g) => (UI.verdict === "all" || (UI.verdict === "held" ? g.rows.some((r) => r.held || r.here) : g.j.v === UI.verdict)) && (UI.major === "All" || g.r.major === UI.major) && (UI.stock === "all" || stock(g).s === UI.stock) && (UI.offer === "all" || g.offers.includes(UI.offer)) && (!UI.state || g.r.state === UI.state)
    && (UI.when === "all" || g.rows.some((r) => Date.parse(r.starts_at) - now < until[UI.when] * 86400000)) && (!UI.q || `${g.name} ${g.rows.map((r) => r.name).join(" ")} ${g.r.venue} ${g.r.city} ${g.r.state}`.toLowerCase().includes(UI.q.toLowerCase().trim()));
  const COLS = [["name", "Show", (g) => g.name.toLowerCase(), 1], ["date", "Date", (g) => g.r.starts_at, 1], ["offer", "Offer", (g) => g.offers.join(), 1], ["cost", "Cost", (g) => (g.m?.c || g.c)?.v, 1, "What one ticket costs you with fees. ~ means it's an estimate because there's no real price yet."], ["vivid", "Vivid get-in", (g) => n(g.m?.vv?.b) || null, -1, "Lowest ticket on Vivid before fees, with the all-in price under it. Click it to open the show on Vivid."], ["resale", "SH / SG", (g) => g.m?.other, -1, "Lowest ticket on StubHub or SeatGeek before buyer fees, at the last check"], ["best", "Verdict", (g) => (g.m?.room != null ? (g.m.room >= 0.3 && !g.m.slow ? (g.m.real ? 7000 : 6500) : g.m.room >= 0 ? 6000 : 5000) + g.m.room * 100 : g.j.s), -1, "Vivid get-in before fees compared with your cost (StubHub or SeatGeek if Vivid has no price yet). Slow seller: few are selling next to how many are listed. Without a market check, it goes by past sales."], ["week", "Market/wk", (g) => g.m?.week, -1, "MARKET, not you: resale tickets sold by every seller in the last 7 days. DataIQ and TicketMetric (TicketM) each track different sites, so they count differently. Sorting uses the higher one."], ["you", "My ROI", (g) => { const x = g.rows.find((q) => q.h)?.h; return x?.my_n ? n(x.my_roi) : null; }, -1, "Your ROI and number of sales"], ["plt", "PLT ROI", (g) => { const x = g.rows.find((q) => q.h)?.h; return x?.plt_n ? n(x.plt_roi) : null; }, -1, "PLT ROI and number of sales"], ["added", "Newest", (g) => g.first, -1]];
  const sorted = (l) => { const [k, d] = UI.sort, f = COLS.find((c) => c[0] === k)[2]; return [...l].sort((a, b) => { const x = f(a), y = f(b); return x == null || y == null ? (x == null) - (y == null) : (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * d || a.r.starts_at.localeCompare(b.r.starts_at); }); };
  function paint() {
    const hits = groups.filter(base), tabs = [["new", "New to you"], ["play", "Plays"], ["watch", "Watching"], ["pass", "Passed"], ["seen", "Looked at"], ["all", "All"]], pick = (k) => (k === "all" ? hits : hits.filter((g) => (markOf(g) === k && !(k === "new" && g.ended)) || (k === "new" && ((fresh(g) && markOf(g) !== "pass") || UI.stay.has(g.k)))));
    const shown = sorted(pick(UI.mark));
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, tabs.map(([k, t]) => h("button", { type: "button", class: UI.mark === k ? "on" : "", onclick: () => { UI.mark = k; UI.show = 60; UI.open = null; UI.stay.clear(); paint(); } }, `${t} ${fmtInt(pick(k).length)}`))));
    const head = h("div", { class: "tl-row tl-head" }, COLS.slice(0, 10).map(([k, t, , d, tip]) => h("button", { type: "button", class: `tl-h-${k} ${UI.sort[0] === k ? "on" : ""}`, title: tip || `Sort by ${t.toLowerCase()}`, onclick: () => { UI.sort = UI.sort[0] === k ? [k, -UI.sort[1]] : [k, d]; paint(); } }, t, UI.sort[0] === k ? (UI.sort[1] > 0 ? " ▲" : " ▼") : "")), h("span", { text: "Mark" }));
    if (UI.mark === "watch") { alerts ||= pushLine(); }
    out.before(...(alerts ? [alerts] : [])); if (alerts) alerts.classList.toggle("hidden", UI.mark !== "watch");
    out.replaceChildren(...(shown.length ? [head, ...shown.slice(0, UI.show).map(row)] : [h("p", { class: "muted tl-empty", text: groups.length ? UI.mark === "watch" ? "Nothing on your watch list. Mark a show Watch and it stays here until the event, even if its deal ends." : "Nothing here with these filters." : "The first list is on its way. It needs Chrome open on your computer." })]), shown.length > UI.show ? h("button", { type: "button", class: "tl-more", onclick: () => { UI.show += 60; paint(); } }, `Show more (${fmtInt(shown.length - UI.show)} left)`) : "");
    const on = ["verdict", "major", "offer", "stock", "when", "state"].filter((k) => !["all", "All", ""].includes(UI[k])).length; fbtn.textContent = on ? `Filters (${on})` : "Filters";
  }
  const uniq = (f) => [...new Set(groups.map(f).filter(Boolean))].sort();
  const go = h("button", { type: "button", class: "small", onclick: () => { window.postMessage({ type: "hub-tmd-go" }, location.origin); toast(document.documentElement.dataset.hubExtension ? "Checking Ticketmaster. This takes about a minute." : "Open the hub in Chrome on your computer to refresh."); go.disabled = true; setTimeout(() => (go.disabled = false), 60000); } }, "Refresh now");
  top.replaceChildren(h("span", {}, state?.at ? [h("b", { text: `${fmtInt(rows.filter((x) => !x.ended).length)} live deals` }), ` across ${fmtInt(groups.filter((g) => !g.ended).length)} shows · updated ${ago(state.at)}${state.added && state.added < rows.length ? ` · ${fmtInt(state.added)} new last time` : ""}`] : "Waiting for the first list"), state?.error ? h("span", { class: "down", text: `Last try didn't work (${state.error})` }) : "", h("span", { class: "spacer" }), h("a", { class: "btn small ghost", href: "https://www.ticketmaster.com/ticketdeals", target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster page ↗" }), go);
  const fbtn = h("button", { type: "button", onclick: () => { UI.filters = !UI.filters; fbox.classList.toggle("hidden", !UI.filters); } }, "Filters");
  const sorts = h("select", { class: "auto-w tl-sort", "aria-label": "Sort", onchange: (e) => { const c = COLS.find((x) => x[0] === e.target.value); UI.sort = [c[0], c[3]]; paint(); } }, [["best", "Best first"], ["date", "Soonest"], ["cost", "Cheapest"], ["vivid", "Highest Vivid get-in"], ["week", "Selling most"], ["you", "Your best ROI"], ["added", "Newest added"], ["name", "A to Z"]].map(([v, t]) => h("option", { value: v, text: t, selected: UI.sort[0] === v })));
  const fbox = h("div", { class: `tmd-filters ${UI.filters ? "" : "hidden"}` },
    sel("Verdict from past sales", "verdict", [["all", "Any history"], ["good", "Worth a look"], ["maybe", "Mixed"], ["few", "Only 1 or 2 sales"], ["weak", "Weak history"], ["none", "No history"], ["held", "You hold or sold this show"]]),
    sel("Type", "major", [["All", "All types"], ...uniq((g) => g.r.major).map((v) => [v, v])]), sel("Offer", "offer", [["all", "All offers"], ["2for1", "2 for 1"], ["4pack", "4-Pack"], ["TMNTX", "Up to 50% off"]]),
    sel("Advertised price", "stock", [["all", "Any stock"], ["yes", "Lowest price still listed"], ["gone", "Cheapest gone"]]), sel("When", "when", [["all", "Any date"], ["today", "Next 24 hours"], ["week", "Next 7 days"], ["month", "Next 30 days"]]), sel("State", "state", [["", "All states"], ...uniq((g) => g.r.state).map((v) => [v, v])]));
  box.replaceChildren(top, vnote, h("div", { class: "tl-bar" }, bar, search, sorts, fbtn), fbox, out);
  paint(); tellVivid();
  return watchMarket(async () => { [market, hits, mine] = await Promise.all([loadMarket().catch(() => market), numbers(hits), loadMine(mine)]); groups.forEach(price); paint(); tellVivid(); });
}
