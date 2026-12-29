// Live list of Ticketmaster's own deals page (2-for-1, 4-packs, code offers). The extension reads it every 4 hours.
// One line per show and venue; click it for every date, both sales histories (yours and PLT, kept apart), the market check, and your Play / Watch / Pass.
import { sb, h, toast, niceError, fmtInt, fmtMoney, fmtDate, copyText } from "./common.js";
import { loadMarket, marketSlot, marketLine, vividPrice, vividBtn, watchMarket, searchName } from "./market.js";

const OFFER = { "2for1": { t: "2 for 1", code: "TMN241", tip: "Buy two, pay for one, with this code (fees not included)" }, "4pack": { t: "4-Pack", tip: "Pick the Me+3 or 4-Pack ticket type at checkout. The saving varies by show." }, TMNTX: { t: "Up to 50% off", code: "TMNTX", tip: "Use this passcode. The saving varies by show." } };
const MARK = { play: ["✓", "good", "Play"], watch: ["◉", "warn", "Keep an eye on"], pass: ["✕", "bad", "Pass"] };
const VERDICT = { good: ["Worth a look", "good"], maybe: ["Mixed", "warn"], few: ["Only 1 or 2 sales", ""], weak: ["Weak history", "bad"], none: ["No history", ""] };
const UI = { mark: "new", verdict: "all", major: "All", offer: "all", when: "all", state: "", q: "", sort: ["best", -1], show: 60, open: null, stay: new Set(), filters: false };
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

const numbers = (old = {}) => sb.rpc("tm_deals_market").then((r) => r.data || old, () => old); // DataIQ and TicketMetric for every live deal we have them for

