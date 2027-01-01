// "Verified seats": real blocks of Ticketmaster's own seats priced under all resale, from the daily seat check.
// Under it, "Sold out, could drop more": whether Lion Checker has seen a drop yet, how many and at what price.
// Opening this never spends a check; it only reads what was saved.
import { sb, h, fmtMoney, fmtInt, fmtDate, toast, niceError } from "./common.js";
import { loadMine, losing, mineTag, mineBlock } from "./mine.js";
import { vividBtn, dpBtns, watchMarket } from "./market.js";

const MARK = { play: ["✓", "good", "Play"], watch: ["◉", "warn", "Keep an eye on"], pass: ["✕", "bad", "Pass"] };
const UI = { mark: "open", sort: "best" };
const n = (v) => (v == null ? null : Number(v)), hrs = (iso) => (Date.now() - Date.parse(iso)) / 3600000, key = (r) => `mv|${r.tm_id}`;
const when = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
const ago = (iso) => { const x = hrs(iso); return x < 1 ? "under an hour ago" : x < 48 ? `${Math.round(x)}h ago` : `${Math.round(x / 24)} days ago`; };
export const loadSeats = () => sb.rpc("seats_list").then((r) => { if (r.error) throw r.error; return r.data || []; });

export const loadDrops = () => sb.rpc("drop_watch").then((r) => r.data || { rows: [] }, () => ({ rows: [] }));

// same price, same kind of saving = one line: "$48.75 each · 308 (5) · 327 (5)"
export function groups(r, kind) {
  const by = new Map();
  for (const l of r.lots) { if (l.k !== kind) continue; const g = by.get(l.a) || { a: n(l.a), secs: [] }; g.secs.push(l); by.set(l.a, g); }
  return [...by.values()].sort((x, y) => x.a - y.a);
}
const gapOf = (r) => { const all = r.lots.filter((l) => l.k); return all.length ? n(r.low) / Math.min(...all.map((l) => n(l.a))) - 1 : 0; };
const lowSite = (r) => (n(r.sh) === n(r.low) ? "StubHub" : n(r.sg) === n(r.low) ? "SeatGeek" : n(r.tmr) === n(r.low) ? "Ticketmaster resale" : "Vivid");

