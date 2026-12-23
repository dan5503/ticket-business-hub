// Drops: tickets released on the primary sites, live.
// Lion Checker drops arrive through the Chrome extension (every ~5 seconds); Phantom picks through the scheduled check.
// Each possible buy is judged against your sales and PLT's sales (kept separate) and against what Vivid already has listed.
import { sb, h, fmtMoney, fmtInt, fmtDate } from "./common.js";

const NY = "America/New_York";
const UI = { tab: "feed", q: "", only: "all" };
const SITE = { ticketmaster: "Ticketmaster", seatgeek: "SeatGeek", axs: "AXS" };
const pct = (v) => (v == null ? "—" : `${Math.round(v)}%`);
const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: NY });
};
const showDate = (d, t) => {
  if (!d) return "";
  const dt = new Date(`${d}T${t || "19:00:00"}`);
  const days = Math.round((new Date(`${d}T12:00:00`) - new Date(new Date().toLocaleDateString("en-CA", { timeZone: NY }) + "T12:00:00")) / 86400000);
  const txt = dt.toLocaleString("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  return `${txt}${days >= 0 ? ` · in ${days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"}`}` : ""}`;
};
// "116:D:3","116:D:4" -> { sec: "116", row: "D", seats: "3–4" }
function seatText(d) {
  const parts = (d.seats || []).map((s) => String(s).split(":"));
  const nums = parts.map((p) => p[2]).filter(Boolean);
  const n = nums.map(Number).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  const seats = n.length >= 2 && n[n.length - 1] - n[0] === n.length - 1 ? `${n[0]}–${n[n.length - 1]}` : nums.join(", ");
  return { sec: d.section || (parts[0] || [])[0] || "", row: d.row_name || (parts[0] || [])[1] || "", seats };
}
const mk = (href, cls, label, title) => (href ? h("a", { class: `lcf-mk ${cls}`, href, target: "_blank", rel: "noopener noreferrer", title, "aria-label": title, text: label }) : null);

function verdictOf(d, pick) {
  if (pick) return pick.verdict === "good" ? ["good", `Worth a look · ~${pct(pick.est_roi)} upside`] : ["warn", `Maybe · ~${pct(pick.est_roi)}`];
  if (d.candidate && d.vivid_ok && (d.vivid_level_floor != null && d.vivid_level_floor <= d.price)) return ["bad", `Pass · Vivid same level from ${fmtMoney(d.vivid_level_floor)}`];
  if (d.candidate && !d.checked_at) return ["warn", "Checking Vivid…"];
  return null;
}

function card(d, pick) {
  const st = seatText(d);
  const v = verdictOf(d, pick);
  const hist = pick ? [pick.my_n ? `you: ${fmtInt(pick.my_n)} sold at ${pct(pick.my_roi)}` : "", pick.plt_n ? `PLT: ${fmtInt(pick.plt_n)} sold at ${pct(pick.plt_roi)}` : ""].filter(Boolean).join(" · ") : "";
  const vivid = d.vivid_level_floor != null || d.vivid_sec_floor != null ? `Vivid: same level from ${d.vivid_level_floor != null ? fmtMoney(d.vivid_level_floor) : "—"}, this section from ${d.vivid_sec_floor != null ? fmtMoney(d.vivid_sec_floor) : "—"}` : "";
  const site = SITE[d.source] || d.source || "";
  return h("article", { class: `lcf-card${pick && pick.verdict === "good" ? " lcf-hot" : ""}`, "data-id": d.id },
    h("div", { class: "lcf-main" },
      h("div", { class: "lcf-title", text: d.label || d.artist || "Event" }),
      h("div", { class: "lcf-tags" },
        h("span", { class: "lcf-badge" }, h("b", { text: fmtInt(d.qty || (d.seats || []).length || 0) }), " tickets"),
        h("span", { class: "lcf-kind", text: "Restock" }),
        d.available != null ? h("span", { class: "lcf-kind", text: `${fmtInt(d.available)} left` }) : null,
        v ? h("span", { class: `pill ${v[0]}`, text: v[1] }) : null),
      h("div", { class: "lcf-meta", text: `📍 ${[d.venue, [d.city, d.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}` }),
      h("div", { class: "lcf-meta", text: `📅 ${showDate(d.event_date, d.event_time)}` }),
      h("div", { class: "lcf-box" },
        h("div", { class: "lcf-row" },
          d.buy_link ? h("a", { class: "lcf-site", href: d.buy_link, target: "_blank", rel: "noopener noreferrer", text: site }) : h("span", { class: "lcf-site", text: site }),
          d.offer_type ? h("span", { class: "lcf-offer", text: `· ${d.offer_type}` }) : null,
          h("span", { class: "spacer" }),
          h("span", { class: "lcf-ago", "data-ts": d.ts, text: ago(d.ts) })),
        h("div", { class: "lcf-seat", text: `Section ${st.sec}${st.row ? ` · Row ${st.row}` : ""}${st.seats ? ` · Seats ${st.seats}` : ""} (${fmtInt(d.qty || (d.seats || []).length)} ticket${(d.qty || 0) === 1 ? "" : "s"}) · ${fmtMoney(d.price)}` }),
        vivid || hist ? h("div", { class: "lcf-sub", text: [vivid, hist].filter(Boolean).join(" · ") }) : null)),
    h("div", { class: "lcf-side" },
      mk(d.stubhub_url, "mk-stub", "S", "StubHub"), mk(d.vivid_url, "mk-vivid", "V", "Vivid Seats"), mk(d.seatgeek_url, "mk-sg", "S", "SeatGeek")));
}

export async function renderDrops(root) {
  const feedEl = h("div", { class: "lcf-list" });
  const status = h("span", { class: "tc-meta" });
  const search = h("input", { type: "search", placeholder: "Search feed by artist or venue…", value: UI.q, oninput: (e) => { UI.q = e.target.value.toLowerCase(); paint(); } });
  const tabs = h("div", { class: "seg", role: "group" });
  const filt = h("div", { class: "seg", role: "group" });
  root.replaceChildren(h("section", { class: "card lcf" },
    h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Drops" }), status),
    h("div", { class: "row" }, tabs, filt, search), feedEl,
    h("p", { class: "small muted mt", text: "Live from Lion Checker through the Chrome extension (Chrome must be open and signed in to Lion Checker), plus Phantom picks. Worth a look = at least 12% under what the cheaper quarter of similar tickets resold for (your sales or PLT's, judged separately) and Vivid doesn't already have seats on the same level for less." })));

  let feed = [], picks = [];
  const pickByDrop = () => new Map(picks.filter((p) => p.lc_drop_id).map((p) => [p.lc_drop_id, p]));
  const [f, p] = await Promise.all([
    sb.from("lc_drops").select("*").gte("ts", new Date(Date.now() - 24 * 3600e3).toISOString()).order("ts", { ascending: false }).limit(400),
    sb.from("drop_picks").select("*").is("dismissed_at", null).gte("pinged_at", new Date(Date.now() - 72 * 3600e3).toISOString()).order("pinged_at", { ascending: false }).limit(300),
  ]);
  feed = f.data || []; picks = p.data || [];
  paint();

  // live: new drops and new picks appear without a refresh
  const ch = sb.channel(`drops-page-${Date.now()}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "lc_drops" }, (e) => { feed.unshift(e.new); if (feed.length > 600) feed.length = 600; paint(e.new.id); })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "lc_drops" }, (e) => { const i = feed.findIndex((x) => x.id === e.new.id); if (i >= 0) { feed[i] = e.new; paint(); } })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "drop_picks" }, (e) => { picks.unshift(e.new); paint(); })
    .subscribe((s) => { status.textContent = s === "SUBSCRIBED" ? "● live" : "connecting…"; status.classList.toggle("pos", s === "SUBSCRIBED"); });
  const tick = setInterval(() => { if (!root.isConnected) { clearInterval(tick); sb.removeChannel(ch); return; } root.querySelectorAll(".lcf-ago").forEach((el) => (el.textContent = ago(el.dataset.ts))); }, 15000);

  function match(d) { const s = `${d.artist || ""} ${d.label || d.event_name || ""} ${d.venue || ""} ${d.city || ""}`.toLowerCase(); return !UI.q || s.includes(UI.q); }
  function paint(flashId) {
    const pm = pickByDrop();
    const good = feed.filter((d) => pm.has(d.id)).length;
    tabs.replaceChildren(...[["feed", `Live feed ${fmtInt(feed.length)}`], ["picks", `Worth a look ${fmtInt(picks.length)}`]].map(([k, t]) =>
      h("button", { type: "button", class: UI.tab === k ? "on" : "", onclick: () => { UI.tab = k; paint(); } }, t)));
    filt.replaceChildren(...(UI.tab === "feed" ? [["all", "All"], ["music", "Concerts"], ["sports", "Sports"], ["buys", `Buys only ${fmtInt(good)}`]] : []).map(([k, t]) =>
      h("button", { type: "button", class: UI.only === k ? "on" : "", onclick: () => { UI.only = k; paint(); } }, t)));
    let list;
    if (UI.tab === "feed") {
      list = feed.filter(match).filter((d) => UI.only === "all" || (UI.only === "buys" ? pm.has(d.id) : UI.only === "music" ? /music/i.test(d.segment || "") : /sport/i.test(d.segment || "")));
      feedEl.replaceChildren(...(list.length ? list.slice(0, 150).map((d) => { const c = card(d, pm.get(d.id)); if (d.id === flashId) c.classList.add("lcf-new"); return c; })
        : [h("p", { class: "muted", text: "No drops yet. Is Chrome open with the extension, and are you signed in to Lion Checker there?" })]));
    } else {
      list = picks.filter(match).sort((a, b) => (b.verdict === "good") - (a.verdict === "good") || new Date(b.pinged_at) - new Date(a.pinged_at));
      const byId = new Map(feed.map((d) => [d.id, d]));
      feedEl.replaceChildren(...(list.length ? list.map((pk) => {
        const d = byId.get(pk.lc_drop_id) || { id: `p${pk.id}`, label: pk.event_name || pk.artist, artist: pk.artist, venue: pk.venue, event_date: String(pk.event_date || "").slice(0, 10), source: pk.site, section: pk.section, row_name: pk.row_name, seats: pk.seats, qty: pk.qty, price: pk.price, available: pk.available, ts: pk.pinged_at, buy_link: pk.buy_link, vivid_url: pk.vivid_url, stubhub_url: pk.stubhub_url, vivid_level_floor: pk.vivid_level_floor, vivid_sec_floor: pk.vivid_sec_floor };
        const c = card(d, pk);
        c.querySelector(".lcf-box").append(h("div", { class: "row mt" }, h("button", { type: "button", class: "small ghost", text: "Not interested", onclick: async () => {
          const { error } = await sb.from("drop_picks").update({ dismissed_at: new Date().toISOString() }).eq("id", pk.id);
          if (!error) { picks = picks.filter((x) => x.id !== pk.id); paint(); }
        } }), pk.source !== "lionchecker" ? h("span", { class: "small muted", text: "via Phantom" }) : null));
        return c;
      }) : [h("p", { class: "muted", text: "No drops worth a look in the last 3 days yet." })]));
    }
  }
}
