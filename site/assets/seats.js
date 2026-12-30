// "Verified seats": exact sections and prices the daily seat-map check found, only where 2 or more are left below resale.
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

// same price, same kind of saving = one line: "$48.75 each · 308 (5) · 327 (5)"
export function groups(r, kind) {
  const by = new Map();
  for (const l of r.lots) { if (l.k !== kind) continue; const g = by.get(l.a) || { a: n(l.a), secs: [] }; g.secs.push(l); by.set(l.a, g); }
  return [...by.values()].sort((x, y) => x.a - y.a);
}
const gapOf = (r) => { const all = r.lots.filter((l) => l.k === "all"); return all.length ? n(r.low) / Math.min(...all.map((l) => n(l.a))) - 1 : 0; };
const lowSite = (r) => (n(r.sh) === n(r.low) ? "StubHub" : n(r.sg) === n(r.low) ? "SeatGeek" : n(r.tmr) === n(r.low) ? "Ticketmaster resale" : "Vivid");

export async function renderSeats(box) {
  box.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
  const [first, own, mk] = await Promise.all([loadSeats(), loadMine(), sb.from("tm_marks").select("k,mark,note,at").like("k", "mv|%")]);
  let rows = first, mine = own; const marks = new Map((mk.data || []).map((m) => [m.k, m])), markOf = (r) => marks.get(key(r))?.mark || "open";
  async function setMark(r, mark) {
    const k = key(r), off = marks.get(k)?.mark === mark, next = { k, mark, note: null, at: new Date().toISOString() };
    const { error } = off ? await sb.from("tm_marks").delete().eq("k", k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    off ? marks.delete(k) : marks.set(k, next); paint();
  }
  const SORT = { best: ["Best first", (r) => -(Math.min(gapOf(r), 1) + (gapOf(r) ? 1 : 0)) * Math.log(1 + (r.s7 || 0))], gap: ["Biggest gap", (r) => -gapOf(r)], date: ["Show date", (r) => Date.parse(r.d)], cost: ["Cheapest", (r) => Math.min(...r.lots.filter((l) => l.k).map((l) => n(l.a)))], sold: ["Selling most", (r) => -(r.s7 || 0)] };
  const note = h("div", {}), bar = h("div", {}), out = h("div", { class: "vs-list" }), rest = h("div", {});
  const sorts = h("select", { class: "auto-w tl-sort", "aria-label": "Sort", onchange: (e) => { UI.sort = e.target.value; paint(); } }, Object.entries(SORT).map(([k, [t]]) => h("option", { value: k, text: t, selected: UI.sort === k })));
  const line = (g, vs) => h("div", { class: "vs-line" }, h("b", { class: "vs-price", text: fmtMoney(g.a) }), h("span", { class: "vs-secs" }, g.secs.map((l) => h("span", { class: "vs-sec" }, `${/^(\d|[A-Z]?\d+$)/.test(l.s) ? "Sec " : ""}${l.s}`, h("b", { text: ` ×${fmtInt(l.n)}` }), vs && l.r ? h("small", { text: ` resale here ${fmtMoney(Math.round(l.r))}` }) : ""))));
  function card(r) {
    const all = groups(r, "all"), sec = groups(r, "sec"), m = markOf(r), gap = Math.round(gapOf(r) * 100), lose = losing([mine[r.tm_id]]), old = hrs(r.seats_at) > 26;
    const prices = [["StubHub about", r.sh], ["SeatGeek about", r.sg], ["Ticketmaster resale", r.tmr], ["Vivid", r.vv?.b]].filter(([, v]) => v);
    return h("article", { class: `vs-card ${m !== "open" ? `is-${m}` : ""} ${lose ? "is-losing" : ""}` },
      h("header", {}, h("div", {}, h("h3", { text: r.name }), h("p", { class: "muted", text: `${fmtDate(r.d)} · ${String(r.venue).replace(/\s+-\s+Complex$/i, "")}, ${r.city}, ${r.state}` })), h("span", { class: "tl-marks" }, Object.entries(MARK).map(([k, [t, c, l]]) => h("button", { type: "button", class: `tl-m ${m === k ? `on ${c}` : ""}`, title: l, "aria-label": `${l}: ${r.name}`, "aria-pressed": String(m === k), onclick: () => setMark(r, k) }, t)))),
      all.length ? h("section", {}, h("h4", {}, "Cheaper than every resale ticket", h("span", { class: "vs-gap", text: `resale starts at ${fmtMoney(Math.round(n(r.low)))} before fees, ${gap}% over your cost` })), all.map((g) => line(g))) : "",
      sec.length ? h("section", { class: "vs-sec-only" }, h("h4", { text: "Cheaper than resale in the same section" }), h("p", { class: "muted small", text: `Resale elsewhere in the building starts at ${fmtMoney(Math.round(r.low))}, so only buy if the same level on Vivid costs more than this.` }), sec.slice(0, 4).map((g) => line(g, true))) : "",
      gap >= 150 ? h("p", { class: "vs-warn", text: "That gap is unusually big. Make sure these aren't accessible, restricted or no-transfer seats." }) : "",
      h("div", { class: "tl-kv" }, prices.map(([t, v]) => h("div", {}, h("small", { text: t }), h("span", { class: t.startsWith(lowSite(r)) ? "vs-low" : "", text: fmtMoney(Math.round(v)) }))), h("div", {}, h("small", { text: "Average resale sale" }), h("span", { text: r.avg7 ? fmtMoney(Math.round(r.avg7)) : "–" })), h("div", {}, h("small", { text: "Sold this week / listed" }), h("span", { text: `${fmtInt(r.s7 || 0)} / ${fmtInt(r.listed || 0)}` })),
        r.my_n ? h("div", {}, h("small", { text: "You on this artist" }), h("span", { class: n(r.my_roi) < 0 ? "down" : "up", text: `${n(r.my_roi) > 0 ? "+" : ""}${Math.round(r.my_roi)}% on ${fmtInt(r.my_n)}` })) : "", r.plt_n ? h("div", {}, h("small", { text: "PLT on this artist" }), h("span", { class: n(r.plt_roi) < 0 ? "down" : "up", text: `${n(r.plt_roi) > 0 ? "+" : ""}${Math.round(r.plt_roi)}% on ${fmtInt(r.plt_n)}` })) : ""),
      mine[r.tm_id] ? mineBlock(mine[r.tm_id], r.d) : "",
      h("footer", { class: "tl-foot" }, h("a", { class: "btn small primary", href: r.url || `https://www.ticketmaster.com/event/${r.tm_id}`, target: "_blank", rel: "noopener noreferrer", text: "See seats on Ticketmaster ↗" }), vividBtn(r.vv, r.name), dpBtns({ name: r.name, date: r.d, eventId: r.tm_id }, { iq: r.iqs ? { sid: r.iqs } : null, tm: r.tms ? { sid: r.tms } : null }),
        h("small", { class: old ? "vs-old" : "muted", text: `Seats checked ${when(r.seats_at)}${old ? ", may be gone" : ""}. Resale checked ${ago(r.resale_at)}.` })));
  }
  function paint() {
    const good = rows.filter((r) => r.lots.some((l) => l.k)), none = rows.filter((r) => !r.lots.some((l) => l.k)), pick = (k) => (k === "all" ? good : good.filter((r) => markOf(r) === k));
    const list = [...pick(UI.mark)].sort((a, b) => SORT[UI.sort][1](a) - SORT[UI.sort][1](b));
    note.replaceChildren(h("p", { class: "muted", text: "Real seats from Ticketmaster's seat map, checked once a day for about 10 shows. Your cost includes fees. Resale prices are before buyer fees, and your selling fee still comes off. ×4 means 4 tickets left at that price in that section; they may not all be side by side." }));
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, [["open", "To look at"], ["play", "Plays"], ["watch", "Watching"], ["pass", "Passed"], ["all", "All"]].map(([v, t]) => h("button", { type: "button", class: UI.mark === v ? "on" : "", onclick: () => { UI.mark = v; paint(); } }, `${t} ${fmtInt(pick(v).length)}`))));
    const sure = list.filter((r) => gapOf(r)), maybe = list.filter((r) => !gapOf(r));
    out.replaceChildren(...(list.length ? [...sure.map(card), ...(maybe.length ? [h("h2", { class: "vs-maybe", text: "Check the same level first" }), h("p", { class: "muted vs-maybe-p", text: "These beat resale in their own section, but cheaper resale tickets exist somewhere else in the building." }), ...maybe.map(card)] : [])] : [h("p", { class: "muted tl-empty", text: good.length ? "Nothing here." : "Nothing passed the last check. The next one runs in the morning." })]));
    rest.replaceChildren(none.length ? h("p", { class: "muted small", text: `Checked and ruled out (singles only, or too close to resale once buyer fees come off): ${none.map((r) => `${r.name} (${r.city})`).join(", ")}.` }) : "");
  }
  box.replaceChildren(note, h("div", { class: "tl-bar" }, bar, sorts), out, rest); paint();
  return watchMarket(async () => { [rows, mine] = await Promise.all([loadSeats().catch(() => rows), loadMine(mine)]); paint(); });
}