export async function renderSeats(box) {
  box.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
  const [first, dw0, own, mk] = await Promise.all([loadSeats(), loadDrops(), loadMine(), sb.from("tm_marks").select("k,mark,note,at").like("k", "mv|%")]);
  let rows = first, dw = dw0, mine = own; const marks = new Map((mk.data || []).map((m) => [m.k, m])), markOf = (r) => marks.get(key(r))?.mark || "open";
  async function setMark(r, mark) {
    const k = key(r), off = marks.get(k)?.mark === mark, next = { k, mark, note: null, at: new Date().toISOString() };
    const { error } = off ? await sb.from("tm_marks").delete().eq("k", k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    off ? marks.delete(k) : marks.set(k, next); paint();
  }
  const SORT = { best: ["Best first", (r) => -(Math.min(gapOf(r), 1) + (r.lots.some((l) => l.k === "all") ? 1 : 0)) * Math.log(1 + (r.s7 || 0))], gap: ["Biggest gap", (r) => -gapOf(r)], date: ["Show date", (r) => Date.parse(r.d)], cost: ["Cheapest", (r) => Math.min(...r.lots.filter((l) => l.k).map((l) => n(l.a)))], sold: ["Selling most", (r) => -(r.s7 || 0)] };
  const note = h("div", {}), bar = h("div", {}), out = h("div", { class: "vs-list" }), rest = h("div", {}), drops = h("section", { class: "dw" });
  const sorts = h("select", { class: "auto-w tl-sort", "aria-label": "Sort", onchange: (e) => { UI.sort = e.target.value; paint(); } }, Object.entries(SORT).map(([k, [t]]) => h("option", { value: k, text: t, selected: UI.sort === k })));
  const gapText = (r, gap) => h("span", { class: "vs-gap", text: `resale starts at ${fmtMoney(Math.round(n(r.low)))} before fees, ${gap}% over your cost` });
  const line = (g) => h("div", { class: "vs-line" }, h("b", { class: "vs-price", text: fmtMoney(g.a) }), h("span", { class: "vs-secs" }, g.secs.map((l) => h("span", { class: "vs-sec" }, `${/^(\d|[A-Z]?\d+$)/.test(l.s) ? "Sec " : ""}${l.s}`, h("b", { text: ` ×${fmtInt(l.n)}` })))));
  function card(r) {
    const all = groups(r, "all"), m = markOf(r), gap = Math.round(gapOf(r) * 100), lose = losing([mine[r.tm_id]]), old = hrs(r.seats_at) > 26;
    const prices = [["StubHub about", r.sh], ["SeatGeek about", r.sg], ["Ticketmaster resale", r.tmr], ["Vivid", r.vv?.b]].filter(([, v]) => v);
    return h("article", { class: `vs-card ${m !== "open" ? `is-${m}` : ""} ${lose ? "is-losing" : ""}` },
      h("header", {}, h("div", {}, h("h3", { text: r.name }), h("p", { class: "muted", text: `${fmtDate(r.d)} · ${String(r.venue).replace(/\s+-\s+Complex$/i, "")}, ${r.city}, ${r.state}` })), h("span", { class: "tl-marks" }, Object.entries(MARK).map(([k, [t, c, l]]) => h("button", { type: "button", class: `tl-m ${m === k ? `on ${c}` : ""}`, title: l, "aria-label": `${l}: ${r.name}`, "aria-pressed": String(m === k), onclick: () => setMark(r, k) }, t)))),
      h("section", {}, h("h4", {}, "Cheaper than every resale ticket", gapText(r, gap)), all.map(line)),
      gap >= 150 ? h("p", { class: "vs-warn", text: "That gap is unusually big. Make sure these aren't accessible, restricted or no-transfer seats." }) : "",
      h("div", { class: "tl-kv" }, prices.map(([t, v]) => h("div", {}, h("small", { text: t }), h("span", { class: t.startsWith(lowSite(r)) ? "vs-low" : "", text: fmtMoney(Math.round(v)) }))), h("div", {}, h("small", { text: "Average resale sale" }), h("span", { text: r.avg7 ? fmtMoney(Math.round(r.avg7)) : "–" })), h("div", {}, h("small", { text: "Sold this week / listed" }), h("span", { text: `${fmtInt(r.s7 || 0)} / ${fmtInt(r.listed || 0)}` })),
        r.my_n ? h("div", {}, h("small", { text: "You on this artist" }), h("span", { class: n(r.my_roi) < 0 ? "down" : "up", text: `${n(r.my_roi) > 0 ? "+" : ""}${Math.round(r.my_roi)}% on ${fmtInt(r.my_n)}` })) : "", r.plt_n ? h("div", {}, h("small", { text: "PLT on this artist" }), h("span", { class: n(r.plt_roi) < 0 ? "down" : "up", text: `${n(r.plt_roi) > 0 ? "+" : ""}${Math.round(r.plt_roi)}% on ${fmtInt(r.plt_n)}` })) : ""),
      mine[r.tm_id] ? mineBlock(mine[r.tm_id], r.d) : "",
      h("footer", { class: "tl-foot" }, h("a", { class: "btn small primary", href: r.url || `https://www.ticketmaster.com/event/${r.tm_id}`, target: "_blank", rel: "noopener noreferrer", text: "See seats on Ticketmaster ↗" }), vividBtn(r.vv, r.name), dpBtns({ name: r.name, date: r.d, eventId: r.tm_id }, { iq: r.iqs ? { sid: r.iqs } : null, tm: r.tms ? { sid: r.tms } : null }),
        h("small", { class: old ? "vs-old" : "muted", text: `Seats checked ${when(r.seats_at)}${old ? ", may be gone" : ""}. Resale checked ${ago(r.resale_at)}.` })));
  }
  // sold out now: did it drop more yet?
  function dropRow(r) {
    const k = markOf(r), net = Math.round(n(r.net)), good = Boolean(r.gq), q = good ? r.gq : r.q, lo = good ? r.glo : r.lo, hi = good ? r.ghi : r.hi, last = good ? r.glast : r.last, price = lo == null ? "price not shown" : `${n(lo) === n(hi) ? fmtMoney(lo) : `${fmtMoney(lo)} to ${fmtMoney(hi)}`} each`;
    return h("li", { class: `dw-row ${k !== "open" ? `is-${k}` : ""}` },
      h("div", { class: "dw-show" }, h("a", { href: r.url || `https://www.ticketmaster.com/event/${r.tm_id}`, target: "_blank", rel: "noopener noreferrer" }, h("b", { text: r.name })), h("small", { class: "muted", text: `${fmtDate(r.d)} · ${r.city}, ${r.state || ""}` })),
      h("div", { class: "dw-drop" }, q ? [h("b", { class: good ? "up" : "", text: `Dropped ${fmtInt(q)} seat${q === 1 ? "" : "s"}` }), h("small", { text: `${price} · last ${when(last)}, ${ago(last)}` })] : [h("b", { class: "dw-no", text: "No drop seen yet" }), h("small", { text: n(r.left_n) ? `${fmtInt(r.left_n)} odd seats left` : "0 left on Ticketmaster" })]),
      h("div", { class: "dw-res" }, h("b", { text: `Resale from ${fmtMoney(net)}` }), h("small", { text: `${fmtInt(r.s7)} sold that week${n(r.rc) ? "" : " · check transfer rules"}` })),
      h("span", { class: "tl-marks" }, ["watch", "pass"].map((v) => h("button", { type: "button", class: `tl-m ${k === v ? `on ${MARK[v][1]}` : ""}`, title: MARK[v][2], "aria-label": `${MARK[v][2]}: ${r.name}`, "aria-pressed": String(k === v), onclick: () => setMark(r, v) }, MARK[v][0]))));
  }
  function dropList() {
    const l = (dw.rows || []).filter((r) => markOf(r) !== "pass"), yes = l.filter((r) => r.gq), high = l.filter((r) => r.q && !r.gq), no = l.filter((r) => !r.q), off = dw.feed_at && hrs(dw.feed_at) > 3;
    const since = dw.since ? fmtDate(dw.since.slice(0, 10)).replace(/, \d{4}$/, "") : "";
    if (!l.length && !off) return [];
    return [h("h3", { text: "Sold out, could drop more" }), h("p", { class: "muted", text: `Nothing to buy here right now. These shows have 20 or fewer seats left on Ticketmaster and are still selling on resale. Drops are counted by Lion Checker since ${since}.` }),
      off ? h("p", { class: "vs-warn" }, h("b", { text: `Drop tracking stopped ${when(dw.feed_at)} (${ago(dw.feed_at)}). ` }), "Newer drops are missing, and resale prices are from before then. ", h("a", { href: "https://lionchecker.primelioninc.com/feed", target: "_blank", rel: "noopener noreferrer", text: "Sign in to Lion Checker in Chrome ↗" })) : "",
      yes.length ? [h("h4", { text: `Already dropped below resale · ${yes.length}` }), h("ul", { class: "dw-list" }, yes.map(dropRow))] : "", high.length ? [h("h4", { text: `Dropped, but not cheaper than resale · ${high.length}` }), h("ul", { class: "dw-list" }, high.map(dropRow))] : "", no.length ? [h("h4", { text: `No drop seen yet · ${no.length}` }), h("ul", { class: "dw-list" }, no.map(dropRow))] : ""].flat().filter(Boolean);
  }
  function paint() {
    const good = rows.filter((r) => r.lots.some((l) => l.k)), none = rows.filter((r) => !r.lots.some((l) => l.k)), pick = (k) => (k === "all" ? good : good.filter((r) => markOf(r) === k));
    const list = [...pick(UI.mark)].sort((a, b) => SORT[UI.sort][1](a) - SORT[UI.sort][1](b));
    note.replaceChildren(h("p", { class: "muted", text: "Blocks of 8 or more seats sold by Ticketmaster itself, not fans, priced at least 20% under resale. Checked each morning; anything older than a day comes off. Your cost includes fees. Resale prices are before buyer fees, and your selling fee still comes off. ×12 means 12 tickets left at that price in that section. Seats can still go between checks." }));
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, [["open", "To look at"], ["play", "Plays"], ["watch", "Watching"], ["pass", "Passed"], ["all", "All"]].map(([v, t]) => h("button", { type: "button", class: UI.mark === v ? "on" : "", onclick: () => { UI.mark = v; paint(); } }, `${t} ${fmtInt(pick(v).length)}`))));
    out.replaceChildren(...(list.length ? list.map(card) : [h("p", { class: "muted tl-empty", text: good.length ? "Nothing here." : "No real blocks under resale right now. The next check runs in the morning." })]));
    rest.replaceChildren(none.length ? h("p", { class: "muted small", text: `Checked and ruled out (no real block left, or too close to resale): ${none.map((r) => `${r.name} (${r.city})`).join(", ")}.` }) : "");
    drops.replaceChildren(...dropList());
  }
  box.replaceChildren(note, h("div", { class: "tl-bar" }, bar, sorts), out, rest, drops); paint();
  return watchMarket(async () => { [rows, dw, mine] = await Promise.all([loadSeats().catch(() => rows), loadDrops(), loadMine(mine)]); paint(); });
}
