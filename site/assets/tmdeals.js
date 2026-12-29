// Live list of Ticketmaster's own deals page (2-for-1, 4-packs, code offers). The extension reads it every 4 hours.
// One card per show and venue, with every date, both sales histories (yours and PLT, kept apart), the market check, and your Play / Watch / Pass.
import { sb, h, toast, niceError, fmtInt, fmtMoney, fmtDate, copyText } from "./common.js";
import { loadMarket, marketSlot, watchMarket, searchName, marketCheckFor, showFor } from "./market.js";

const OFFER = { "2for1": { t: "2 for 1", code: "TMN241", tip: "Buy two, pay for one, with this code (fees not included)" }, "4pack": { t: "4-Pack", tip: "Pick the Me+3 or 4-Pack ticket type at checkout. The saving varies by show." }, TMNTX: { t: "Up to 50% off", code: "TMNTX", tip: "Use this passcode. The saving varies by show." } };
const MARK = { play: ["✅ Play", "good"], watch: ["👀 Keep an eye on", "warn"], pass: ["✕ Pass", "bad"], seen: ["Looked at", ""] };
const VERDICT = { good: ["Worth a look", "good"], maybe: ["Mixed", "warn"], few: ["Only 1 or 2 sales", ""], weak: ["Weak history", "bad"], none: ["No history", ""] };
const UI = { mark: "new", verdict: "all", major: "All", offer: "all", when: "all", state: "", q: "", sort: "best", show: 40, open: new Set() };
const FEES = 0.27; // measured against TicketMetric's all-in prices: fees add about 27% of the listed price, and 2-for-1 does not discount them
const n = (v) => (v == null ? null : Number(v));
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`; };
const day = (r) => r.local_at.slice(0, 10), clock = (r) => { const [H, M] = r.local_at.slice(11, 16).split(":").map(Number); return `${H % 12 || 12}:${String(M).padStart(2, "0")} ${H < 12 ? "AM" : "PM"}`; };
export const keyOf = (r) => `${(r.artists[0] || r.name).toLowerCase()}|${(r.venue || "").toLowerCase()}`;

// cheapest ticket after the offer, with fees. Only 2-for-1 has a known saving; for the others this is the full listed price.
export const estCost = (r) => (r.lo ? r.lo * ((r.offers.includes("2for1") ? 0.5 : 1) + FEES) : null);
export function judge(rows) {
  const x = rows.find((r) => r.h)?.h, est = Math.min(...rows.map((r) => estCost(r) ?? Infinity)), cost = Number.isFinite(est) ? est : null;
  const own = rows.some((r) => r.held || r.here);
  if (!x) return { v: "none", cost, s: own ? 900 : 0 };
  const my = n(x.my_n) || 0, pl = n(x.plt_n) || 0, sales = my + pl, roi = ((n(x.my_roi) || 0) * my + (n(x.plt_roi) || 0) * pl) / (sales || 1);
  const low = [n(x.my_p25), n(x.plt_p25)].filter((v) => v > 0), sells = low.length ? Math.min(...low) : null, room = sells && cost ? sells / cost - 1 : null;
  if (sales < 3) return { v: "few", cost, sells, room, roi, sales, s: (own ? 1200 : 0) + 300 + Math.min(200, (room || 0) * 60) };
  const v = roi < 0 ? "weak" : sales >= 5 && roi >= 12 && room != null && room >= 0.15 ? "good" : "maybe";
  return { v, cost, sells, room, roi, sales, s: (own ? 1200 : 0) + (v === "good" ? 1000 : v === "maybe" ? 500 : 100) + Math.min(200, (room || 0) * 60) + Math.min(100, sales) };
}

export async function renderTmDeals(box) {
  box.replaceChildren(h("p", { class: "muted", text: "Loading live deals…" }));
  const [list, st, mk, checks] = await Promise.all([sb.rpc("tm_deals_list"), sb.from("tm_deals_state").select("*").maybeSingle(), sb.from("tm_marks").select("k,mark,note,at"), loadMarket().catch(() => [])]);
  if (list.error) throw list.error;
  const rows = list.data || [], state = st.data, marks = new Map((mk.data || []).map((m) => [m.k, m])); let market = checks || [];
  const groups = [...rows.reduce((m, r) => { const k = keyOf(r); (m.get(k) || m.set(k, []).get(k)).push(r); return m; }, new Map())].map(([k, rs]) => {
    rs.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return { k, rows: rs, r: rs[0], name: rs[0].artists[0] || rs[0].name, j: judge(rs), offers: [...new Set(rs.flatMap((x) => x.offers))], lo: Math.min(...rs.map((x) => x.lo ?? Infinity)), hi: Math.max(...rs.map((x) => x.hi ?? 0)), first: rs.map((x) => x.first_seen).sort().at(-1) };
  });
  const markOf = (g) => marks.get(g.k)?.mark || "new", fresh = (g) => { const m = marks.get(g.k); return m && Date.parse(g.first) > Date.parse(m.at); };

  async function setMark(g, mark, note) {
    const old = marks.get(g.k), next = { k: g.k, mark: mark || old?.mark || "seen", note: note ?? old?.note ?? null, at: new Date().toISOString() };
    const { error } = old && mark && old.mark === mark && note === undefined ? await sb.from("tm_marks").delete().eq("k", g.k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    old && mark && old.mark === mark && note === undefined ? marks.delete(g.k) : marks.set(g.k, next);
    paint();
  }
  const book = (label, c, sales, roi, cost, sold) => h("div", { class: `tmd-book ${c}` }, h("b", { text: label }), sales ? h("span", {}, `${fmtInt(sales)} sale${sales === 1 ? "" : "s"} · `, h("b", { class: roi < 0 ? "down" : "up", text: `${roi > 0 ? "+" : ""}${Math.round(roi)}% ROI` }), ` · bought ${fmtMoney(n(cost))} → sold ${fmtMoney(n(sold))}`) : h("span", { class: "muted", text: "no sales on record" }));

  function card(g) {
    const { r, j } = g, x = r.h || g.rows.find((q) => q.h)?.h, m = marks.get(g.k), open = UI.open.has(g.k), chk = marketCheckFor(market, g.name);
    const note = h("input", { value: m?.note || "", placeholder: "Your note…", maxlength: "1000", "aria-label": `Note on ${g.name}`, onchange: (e) => setMark(g, null, e.target.value.trim()) });
    return h("article", { class: `tmd ${m ? `is-${m.mark}` : ""}` },
      h("div", { class: "tmd-top" }, h("div", { class: "tmd-name" }, h("a", { href: r.url, target: "_blank", rel: "noopener noreferrer", text: g.name }), h("small", { text: [r.venue, [r.city, r.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") })),
        h("span", { class: `pill ${VERDICT[j.v][1]}`, text: VERDICT[j.v][0] }), fresh(g) ? h("span", { class: "pill warn", text: "New dates since you looked" }) : ""),
      h("div", { class: "tmd-facts" },
        h("span", {}, h("b", { text: g.rows.length === 1 ? `${fmtDate(day(r))}, ${clock(r)}` : `${g.rows.length} dates` }), g.rows.length > 1 ? ` · ${fmtDate(day(r))} to ${fmtDate(day(g.rows.at(-1)))}` : ""),
        Number.isFinite(g.lo) ? h("span", {}, "Listed ", h("b", { text: g.hi > g.lo ? `${fmtMoney(g.lo)} to ${fmtMoney(g.hi)}` : fmtMoney(g.lo) })) : h("span", { class: "muted", text: "No price listed" }),
        j.cost ? h("span", { title: "Cheapest listed ticket after the offer, plus about 27% fees. Fees are not discounted." }, "About ", h("b", { text: fmtMoney(j.cost) }), " with fees") : "",
        r.sp ? h("span", {}, h("b", { text: r.sp >= 1e6 ? `${(r.sp / 1e6).toFixed(1)}M` : `${Math.round(r.sp / 1e3)}K` }), " Spotify listeners") : "", r.onsale_at ? h("span", { class: "muted", text: `On sale since ${fmtDate(r.onsale_at.slice(0, 10))}` }) : "",
        r.genre ? h("span", { class: "muted", text: r.genre }) : "",
        g.offers.map((o) => OFFER[o] && h("button", { type: "button", class: "code", title: OFFER[o].tip, disabled: !OFFER[o].code, onclick: () => copyText(OFFER[o].code, `Copied ${OFFER[o].code}`) }, OFFER[o].t + (OFFER[o].code ? ` · ${OFFER[o].code}` : "")))),
      h("div", { class: "tmd-books" }, book("You", "me", n(x?.my_n), n(x?.my_roi), x?.my_cost, x?.my_sold), book("PLT", "plt", n(x?.plt_n), n(x?.plt_roi), x?.plt_cost, x?.plt_sold),
        g.rows.filter((q) => q.held).slice(0, 3).map((q) => h("div", {}, h("span", { class: "pill warn", text: `You hold ${q.held.q}` }), ` for ${fmtDate(day(q))}, bought at ${fmtMoney(n(q.held.c))}`)),
        g.rows.filter((q) => q.here).slice(0, 3).map((q) => h("div", {}, h("span", { class: `pill ${n(q.here.roi) < 0 ? "bad" : "good"}`, text: "Same show" }), ` you sold ${q.here.n === 1 ? "once" : `${q.here.n} times`} for ${fmtDate(day(q))} at ${fmtMoney(n(q.here.sold))}, ${Math.round(q.here.roi)}% ROI`))),
      marketSlot(market, { name: g.name, date: day(r), city: r.city, venue: r.venue, eventId: r.id }),
      h("div", { class: "tmd-act" }, Object.entries(MARK).map(([k, [t, c]]) => h("button", { type: "button", class: `small ${m?.mark === k ? `on ${c}` : ""}`, "aria-pressed": String(m?.mark === k), onclick: () => setMark(g, k) }, t)),
        note, h("button", { type: "button", class: "small ghost", "aria-expanded": String(open), onclick: () => { open ? UI.open.delete(g.k) : UI.open.add(g.k); paint(); } }, open ? "Hide dates" : `Dates & prices (${g.rows.length})`)),
      m ? h("small", { class: "muted", text: `You marked this ${ago(m.at)}` }) : "",
      open ? h("div", { class: "table-wrap" }, h("table", { class: "small" }, h("thead", {}, h("tr", {}, ["Date", "Show", "Listed", "Offer", "Sells for (this date)", ""].map((t) => h("th", { text: t })))), h("tbody", {}, g.rows.map((d) => { const s = showFor(chk, { date: day(d), city: d.city, venue: d.venue, eventId: d.id });
        return h("tr", {}, h("td", { text: `${fmtDate(day(d))}, ${clock(d)}` }), h("td", { text: d.artists.length > 1 && d.artists[1] !== g.name ? `${d.name} (${d.artists.slice(1).join(", ")})` : d.name }), h("td", { class: "num", text: d.lo ? (d.hi > d.lo ? `${fmtMoney(d.lo)} to ${fmtMoney(d.hi)}` : fmtMoney(d.lo)) : "—" }), h("td", { text: d.offers.map((o) => OFFER[o]?.t).join(", ") || "—" }),
          h("td", { text: s ? [s.tm?.avg && `TicketMetric ${fmtMoney(s.tm.avg)}`, s.iq?.avg && `DataIQ ${fmtMoney(s.iq.avg)}`].filter(Boolean).join(" · ") || "no sales yet" : "—" }), h("td", {}, h("a", { href: d.url, target: "_blank", rel: "noopener noreferrer", text: "Tickets ↗" }))); })))) : "");
  }

  const top = h("div", { class: "tmd-status" }), bar = h("div", {}), out = h("div", { class: "tmd-list" });
  const sel = (label, k, opts) => { const e = h("select", { class: "auto-w", "aria-label": label }, opts.map(([v, t]) => h("option", { value: v, text: t, selected: UI[k] === v }))); e.onchange = () => { UI[k] = e.value; UI.show = 40; paint(); }; return e; };
  const search = h("input", { type: "search", value: UI.q, placeholder: "Search artist, team, venue, city…", "aria-label": "Search deals", oninput: () => { UI.q = search.value; UI.show = 40; paint(); } });
  const until = { today: 1, week: 7, month: 30 }, now = Date.now();
  const base = (g) => (UI.verdict === "all" || (UI.verdict === "held" ? g.rows.some((r) => r.held || r.here) : g.j.v === UI.verdict)) && (UI.major === "All" || g.r.major === UI.major) && (UI.offer === "all" || g.offers.includes(UI.offer)) && (!UI.state || g.r.state === UI.state)
    && (UI.when === "all" || g.rows.some((r) => Date.parse(r.starts_at) - now < until[UI.when] * 86400000)) && (!UI.q || `${g.name} ${g.rows.map((r) => r.name).join(" ")} ${g.r.venue} ${g.r.city} ${g.r.state}`.toLowerCase().includes(UI.q.toLowerCase().trim()));
  const SORT = { best: (a, b) => b.j.s - a.j.s || a.r.starts_at.localeCompare(b.r.starts_at), soon: (a, b) => a.r.starts_at.localeCompare(b.r.starts_at), cheap: (a, b) => a.lo - b.lo, roi: (a, b) => (b.j.roi ?? -999) - (a.j.roi ?? -999), added: (a, b) => b.first.localeCompare(a.first), name: (a, b) => a.name.localeCompare(b.name) };
  function paint() {
    const hits = groups.filter(base), tabs = [["new", "Not looked at"], ["play", "Plays"], ["watch", "Keep an eye on"], ["pass", "Passed"], ["seen", "Looked at"], ["all", "All"]], pick = (k) => (k === "all" ? hits : hits.filter((g) => markOf(g) === k || (k === "new" && fresh(g) && markOf(g) !== "pass")));
    const shown = pick(UI.mark).sort(SORT[UI.sort]);
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, tabs.map(([k, t]) => h("button", { type: "button", class: UI.mark === k ? "on" : "", onclick: () => { UI.mark = k; UI.show = 40; paint(); } }, `${t} ${fmtInt(pick(k).length)}`))));
    out.replaceChildren(...(shown.length ? shown.slice(0, UI.show).map(card) : [h("p", { class: "muted", text: groups.length ? "Nothing here with these filters." : "The first list is on its way. It needs Chrome open on your computer." })]), shown.length > UI.show ? h("button", { type: "button", onclick: () => { UI.show += 40; paint(); } }, `Show more (${fmtInt(shown.length - UI.show)} left)`) : "");
  }
  const uniq = (f) => [...new Set(groups.map(f).filter(Boolean))].sort();
  const go = h("button", { type: "button", class: "small", onclick: () => { window.postMessage({ type: "hub-tmd-go" }, location.origin); toast(document.documentElement.dataset.hubExtension ? "Checking Ticketmaster. This takes about a minute." : "Open the hub in Chrome on your computer to refresh."); go.disabled = true; setTimeout(() => (go.disabled = false), 60000); } }, "Refresh now");
  top.replaceChildren(h("span", {}, state?.at ? [h("b", { text: `${fmtInt(rows.length)} live deals` }), ` across ${fmtInt(groups.length)} shows · updated ${ago(state.at)}${state.added ? ` · ${fmtInt(state.added)} new last time` : ""}`] : "Waiting for the first list"), state?.error ? h("span", { class: "down", text: `Last try didn't work (${state.error})` }) : "", h("span", { class: "spacer" }), h("a", { class: "btn small ghost", href: "https://www.ticketmaster.com/ticketdeals", target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster page ↗" }), go);
  box.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Ticketmaster deals" }), h("p", { class: "sub", text: "Everything on Ticketmaster's deals page, checked every 4 hours against what you and PLT have sold. Mark each one so you know what you've been through." }))), top, bar, h("div", { class: "tmd-filters" }, search,
    sel("History", "verdict", [["all", "Any history"], ["good", "Worth a look"], ["maybe", "Mixed"], ["few", "Only 1 or 2 sales"], ["weak", "Weak history"], ["none", "No history"], ["held", "You hold or sold this show"]]),
    sel("Type", "major", [["All", "All types"], ...uniq((g) => g.r.major).map((v) => [v, v])]), sel("Offer", "offer", [["all", "All offers"], ["2for1", "2 for 1"], ["4pack", "4-Pack"], ["TMNTX", "Up to 50% off"]]),
    sel("When", "when", [["all", "Any date"], ["today", "Next 24 hours"], ["week", "Next 7 days"], ["month", "Next 30 days"]]), sel("State", "state", [["", "All states"], ...uniq((g) => g.r.state).map((v) => [v, v])]),
    sel("Sort", "sort", [["best", "Sort: Best history"], ["soon", "Sort: Soonest"], ["cheap", "Sort: Cheapest"], ["roi", "Sort: Best ROI"], ["added", "Sort: Newest added"], ["name", "Sort: A to Z"]])), out);
  paint();
  return watchMarket(async () => { market = await loadMarket().catch(() => market); paint(); });
}