export async function renderTmDeals(box) {
  box.replaceChildren(h("p", { class: "muted", text: "Loading live deals…" }));
  const [list, st, mk, checks, nums] = await Promise.all([sb.rpc("tm_deals_list"), sb.from("tm_deals_state").select("*").maybeSingle(), sb.from("tm_marks").select("k,mark,note,at"), loadMarket().catch(() => []), numbers()]);
  if (list.error) throw list.error;
  const rows = list.data || [], state = st.data, marks = new Map((mk.data || []).map((m) => [m.k, m])); let market = checks || [], hits = nums; UI.stay.clear();
  const groups = [...rows.reduce((m, r) => { const k = keyOf(r); (m.get(k) || m.set(k, []).get(k)).push(r); return m; }, new Map())].map(([k, rs]) => {
    rs.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return { k, rows: rs, r: rs[0], name: rs[0].artists[0] || rs[0].name, j: judge(rs), offers: [...new Set(rs.flatMap((x) => x.offers))], lo: Math.min(...rs.map((x) => x.lo ?? Infinity)), hi: Math.max(...rs.map((x) => x.hi ?? 0)), first: rs.map((x) => x.first_seen).sort().at(-1) };
  });
  const markOf = (g) => marks.get(g.k)?.mark || "new", fresh = (g) => { const m = marks.get(g.k); return m && Date.parse(g.first) > Date.parse(m.at); };
  // Lowest resale ticket against your cost, for the date with the most room. "Buy only if resale isn't already cheaper."
  // Vivid's price before fees decides when we have it; otherwise the lowest on StubHub or SeatGeek.
  function price(g) {
    g.m = null;
    for (const r of g.rows) {
      const s = hits[r.id], other = Math.min(...[s?.tm?.shg, s?.tm?.sgg, s?.iq?.sgg].map(Number).filter((v) => v > 0)), vv = n(s?.vv?.b) || null, low = vv ?? other, cost = estCost(r);
      if (!s || !Number.isFinite(low)) continue;
      const m = { low, vv: s.vv, other: Number.isFinite(other) ? other : null, cost, room: cost ? low / cost - 1 : null, avg: s.tm?.avg || s.iq?.avg || null, week: Math.max(Number(s.tm?.s7) || 0, Number(s.iq?.s7) || 0), date: day(r), id: r.id };
      const listed = (Number(s.tm?.shl) || 0) + (Number(s.tm?.sgl) || 0); m.slow = Boolean(s.tm || s.iq) && (m.week < 10 || (listed > 0 && m.week / listed < 0.005)); // hardly any of what's listed is selling
      if (!g.m || (m.room ?? -9) > (g.m.room ?? -9)) g.m = m;
    }
  }
  groups.forEach(price);
  const signal = (g) => (g.m?.room != null ? (g.m.room >= 0.3 ? (g.m.slow ? ["Slow seller", "warn"] : ["Room", "good"]) : g.m.room >= 0 ? ["Thin", "warn"] : ["Resale cheaper", "bad"]) : VERDICT[g.j.v]);

  async function setMark(g, mark, note) {
    const old = marks.get(g.k), next = { k: g.k, mark: mark || old?.mark || "seen", note: note ?? old?.note ?? null, at: new Date().toISOString() };
    const { error } = old && mark && old.mark === mark && note === undefined ? await sb.from("tm_marks").delete().eq("k", g.k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    old && mark && old.mark === mark && note === undefined ? marks.delete(g.k) : marks.set(g.k, next);
    UI.stay.delete(g.k); paint();
  }
  const book = (label, c, sales, roi, cost, sold) => h("div", { class: `tmd-book ${c}` }, h("b", { text: label }), sales ? h("span", {}, `${fmtInt(sales)} sale${sales === 1 ? "" : "s"} · `, h("b", { class: roi < 0 ? "down" : "up", text: `${roi > 0 ? "+" : ""}${Math.round(roi)}% ROI` }), ` · bought ${fmtMoney(n(cost))} → sold ${fmtMoney(n(sold))}`) : h("span", { class: "muted", text: "no sales on record" }));

  const pc = (v) => `${v > 0 ? "+" : ""}${Math.round(v)}%`;
  const hist = (sales, roi) => (sales ? h("span", {}, h("b", { class: roi < 0 ? "down" : "up", text: pc(roi) }), h("small", { text: ` ${fmtInt(sales)}` })) : h("span", { class: "tl-no", text: "–" }));
  // click opens the full picture, and counts as "looked at"
  function toggle(g) {
    if (UI.open === g.k) { UI.open = null; return paint(); }
    UI.open = g.k;
    if (!marks.has(g.k)) { UI.stay.add(g.k); const m = { k: g.k, mark: "seen", note: null, at: new Date().toISOString() }; marks.set(g.k, m); sb.from("tm_marks").upsert(m, { onConflict: "owner_id,k" }).then(({ error }) => { if (error) { marks.delete(g.k); toast(niceError(error), "error"); } }); }
    paint();
  }
  function row(g) {
    const { r, j } = g, x = g.rows.find((q) => q.h)?.h, m = marks.get(g.k), open = UI.open === g.k, [sig, tone] = signal(g), held = g.rows.reduce((t, q) => t + (q.held?.q || 0), 0);
    return h("div", { class: `tl-item ${open ? "open" : ""} ${m ? `is-${m.mark}` : ""}` },
      h("div", { class: "tl-row", onclick: (e) => { if (!e.target.closest("button.tl-m, a, button.code")) toggle(g); } },
        h("button", { type: "button", class: "tl-name", "aria-expanded": String(open) }, h("b", { text: g.name }), h("small", { text: [r.venue, [r.city, r.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") }), held || fresh(g) ? h("span", { class: "tl-tags" }, held ? h("i", { text: `You hold ${held}` }) : "", fresh(g) ? h("i", { text: "New dates" }) : "") : ""),
        h("span", { class: "tl-date" }, fmtDate(day(r)).replace(/, \d{4}$/, ""), g.rows.length > 1 ? h("small", { text: `${g.rows.length} dates` }) : ""),
        h("span", { class: "tl-offer", text: g.offers.map((o) => OFFER[o]?.t).join(", ") || "–" }),
        h("span", { class: "tl-n", "data-l": "Cost" }, g.m?.cost || j.cost ? h("b", { text: fmtMoney(Math.round(g.m?.cost || j.cost)) }) : h("span", { class: "tl-no", text: "–" })),
        h("span", { class: "tl-n", "data-l": "Vivid" }, vividPrice(g.m?.vv || g.rows.map((q) => hits[q.id]?.vv).find(Boolean), g.name)),
        h("span", { class: "tl-n tl-sh" }, g.m?.other ? fmtMoney(Math.round(g.m.other)) : h("span", { class: "tl-no", text: "–" })),
        h("span", { class: "tl-sig" }, h("span", { class: `pill ${tone}`, text: g.m?.room != null ? `${sig} ${pc(g.m.room * 100)}` : sig })),
        h("span", { class: "tl-n tl-hide" }, g.m?.week ? fmtInt(g.m.week) : h("span", { class: "tl-no", text: "–" })),
        h("span", { class: "tl-n", "data-l": "You" }, hist(n(x?.my_n), n(x?.my_roi))), h("span", { class: "tl-n", "data-l": "PLT" }, hist(n(x?.plt_n), n(x?.plt_roi))),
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
    const shown = best || r;
    return h("div", { class: "tl-detail" },
      h("div", { class: "tl-links" }, shown.url ? h("a", { class: "btn small primary", href: shown.url, target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster ↗" }) : "", vividBtn(hits[shown.id]?.vv, g.name)),
      h("div", { class: "tl-kv" }, kv("Listed price", Number.isFinite(g.lo) ? (g.hi > g.lo ? `${fmtMoney(g.lo)} to ${fmtMoney(g.hi)}` : fmtMoney(g.lo)) : "not shown"),
        kv("Offer", g.offers.map((o) => OFFER[o] && h("button", { type: "button", class: "code", title: OFFER[o].tip, disabled: !OFFER[o].code, onclick: () => copyText(OFFER[o].code, `Copied ${OFFER[o].code}`) }, OFFER[o].t + (OFFER[o].code ? ` · ${OFFER[o].code}` : "")))),
        g.m?.avg ? kv("Average resale sale", fmtMoney(g.m.avg)) : "", r.sp ? kv("Spotify listeners", r.sp >= 1e6 ? `${(r.sp / 1e6).toFixed(1)}M` : `${Math.round(r.sp / 1e3)}K`) : "", r.genre ? kv("Type", r.genre) : "", r.onsale_at ? kv("On sale since", fmtDate(r.onsale_at.slice(0, 10))) : ""),
      g.offers.includes("2for1") ? "" : h("p", { class: "muted small", text: "The saving on this offer isn't published, so cost is the full listed price plus fees. You may pay less." }),
      h("div", { class: "tmd-books" }, book("You", "me", n(x?.my_n), n(x?.my_roi), x?.my_cost, x?.my_sold), book("PLT", "plt", n(x?.plt_n), n(x?.plt_roi), x?.plt_cost, x?.plt_sold),
        g.rows.filter((q) => q.held).slice(0, 3).map((q) => h("div", {}, h("span", { class: "pill warn", text: `You hold ${q.held.q}` }), ` for ${fmtDate(day(q))}, bought at ${fmtMoney(n(q.held.c))}`)),
        g.rows.filter((q) => q.here).slice(0, 3).map((q) => h("div", {}, h("span", { class: `pill ${n(q.here.roi) < 0 ? "bad" : "good"}`, text: "Same show" }), ` you sold ${q.here.n === 1 ? "once" : `${q.here.n} times`} for ${fmtDate(day(q))} at ${fmtMoney(n(q.here.sold))}, ${Math.round(q.here.roi)}% ROI`))),
      vividRow(g, best || r),
      best && (hits[best.id].tm || hits[best.id].iq) ? marketLine({ ...hits[best.id], d: day(best), vv: null }, hits[best.id].at) : marketSlot(market, { name: g.name, date: day(r), city: r.city, venue: r.venue, eventId: r.id }),
      h("div", { class: "table-wrap" }, h("table", { class: "small" }, h("thead", {}, h("tr", {}, ["Date", "Show", "Listed", "Offer", "Vivid get-in", "Average sale", ""].map((t) => h("th", { text: t })))), h("tbody", {}, g.rows.map((d) => { const s = hits[d.id];
        return h("tr", {}, h("td", { text: `${fmtDate(day(d))}, ${clock(d)}` }), h("td", { text: d.name }), h("td", { class: "num", text: d.lo ? (d.hi > d.lo ? `${fmtMoney(d.lo)} to ${fmtMoney(d.hi)}` : fmtMoney(d.lo)) : "—" }), h("td", { text: d.offers.map((o) => OFFER[o]?.t).join(", ") || "—" }),
          h("td", {}, vividPrice(s?.vv, g.name)), h("td", { text: s ? [s.tm?.avg && `TicketMetric ${fmtMoney(s.tm.avg)}`, s.iq?.avg && `DataIQ ${fmtMoney(s.iq.avg)}`].filter(Boolean).join(" · ") || "no sales yet" : "—" }), h("td", {}, h("a", { href: d.url, target: "_blank", rel: "noopener noreferrer", text: "Tickets ↗" }))); })))),
      h("div", { class: "tl-foot" }, note, m ? h("small", { class: "muted", text: `${m.mark === "seen" ? "Looked at" : `Marked ${MARK[m.mark][2]}`} ${ago(m.at)}` }) : ""));
  }

  const top = h("div", { class: "tmd-status" }), bar = h("div", {}), out = h("div", { class: "tl" });
  const sel = (label, k, opts) => { const e = h("select", { class: "auto-w", "aria-label": label }, opts.map(([v, t]) => h("option", { value: v, text: t, selected: UI[k] === v }))); e.onchange = () => { UI[k] = e.value; UI.show = 60; paint(); }; return e; };
  const search = h("input", { type: "search", value: UI.q, placeholder: "Search artist, team, venue, city…", "aria-label": "Search deals", oninput: () => { UI.q = search.value; UI.show = 60; paint(); } });
  const until = { today: 1, week: 7, month: 30 }, now = Date.now();
  const base = (g) => (UI.verdict === "all" || (UI.verdict === "held" ? g.rows.some((r) => r.held || r.here) : g.j.v === UI.verdict)) && (UI.major === "All" || g.r.major === UI.major) && (UI.offer === "all" || g.offers.includes(UI.offer)) && (!UI.state || g.r.state === UI.state)
    && (UI.when === "all" || g.rows.some((r) => Date.parse(r.starts_at) - now < until[UI.when] * 86400000)) && (!UI.q || `${g.name} ${g.rows.map((r) => r.name).join(" ")} ${g.r.venue} ${g.r.city} ${g.r.state}`.toLowerCase().includes(UI.q.toLowerCase().trim()));
  const COLS = [["name", "Show", (g) => g.name.toLowerCase(), 1], ["date", "Date", (g) => g.r.starts_at, 1], ["offer", "Offer", (g) => g.offers.join(), 1], ["cost", "Cost", (g) => g.m?.cost || g.j.cost, 1, "Cheapest ticket after the offer, with about 27% fees"], ["vivid", "Vivid get-in", (g) => n(g.m?.vv?.b) || null, -1, "Lowest ticket on Vivid before fees, with the all-in price under it. Click it to open the show on Vivid."], ["resale", "SH / SG", (g) => g.m?.other, -1, "Lowest ticket on StubHub or SeatGeek at the last check"], ["best", "Verdict", (g) => (g.m?.room != null ? (g.m.room >= 0.3 && !g.m.slow ? 7000 : g.m.room >= 0 ? 6000 : 5000) + g.m.room * 100 : g.j.s), -1, "Vivid get-in before fees compared with your cost (StubHub or SeatGeek if Vivid has no price yet). Slow seller: few are selling next to how many are listed. Without a market check, it goes by past sales."], ["week", "Sold/wk", (g) => g.m?.week, -1, "Resale tickets sold in the last 7 days"], ["you", "You", (g) => { const x = g.rows.find((q) => q.h)?.h; return x?.my_n ? n(x.my_roi) : null; }, -1, "Your ROI and number of sales"], ["plt", "PLT", (g) => { const x = g.rows.find((q) => q.h)?.h; return x?.plt_n ? n(x.plt_roi) : null; }, -1, "PLT ROI and number of sales"], ["added", "Newest", (g) => g.first, -1]];
  const sorted = (l) => { const [k, d] = UI.sort, f = COLS.find((c) => c[0] === k)[2]; return [...l].sort((a, b) => { const x = f(a), y = f(b); return x == null || y == null ? (x == null) - (y == null) : (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * d || a.r.starts_at.localeCompare(b.r.starts_at); }); };
  function paint() {
    const hits = groups.filter(base), tabs = [["new", "New to you"], ["play", "Plays"], ["watch", "Watching"], ["pass", "Passed"], ["seen", "Looked at"], ["all", "All"]], pick = (k) => (k === "all" ? hits : hits.filter((g) => markOf(g) === k || (k === "new" && ((fresh(g) && markOf(g) !== "pass") || UI.stay.has(g.k)))));
    const shown = sorted(pick(UI.mark));
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, tabs.map(([k, t]) => h("button", { type: "button", class: UI.mark === k ? "on" : "", onclick: () => { UI.mark = k; UI.show = 60; UI.open = null; UI.stay.clear(); paint(); } }, `${t} ${fmtInt(pick(k).length)}`))));
    const head = h("div", { class: "tl-row tl-head" }, COLS.slice(0, 10).map(([k, t, , d, tip]) => h("button", { type: "button", class: `tl-h-${k} ${UI.sort[0] === k ? "on" : ""}`, title: tip || `Sort by ${t.toLowerCase()}`, onclick: () => { UI.sort = UI.sort[0] === k ? [k, -UI.sort[1]] : [k, d]; paint(); } }, t, UI.sort[0] === k ? (UI.sort[1] > 0 ? " ▲" : " ▼") : "")), h("span", { text: "Mark" }));
    out.replaceChildren(...(shown.length ? [head, ...shown.slice(0, UI.show).map(row)] : [h("p", { class: "muted tl-empty", text: groups.length ? "Nothing here with these filters." : "The first list is on its way. It needs Chrome open on your computer." })]), shown.length > UI.show ? h("button", { type: "button", class: "tl-more", onclick: () => { UI.show += 60; paint(); } }, `Show more (${fmtInt(shown.length - UI.show)} left)`) : "");
    const on = ["verdict", "major", "offer", "when", "state"].filter((k) => !["all", "All", ""].includes(UI[k])).length; fbtn.textContent = on ? `Filters (${on})` : "Filters";
  }
  const uniq = (f) => [...new Set(groups.map(f).filter(Boolean))].sort();
  const go = h("button", { type: "button", class: "small", onclick: () => { window.postMessage({ type: "hub-tmd-go" }, location.origin); toast(document.documentElement.dataset.hubExtension ? "Checking Ticketmaster. This takes about a minute." : "Open the hub in Chrome on your computer to refresh."); go.disabled = true; setTimeout(() => (go.disabled = false), 60000); } }, "Refresh now");
  top.replaceChildren(h("span", {}, state?.at ? [h("b", { text: `${fmtInt(rows.length)} live deals` }), ` across ${fmtInt(groups.length)} shows · updated ${ago(state.at)}${state.added && state.added < rows.length ? ` · ${fmtInt(state.added)} new last time` : ""}`] : "Waiting for the first list"), state?.error ? h("span", { class: "down", text: `Last try didn't work (${state.error})` }) : "", h("span", { class: "spacer" }), h("a", { class: "btn small ghost", href: "https://www.ticketmaster.com/ticketdeals", target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster page ↗" }), go);
  const fbtn = h("button", { type: "button", onclick: () => { UI.filters = !UI.filters; fbox.classList.toggle("hidden", !UI.filters); } }, "Filters");
  const sorts = h("select", { class: "auto-w tl-sort", "aria-label": "Sort", onchange: (e) => { const c = COLS.find((x) => x[0] === e.target.value); UI.sort = [c[0], c[3]]; paint(); } }, [["best", "Best first"], ["date", "Soonest"], ["cost", "Cheapest"], ["vivid", "Highest Vivid get-in"], ["week", "Selling most"], ["you", "Your best ROI"], ["added", "Newest added"], ["name", "A to Z"]].map(([v, t]) => h("option", { value: v, text: t, selected: UI.sort[0] === v })));
  const fbox = h("div", { class: `tmd-filters ${UI.filters ? "" : "hidden"}` },
    sel("Verdict from past sales", "verdict", [["all", "Any history"], ["good", "Worth a look"], ["maybe", "Mixed"], ["few", "Only 1 or 2 sales"], ["weak", "Weak history"], ["none", "No history"], ["held", "You hold or sold this show"]]),
    sel("Type", "major", [["All", "All types"], ...uniq((g) => g.r.major).map((v) => [v, v])]), sel("Offer", "offer", [["all", "All offers"], ["2for1", "2 for 1"], ["4pack", "4-Pack"], ["TMNTX", "Up to 50% off"]]),
    sel("When", "when", [["all", "Any date"], ["today", "Next 24 hours"], ["week", "Next 7 days"], ["month", "Next 30 days"]]), sel("State", "state", [["", "All states"], ...uniq((g) => g.r.state).map((v) => [v, v])]));
  box.replaceChildren(top, h("div", { class: "tl-bar" }, bar, search, sorts, fbtn), fbox, out);
  paint();
  return watchMarket(async () => { [market, hits] = await Promise.all([loadMarket().catch(() => market), numbers(hits)]); groups.forEach(price); paint(); });
}
