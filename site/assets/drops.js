// Drops: tickets released on the primary sites (Lion Checker via the Chrome extension, plus Phantom),
// judged against your sales and PLT's sales (kept separate) and against what Vivid already has listed.
import { sb, h, fmtMoney, fmtInt, fmtDate } from "./common.js";

const NY = "America/New_York";
const UI = { tab: "picks", q: "", hours: 24 };
const when = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: NY });
const pct = (v) => (v == null ? "—" : `${Math.round(v)}%`);
const siteName = (s) => ({ ticketmaster: "Ticketmaster", seatgeek: "SeatGeek", axs: "AXS" }[s] || s || "");

function links(d) {
  return h("div", { class: "row mt" },
    d.buy_link ? h("a", { class: "btn small primary", href: d.buy_link, target: "_blank", rel: "noopener noreferrer", text: `Open on ${siteName(d.site || d.source)} ↗` }) : null,
    d.vivid_url ? h("a", { class: "btn small", href: d.vivid_url, target: "_blank", rel: "noopener noreferrer", text: "Vivid ↗" }) : null,
    d.stubhub_url ? h("a", { class: "btn small", href: d.stubhub_url, target: "_blank", rel: "noopener noreferrer", text: "StubHub ↗" }) : null);
}

export async function renderDrops(root) {
  const body = h("div", {});
  const search = h("input", { type: "search", placeholder: "Filter by artist or venue…", value: UI.q, oninput: (e) => { UI.q = e.target.value.toLowerCase(); paint(); } });
  const tabs = h("div", { class: "seg", role: "group" });
  root.replaceChildren(h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Drops" }), h("span", { class: "tc-meta", text: "tickets just released on Ticketmaster, SeatGeek and AXS" })),
    h("div", { class: "row" }, tabs, search), body,
    h("p", { class: "small muted mt", text: "Worth a look = priced at least 12% under what the cheaper quarter of similar tickets resold for (your sales or PLT's, judged separately), and Vivid doesn't already have seats on the same level for less. Lion Checker drops arrive through the Chrome extension while Chrome is open and you're signed in to Lion Checker." })));

  let picks = [], feed = [];
  const since = new Date(Date.now() - 72 * 3600e3).toISOString();
  const [p, f] = await Promise.all([
    sb.from("drop_picks").select("*").is("dismissed_at", null).gte("pinged_at", since).order("pinged_at", { ascending: false }).limit(300),
    sb.from("lc_drops").select("id,event_id,ts,label,artist,venue,city,state,event_date,source,section,row_name,qty,price,available,ref_sold,basis,candidate,vivid_ok,vivid_level_floor,vivid_sec_floor,vivid_url,stubhub_url,buy_link").gte("ts", new Date(Date.now() - 24 * 3600e3).toISOString()).order("ts", { ascending: false }).limit(500),
  ]);
  picks = p.data || []; feed = f.data || [];
  paint();

  function match(d) { const s = `${d.artist || ""} ${d.label || d.event_name || ""} ${d.venue || ""}`.toLowerCase(); return !UI.q || s.includes(UI.q); }
  function paint() {
    tabs.replaceChildren(...[["picks", `Worth a look ${fmtInt(picks.length)}`], ["feed", `All Lion Checker drops (24h) ${fmtInt(feed.length)}`]].map(([k, t]) =>
      h("button", { type: "button", class: UI.tab === k ? "on" : "", onclick: () => { UI.tab = k; paint(); } }, t)));
    if (UI.tab === "picks") {
      const list = picks.filter(match).sort((a, b) => (b.verdict === "good") - (a.verdict === "good") || (b.est_roi || 0) - (a.est_roi || 0));
      body.replaceChildren(list.length ? h("ul", { class: "today-list" }, list.map((d) => {
        const li = h("li", {});
        const hist = [d.my_n ? `you: ${fmtInt(d.my_n)} sold at ${pct(d.my_roi)} ROI` : "", d.plt_n ? `PLT: ${fmtInt(d.plt_n)} sold at ${pct(d.plt_roi)} ROI` : ""].filter(Boolean).join(" · ");
        const vivid = d.vivid_level_floor != null || d.vivid_sec_floor != null ? `Vivid: same level from ${d.vivid_level_floor != null ? fmtMoney(d.vivid_level_floor) : "—"}, same section from ${d.vivid_sec_floor != null ? fmtMoney(d.vivid_sec_floor) : "—"}` : d.resale_min ? `TM resale from ${fmtMoney(d.resale_min)}` : "";
        li.append(
          h("div", {}, h("span", { class: `pill ${d.verdict === "good" ? "good" : "warn"}`, text: d.verdict === "good" ? `~${pct(d.est_roi)} upside` : `maybe ~${pct(d.est_roi)}` }), " ",
            h("b", { text: d.artist }), ` · ${d.venue || d.event_name || ""}${d.event_date ? ` · ${fmtDate(String(d.event_date).slice(0, 10))}` : ""}`),
          h("span", { class: "sub", text: [`${d.qty || ""} tix · sec ${d.section || "?"}${d.row_name ? ` row ${d.row_name}` : ""} at ${fmtMoney(d.price)}`, d.available != null ? `${fmtInt(d.available)} left` : "", `${siteName(d.site)} via ${d.source === "lionchecker" ? "Lion Checker" : "Phantom"}`, `dropped ${when(d.pinged_at)}`].filter(Boolean).join(" · ") }),
          h("span", { class: "sub", text: [vivid, hist, d.note].filter(Boolean).join(" · ") }),
          h("div", { class: "row" }, links(d), h("button", { type: "button", class: "small ghost", text: "Not interested", onclick: async () => {
            const { error } = await sb.from("drop_picks").update({ dismissed_at: new Date().toISOString() }).eq("id", d.id);
            if (!error) { picks = picks.filter((x) => x.id !== d.id); paint(); }
          } })));
        return li;
      })) : h("p", { class: "muted", text: "No drops worth a look in the last 3 days yet." }));
    } else {
      const list = feed.filter(match);
      body.replaceChildren(list.length ? h("div", { class: "table-wrap mt" }, h("table", { class: "sortable" },
        h("thead", {}, h("tr", {}, ["Dropped", "Event", "Venue", "Show", "Section", "Tix", "Price", "Left", "vs history", "Vivid level", ""].map((t, i) => h("th", { class: [5, 6, 7, 8, 9].includes(i) ? "r" : "", text: t })))),
        h("tbody", {}, list.slice(0, 300).map((d) => h("tr", { class: d.candidate ? "hl" : "" },
          h("td", { class: "num", text: when(d.ts) }), h("td", { text: d.label || d.artist || "" }), h("td", { class: "small", text: [d.venue, d.city].filter(Boolean).join(", ") }),
          h("td", { class: "num", text: d.event_date ? fmtDate(d.event_date) : "" }), h("td", { text: `${d.section || ""}${d.row_name ? ` · ${d.row_name}` : ""}` }),
          h("td", { class: "r num", text: fmtInt(d.qty) }), h("td", { class: "r num", text: fmtMoney(d.price) }), h("td", { class: "r num", text: d.available != null ? fmtInt(d.available) : "" }),
          h("td", { class: "r num", text: d.ref_sold ? `${Math.round((d.ref_sold - d.price) / d.price * 100)}%` : "—" }),
          h("td", { class: "r num", text: d.vivid_level_floor != null ? fmtMoney(d.vivid_level_floor) : "" }),
          h("td", {}, d.buy_link ? h("a", { href: d.buy_link, target: "_blank", rel: "noopener noreferrer", text: "Open ↗" }) : ""))))))
        : h("p", { class: "muted", text: "No Lion Checker drops in the last 24 hours. Is Chrome open with the extension, and are you signed in to Lion Checker there?" }));
    }
  }
}
