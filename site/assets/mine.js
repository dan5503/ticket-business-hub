// What you bought, sold and still hold for one show, side by side. Used on the deals list and on "Moving with seats sitting".
import { sb, h, fmtMoney, fmtInt, fmtDate, todayISO } from "./common.js";
import { dpBtns, marketBlock, marketSlot, savedShow, vividBtn, whoTag } from "./market.js";

const n = (v) => Number(v) || 0, tix = (q) => `${fmtInt(q)} ticket${q === 1 ? "" : "s"}`, signed = (v) => `${v >= 0 ? "+" : "-"}${fmtMoney(Math.abs(v), true)}`, pct = (p, c) => (c > 0 ? ` (${p >= 0 ? "+" : ""}${Math.round((p / c) * 100)}%)` : "");
export const loadMine = (old = {}) => sb.rpc("my_tickets").then((r) => r.data || old, () => old);
export const losing = (list) => list.some((x) => n(x?.p) < 0); // any one date losing is enough
// short version for the list
export function mineTag(list) {
  const t = list.filter(Boolean); if (!t.length) return null;
  const s = (k) => t.reduce((a, x) => a + n(x[k]), 0), sold = s("sq"), left = s("left"), bad = t.filter((x) => n(x.p) < 0).length;
  return [whoTag(true), h("i", { text: left ? `You hold ${fmtInt(left)}` : "All sold" }), sold ? h("i", { class: `mt-r ${s("p") < 0 ? "bad" : "good"}`, text: `${s("p") < 0 ? "▼ LOSING" : "▲ MAKING"} ${fmtMoney(Math.abs(s("p")), true)} on ${fmtInt(sold)} sold` }) : null,
    t.length > 1 && bad ? h("i", { class: "mt-r bad", text: `▼ ${bad} date${bad === 1 ? "" : "s"} losing` }) : null];
}
export function mineBlock(t, date) {
  if (!t) return null;
  const bq = n(t.bq), sq = n(t.sq), left = n(t.left), avgIn = bq ? n(t.bc) / bq : n(t.sc) / (sq || 1), avgOut = sq ? n(t.sale) / sq : null, even = left && sq ? (n(t.bc) - n(t.sale)) / left : null;
  const box = (label, big, a, b, c = "") => h("div", { class: "mt-box" }, h("small", { text: label }), h("b", { class: c, text: big }), h("span", { text: a }), b ? h("span", { text: b }) : null);
  const list = t.list || [], when = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  return h("section", { class: `mt-mine ${sq && n(t.p) < 0 ? "lose" : ""}` },
    h("h3", {}, whoTag(true), ` Tickets you bought and sold for ${fmtDate(date)}`),
    h("div", { class: "mt-boxes" },
      bq ? box("Bought", tix(bq), `${fmtMoney(avgIn, true)} each`, `${fmtMoney(n(t.bc), true)} total`) : null,
      box("Sold", tix(sq), sq ? `${fmtMoney(avgOut, true)} each` : "Nothing sold yet", sq ? `${fmtMoney(n(t.sale), true)} total, in ${list.length} sale${list.length === 1 ? "" : "s"}` : ""),
      sq ? box(n(t.p) < 0 ? "Loss on those" : "Profit on those", signed(n(t.p)), `${signed(n(t.p) / sq)} a ticket`, `ROI${pct(n(t.p), n(t.sc)).replace(/[()]/g, "")}`, n(t.p) < 0 ? "down" : "up") : null,
      bq ? box("Still have", tix(left), left ? `${fmtMoney(n(t.lc), true)} tied up` : "All sold", even == null ? "" : even > 0 ? `Break even at ${fmtMoney(even, true)} each` : "Already paid for") : null),
    sq && n(t.p) < 0 ? h("p", { class: "down" }, h("b", { text: "You're losing money on this show. Check the price before buying more." })) : null,
    t.gq ? h("p", { class: "mt-gift" }, `🎁 ${fmtInt(n(t.gq))} of the tickets sold came from a free gift card. They're counted at the regular price here. The gift card added ${fmtMoney(n(t.gx), true)} more, so you really made ${signed(n(t.p) + n(t.gx))}.`) : null,
    left && sq ? h("p", {}, `If the last ${fmtInt(left)} sell at your average, that adds `, h("b", { class: avgOut * left - n(t.lc) < 0 ? "down" : "up", text: signed(avgOut * left - n(t.lc)) }), ".") : null,
    bq !== sq + left && String(date) >= todayISO() ? h("p", { class: "down", text: bq ? "Your sheet and your sales don't add up for this show. See Numbers to check on the Inventory page." : "These sold tickets aren't on your sheet yet." }) : null,
    list.length ? h("div", { class: "table-wrap mt-list", tabindex: "0", role: "region", "aria-label": "Your sales for this show" }, h("table", {}, h("thead", {}, h("tr", {}, ["When", "Tickets", "Bought at", "Sold at", "Profit", "Where"].map((x) => h("th", { text: x })))),
      h("tbody", {}, list.map((s) => h("tr", {}, h("td", { text: s.at ? when(s.at) : "—" }), h("td", { class: "num", text: fmtInt(n(s.q)) }), h("td", { class: "num", text: s.c == null ? "—" : fmtMoney(n(s.c), true) + (s.g != null ? ` 🎁 paid ${fmtMoney(n(s.g), true)}` : "") }), h("td", { class: "num", text: fmtMoney(n(s.e), true) }), h("td", { class: `num ${n(s.p) < 0 ? "down" : "up"}`, text: signed(n(s.p)) + pct(n(s.p), n(s.c) * n(s.q)) }), h("td", { text: s.m || "—" })))))) : null);
}
// The same picture for a row in the Sales list: your tickets for that show, then the market, then one-click pages.
export function showPanel({ name, date, city, venue }, own, history) {
  const what = { name, date, city, venue }, links = h("div", { class: "tl-links" }), me = h("div", {}), mk = h("div", {}), live = String(date || "") >= todayISO();
  const fill = (s) => links.replaceChildren(...dpBtns(what, s), live ? vividBtn(s?.vv, name) : "", h("span", { class: "muted small", text: [name, venue, date ? fmtDate(date) : ""].filter(Boolean).join(" · ") }));
  fill(null);
  if (!date) mk.replaceChildren(h("p", { class: "muted", text: "This sale has no show date, so the hub can't match it to a show." }));
  else {
    if (own) { me.replaceChildren(h("p", { class: "muted", text: "Loading your tickets…" })); sb.rpc("my_show", { p_artist: name, p_date: date }).then(({ data }) => me.replaceChildren(data ? mineBlock(data, date) : ""), () => me.replaceChildren(h("p", { class: "down", text: "Your tickets didn't load. Close this and open it again." }))); }
    savedShow(what).then((s) => { fill(s); mk.replaceChildren(s && (s.iq || s.tm) ? marketBlock(s, date) : h("section", { class: "mt-market" }, h("h3", {}, whoTag(false), " All sellers together, not you"), live ? marketSlot([], what) : h("p", { class: "muted", text: "This show has passed, so there are no saved market numbers. Use the buttons above to look it up." }))); });
  }
  return h("div", { class: "show-panel" }, links, me, history || "", mk);
}
