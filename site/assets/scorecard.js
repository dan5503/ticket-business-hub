// Presale scorecard: every buy (artist + show + the day you bought) and how it has sold since.
// Your own sales only. Lives in the Learning Center.
import { sb, h, fmtMoney, fmtInt } from "./common.js";

const VERDICT = {
  winner: ["Winner", "good", "Sold at 20%+ return"],
  ok: ["OK", "warn", "Made a little or broke even"],
  loser: ["Loser", "bad", "Lost money on what sold"],
  stuck: ["Stuck", "bad", "Show passed with tickets unsold"],
  early: ["Too early", "", "Nothing sold yet, show still ahead"],
};
const UI = { tab: "all", days: 90, show: 25 };
const day = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const sm = (v) => `${v >= 0 ? "+" : "-"}${fmtMoney(Math.abs(v), true)}`;

export function presaleScorecard() {
  const box = h("section", { class: "card lc-score", "data-move-key": "presale scorecard" }, h("p", { class: "muted", text: "Loading your buys…" }));
  let rows = [];
  sb.from("presale_scorecard").select("artist,venue,event_date,purchase_date,accounts,bought,cost,sold,profit,left_qty,left_cost,expected_left,roi,sell_through,codes,verdict")
    .order("purchase_date", { ascending: false }).limit(2000)
    .then(({ data, error }) => { if (error) { box.replaceChildren(h("p", { class: "neg", text: "Couldn't load the scorecard." })); return; } rows = data || []; paint(); });

  function paint() {
    const since = new Date(Date.now() - UI.days * 86400000).toISOString().slice(0, 10);
    const inRange = rows.filter((r) => r.purchase_date >= since);
    const judged = inRange.filter((r) => r.verdict !== "early");
    const n = (v) => inRange.filter((r) => r.verdict === v).length;
    const profit = inRange.reduce((t, r) => t + Number(r.profit || 0), 0);
    const spent = inRange.reduce((t, r) => t + Number(r.cost || 0), 0);
    const hit = judged.length ? Math.round(((n("winner") + n("ok")) / judged.length) * 100) : null;
    const list = (UI.tab === "all" ? inRange : inRange.filter((r) => r.verdict === UI.tab))
      .sort((a, b) => (UI.tab === "winner" ? b.profit - a.profit : UI.tab === "loser" || UI.tab === "stuck" ? a.profit - b.profit : b.purchase_date.localeCompare(a.purchase_date)));
    const best = judged.slice().sort((a, b) => b.profit - a.profit)[0], worst = judged.slice().sort((a, b) => a.profit - b.profit)[0];
    const tabs = [["all", "All", inRange.length], ...Object.entries(VERDICT).map(([k, [t]]) => [k, t, n(k)])];
    box.replaceChildren(
      h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Presale scorecard" }), h("span", { class: "tc-meta", text: "your buys and how they sold" }), h("span", { class: "spacer" }),
        h("select", { class: "auto-w", "aria-label": "Bought in the last", onchange: (e) => { UI.days = Number(e.target.value); UI.show = 25; paint(); } },
          [[30, "Last 30 days"], [90, "Last 90 days"], [180, "Last 180 days"]].map(([v, t]) => h("option", { value: v, text: t, selected: UI.days === v })))),
      h("p", {}, inRange.length
        ? [h("b", { text: `${fmtInt(inRange.length)} buys` }), ` · ${fmtMoney(spent, true)} spent · `, h("b", { class: profit >= 0 ? "pos" : "neg", text: `${sm(profit)} made so far` }),
           hit != null ? ` · ${hit}% made money (of ${judged.length} with sales)` : "",
           best ? h("div", { class: "sub", text: `Best: ${best.artist} (${day(best.event_date)}) ${sm(best.profit)}${worst && worst !== best ? ` · Worst: ${worst.artist} (${day(worst.event_date)}) ${sm(worst.profit)}` : ""}` }) : ""]
        : "No buys on your orders sheet in this period."),
      h("div", { class: "seg", role: "group", "aria-label": "Show" }, tabs.map(([k, t, c]) =>
        h("button", { type: "button", class: UI.tab === k ? "on" : "", title: VERDICT[k]?.[2] || "", onclick: () => { UI.tab = k; UI.show = 25; paint(); } }, `${t} ${fmtInt(c)}`))),
      list.length ? h("div", { class: "table-wrap mt" }, h("table", { class: "sortable" },
        h("thead", {}, h("tr", {}, ["Bought", "Show", "Artist", "Venue", "Tix", "Sold", "Profit so far", "ROI", "Left", "Expected on rest", "Code used", "Result"]
          .map((t, i) => h("th", { class: i >= 4 && i <= 9 ? "r" : "", text: t })))),
        h("tbody", {}, list.slice(0, UI.show).map((r) => {
          const [vt, vc, vtip] = VERDICT[r.verdict] || ["", "", ""];
          return h("tr", {},
            h("td", { class: "num", text: day(r.purchase_date) }), h("td", { class: "num", text: day(r.event_date) }),
            h("td", {}, h("a", { href: `#p/sales/find/${encodeURIComponent(r.artist)}`, text: r.artist })), h("td", { class: "small", text: r.venue || "—" }),
            h("td", { class: "r num", text: fmtInt(r.bought) }), h("td", { class: "r num", text: `${fmtInt(r.sold)}${r.sell_through != null ? ` (${r.sell_through}%)` : ""}` }),
            h("td", { class: `r num ${r.profit >= 0 ? "pos" : "neg"}`, text: r.sold ? sm(Number(r.profit)) : "—" }),
            h("td", { class: "r num", text: r.roi != null ? `${r.roi}%` : "—" }),
            h("td", { class: "r num" }, r.left_qty ? h("a", { href: `#inventory/find/${encodeURIComponent(r.artist)}`, text: fmtInt(r.left_qty) }) : "0"),
            h("td", { class: `r num ${r.expected_left == null ? "" : r.expected_left >= 0 ? "pos" : "neg"}`, text: r.left_qty && r.expected_left != null ? sm(Number(r.expected_left)) : "—" }),
            h("td", { class: "small", text: r.codes || "" }),
            h("td", {}, h("span", { class: `pill ${vc}`, title: vtip, text: vt })));
        })))) : h("p", { class: "muted mt", text: "Nothing in this group." }),
      list.length > UI.show ? h("button", { type: "button", class: "mt", text: `Show more (${list.length - UI.show} left)`, onclick: () => { UI.show += 50; paint(); } }) : "",
      h("p", { class: "small muted mt", text: "A buy = one artist and show bought on the same day. Winner: 20%+ return on what sold. Stuck: the show passed with tickets unsold. \"Code used\" comes from Codes & Cards when you marked a code used that day." }));
  }
  return box;
}
