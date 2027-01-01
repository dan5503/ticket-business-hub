// "Moving with seats sitting": shows moving on resale while primary still has tickets.
// Built from every DataIQ/TicketMetric answer already saved, so opening it never spends a search.
import { sb, h, fmtMoney, fmtInt, fmtDate, toast, niceError } from "./common.js";
import { loadMine, losing, mineTag, mineBlock } from "./mine.js";
import { vividNeed, vividPrice, vividBtn, vividNote, watchMarket } from "./market.js";

const MARK = { play: ["✓", "good", "Play"], watch: ["◉", "warn", "Keep an eye on"], pass: ["✕", "bad", "Pass"] };
const UI = { mark: "open", sort: ["best", -1], open: null, q: "" };
const n = (v) => (v == null ? null : Number(v)), usd = (v) => (v == null ? "–" : fmtMoney(Math.round(v)));
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`; };
const isNew = (r) => r.first && Date.now() - Date.parse(r.first) < 24 * 3600000, key = (r) => `mv|${r.tm_id}`, room = (r) => Math.round(r.room * 100);
export const loadMovers = () => sb.rpc("movers_list").then((r) => { if (r.error) throw r.error; return r.data || []; });
const none = () => h("span", { class: "tl-no", text: "–" });
const hist = (q, roi) => (q ? h("span", {}, h("b", { class: roi < 0 ? "down" : "up", text: `${roi > 0 ? "+" : ""}${Math.round(roi)}%` }), h("small", { text: ` ${fmtInt(q)}` })) : none());

export async function renderMovers(box, focus) {
  if (focus) { UI.mark = "all"; UI.q = ""; UI.open = focus; } // one show, opened from Today
  box.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
  const [first, own, mk] = await Promise.all([loadMovers(), loadMine(), sb.from("tm_marks").select("k,mark,note,at").like("k", "mv|%")]);
  let rows = first, mine = own; const marks = new Map((mk.data || []).map((m) => [m.k, m]));
  const order = new Map(); const rank = () => { order.clear(); rows.forEach((r, i) => order.set(r.tm_id, -i)); }; rank();
  const markOf = (r) => marks.get(key(r))?.mark || "open";
  async function setMark(r, mark) {
    const k = key(r), off = marks.get(k)?.mark === mark, next = { k, mark, note: null, at: new Date().toISOString() };
    const { error } = off ? await sb.from("tm_marks").delete().eq("k", k) : await sb.from("tm_marks").upsert(next, { onConflict: "owner_id,k" });
    if (error) return toast(niceError(error), "error");
    off ? marks.delete(k) : marks.set(k, next); paint();
  }
  const COLS = [["name", "Show", (r) => r.name.toLowerCase(), 1], ["date", "Date", (r) => r.d, 1], ["offer", "Seats left", (r) => r.left_n, 1, "Primary tickets left on Ticketmaster. Can include VIP packages and platinum."], ["cost", "Primary", (r) => n(r.lo), 1, "Ticketmaster's lowest listed price, fees included. Those seats may already be gone."],
    ["vivid", "Vivid get-in", (r) => n(r.vv?.b), -1, "Lowest ticket on Vivid before fees, with the all-in price under it"], ["resale", "SH / SG", (r) => Math.min(n(r.sh) || Infinity, n(r.sg) || Infinity), -1, "Lowest on StubHub or SeatGeek, before buyer fees"],
    ["best", "Room", (r) => order.get(r.tm_id), -1, "Cheapest resale ticket anywhere compared with the cheapest primary ticket. Best first weighs room, how many sell, and how fast."], ["week", "Market/wk", (r) => r.s7, -1, "Resale tickets sold in the last 7 days, counted by TicketMetric"], ["you", "You", (r) => (r.my_n ? n(r.my_roi) : null), -1], ["plt", "PLT", (r) => (r.plt_n ? n(r.plt_roi) : null), -1]];
  const note = h("p", { class: "muted small" }), vnote = h("div", { class: "vv-note" }), tellVivid = () => vnote.replaceChildren(vividNote(rows.map((r) => ({ name: r.name, v: r.vv, need: vividNeed(r.name, r.vv, markOf(r) !== "pass") })))), bar = h("div", {}), out = h("div", { class: "tl" });
  const search = h("input", { type: "search", placeholder: "Search show, venue, city…", value: UI.q, oninput: (e) => { UI.q = e.target.value; paint(); } });
  const sorts = h("select", { class: "auto-w tl-sort", "aria-label": "Sort", onchange: (e) => { const c = COLS.find((x) => x[0] === e.target.value); UI.sort = [c[0], c[3]]; paint(); } }, COLS.map(([k, t]) => h("option", { value: k, text: k === "best" ? "Best first" : t, selected: UI.sort[0] === k })));
  function detail(r) {
    const kv = (k, v, c = "") => h("div", {}, h("small", { text: k }), h("span", { class: c, text: v }));
    return h("div", { class: "tl-detail" }, mineBlock(mine[r.tm_id], r.d),
      h("div", { class: "tl-kv" }, kv("Primary", r.hi > r.lo ? `${fmtMoney(n(r.lo))} to ${fmtMoney(n(r.hi))}` : fmtMoney(n(r.lo))), kv("Primary seats left", fmtInt(r.left_n)), r.sh ? kv("StubHub before fees", usd(r.sh)) : "", r.sg ? kv("SeatGeek before fees", usd(r.sg)) : "", r.tmr ? kv("Ticketmaster resale before fees", usd(r.tmr)) : "",
        kv("Average resale sale", usd(r.avg7)), kv("Sold on resale (TicketMetric)", `${fmtInt(r.s3 || 0)} in 3 days, ${fmtInt(r.s7)} in 7, ${fmtInt(r.s30 || 0)} in 30`), kv("Listed on resale", fmtInt(r.listed || 0))),
      h("p", { class: "muted small", text: "This is the lowest price Ticketmaster lists, and those seats can already be gone. Before you buy: open Ticketmaster and check which seats are left. The count can be mostly VIP or platinum. The average sale covers better seats too, so compare the same level on Vivid." }),
      h("div", { class: "tl-foot" }, r.url ? h("a", { class: "btn small", href: r.url, target: "_blank", rel: "noopener noreferrer", text: "Ticketmaster ↗" }) : "", vividBtn(r.vv, r.name),
        h("small", { class: "muted", text: `Checked ${ago(r.at)}${r.vv?.at ? `, Vivid ${ago(r.vv.at)}` : ""}` })));
  }
  function row(r) {
    const open = UI.open === r.tm_id, m = markOf(r), other = Math.min(n(r.sh) || Infinity, n(r.sg) || Infinity);
    return h("div", { class: `tl-item ${open ? "open" : ""} ${m !== "open" ? `is-${m}` : ""} ${losing([mine[r.tm_id]]) ? "is-losing" : ""}` },
      h("div", { class: "tl-row", onclick: (e) => { if (!e.target.closest("button.tl-m, a")) { UI.open = open ? null : r.tm_id; paint(); } } },
        h("button", { type: "button", class: "tl-name", "aria-expanded": String(open) }, h("b", { text: r.name }), h("small", { text: `${String(r.venue).replace(/\s+-\s+Complex$/i, "")} · ${r.city}, ${r.state}` }), h("span", { class: "tl-tags" }, mineTag([mine[r.tm_id]]) || "", isNew(r) ? h("i", { text: "New" }) : "", h("i", { class: "mv-left", text: `${fmtInt(r.left_n)} left` }))),
        h("span", { class: "tl-date", text: fmtDate(r.d).replace(/, \d{4}$/, "") }), h("span", { class: "tl-offer", text: `${fmtInt(r.left_n)} left` }),
        h("span", { class: "tl-n", "data-l": "Primary" }, h("b", { text: usd(r.lo) })), h("span", { class: "tl-n", "data-l": "Vivid" }, vividPrice(r.vv, r.name, other, vividNeed(r.name, r.vv, markOf(r) !== "pass"))), h("span", { class: "tl-n tl-sh" }, Number.isFinite(other) ? usd(other) : none()),
        h("span", { class: "tl-sig" }, h("span", { class: `pill ${r.strong ? "good" : "warn"}`, text: `${r.strong ? "Room" : "Thin or slow"} +${room(r)}%` })), h("span", { class: "tl-n tl-hide tl-wk" }, h("span", {}, h("small", { text: "TicketM" }), h("b", { text: fmtInt(r.s7) }))),
        h("span", { class: "tl-n", "data-l": "You" }, hist(r.my_n, n(r.my_roi))), h("span", { class: "tl-n", "data-l": "PLT" }, hist(r.plt_n, n(r.plt_roi))),
        h("span", { class: "tl-marks" }, Object.entries(MARK).map(([k, [t, c, l]]) => h("button", { type: "button", class: `tl-m ${m === k ? `on ${c}` : ""}`, title: l, "aria-label": `${l}: ${r.name}`, "aria-pressed": String(m === k), onclick: () => setMark(r, k) }, t)))),
      open ? detail(r) : "");
  }
  function paint() {
    const hit = rows.filter((r) => `${r.name} ${r.venue} ${r.city} ${r.state}`.toLowerCase().includes(UI.q.toLowerCase().trim())), pick = (k) => (k === "all" ? hit : hit.filter((r) => markOf(r) === k)), [k, d] = UI.sort, f = COLS.find((c) => c[0] === k)[2];
    const list = [...pick(UI.mark)].sort((a, b) => { const x = f(a), y = f(b); return x == null || y == null ? (x == null) - (y == null) : (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * d; });
    note.textContent = `${fmtInt(rows.filter((r) => r.strong).length)} strong and ${fmtInt(rows.filter((r) => !r.strong).length)} thinner ones. Resale is selling, primary still has 40 or more seats, and the cheapest resale ticket is above the cheapest primary one.`;
    bar.replaceChildren(h("div", { class: "seg", role: "group", "aria-label": "Your marks" }, [["open", "To look at"], ["play", "Plays"], ["watch", "Watching"], ["pass", "Passed"], ["all", "All"]].map(([v, t]) => h("button", { type: "button", class: UI.mark === v ? "on" : "", onclick: () => { UI.mark = v; UI.open = null; paint(); } }, `${t} ${fmtInt(pick(v).length)}`))));
    const head = h("div", { class: "tl-row tl-head" }, COLS.map(([c, t, , dir, tip]) => h("button", { type: "button", class: `tl-h-${c} ${k === c ? "on" : ""}`, title: tip || `Sort by ${t.toLowerCase()}`, onclick: () => { UI.sort = k === c ? [c, -d] : [c, dir]; paint(); } }, t, k === c ? (d > 0 ? " ▲" : " ▼") : "")), h("span", { text: "Mark" }));
    if (focus) list.sort((a, b) => (b.tm_id === focus) - (a.tm_id === focus));
    out.replaceChildren(...(list.length ? [head, ...list.map(row)] : [h("p", { class: "muted tl-empty", text: rows.length ? "Nothing here." : "Nothing fits right now. This fills in as searches run." })]));
  }
  box.replaceChildren(note, vnote, h("div", { class: "tl-bar" }, bar, search, sorts), out); paint(); tellVivid();
  return watchMarket(async () => { [rows, mine] = await Promise.all([loadMovers().catch(() => rows), loadMine(mine)]); rank(); paint(); tellVivid(); });
}
