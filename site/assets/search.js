// One search for everything: type an artist, venue, order # or code and see it across the whole hub.
import { sb, h, fetchAll, fmtMoney, fmtInt, fmtDate, todayISO, copyText } from "./common.js";

const lc = (v) => (v || "").toLowerCase();
const sm = (v) => `${v >= 0 ? "+" : "-"}${fmtMoney(Math.abs(v), true)}`;
const big = (v) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v || 0);
const agg = (rows) => {
  const a = rows.reduce((t, r) => ({ n: t.n + 1, p: t.p + Number(r.profit || 0), c: t.c + Number(r.total_cost || 0), q: t.q + Number(r.quantity || 0), w: t.w + (Number(r.profit) > 0 ? 1 : 0) }), { n: 0, p: 0, c: 0, q: 0, w: 0 });
  a.roi = a.c > 0 ? (a.p / a.c) * 100 : null; return a;
};
let lastQ = "";

export async function renderSearch(root, rest = []) {
  const q0 = decodeURIComponent(rest[0] || "") || lastQ;
  const input = h("input", { type: "search", class: "big-search", placeholder: "Search an artist, venue, order # or presale code", value: q0, "aria-label": "Search everything", "data-keep": "global-q" });
  const out = h("div", { class: "search-out" });
  root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Search" }), h("p", { class: "sub", text: "Your sales, inventory, order emails, presales and deals, presale codes, PLT sales and Spotify, all at once." }))), input, out);
  input.focus();
  let t, seq = 0;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => run(input.value), 300); };
  if (q0) run(q0);

  async function run(raw) {
    const q = raw.trim(); lastQ = q;
    history.replaceState(null, "", `#search/${encodeURIComponent(q)}`);
    if (q.length < 2) return out.replaceChildren(h("p", { class: "muted", text: "Type at least 2 letters." }));
    const my = ++seq, like = `%${q.replace(/[%_,()]/g, " ").trim()}%`, ql = lc(q), today = todayISO();
    out.replaceChildren(h("p", { class: "muted", text: "Searching…" }));
    const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const [sales, inv, orders, deals, codes, plt, spot] = await Promise.all([
      fetchAll("sales", "id,order_number,artist,venue,event_date,section,row_name,quantity,total_cost,profit,sold_date,sold_at,created_at", "created_at").catch(() => []),
      sb.from("inventory_outlook").select("artist,venue,event_date,remaining_qty,remaining_cost,quantity").or(`artist.ilike.${like},venue.ilike.${like},discord_artist.ilike.${like}`).gte("event_date", today).order("event_date").limit(300).then((r) => r.data || []),
      sb.from("purchases").select("order_number,artist,event_date,quantity,total_cost,account,purchase_date").or(`order_number.ilike.${like},account.ilike.${like}`).limit(20).then((r) => r.data || []),
      sb.from("deal_emails").select("id,kind,subject,artists,starts_at,ends_at,discount,event_name,done,received_at").or(`subject.ilike.${like},event_name.ilike.${like}`).order("received_at", { ascending: false }).limit(12).then((r) => r.data || []),
      sb.from("presale_codes").select("code,label,used_at,used_show,used_qty").or(`code.ilike.${like},label.ilike.${like},used_show.ilike.${like}`).limit(12).then((r) => r.data || []),
      sb.from("plt_sales_clean").select("artist,profit,total_cost,quantity,sold_date").ilike("artist", like).gte("sold_date", since).limit(2000).then((r) => r.data || []),
      sb.from("spotify_movers").select("name,listeners,daily_change,pct_1d,change_7d,pct_7d,rank").ilike("name", like).order("listeners", { ascending: false }).limit(3).then((r) => r.data || []),
    ]);
    if (my !== seq) return;
    const mine = sales.filter((r) => lc(r.artist).includes(ql) || lc(r.venue).includes(ql) || lc(r.order_number).includes(ql));
    const blocks = [];
    const card = (title, href, body) => h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: title }), h("span", { class: "spacer" }), href ? h("a", { class: "small", href, text: "Open ›" }) : ""), body);
    const li = (main, sub, href) => h("li", {}, href ? h("a", { href }, main) : h("span", {}, main), sub ? h("span", { class: "sub", text: sub }) : "");

    if (mine.length) {
      const a = agg(mine);
      const byArtist = [...mine.reduce((m, r) => { const k = `${r.artist}|${r.venue || ""}`; return m.set(k, [...(m.get(k) || []), r]); }, new Map())]
        .map(([k, rs]) => ({ k: rs[0].artist, venue: rs[0].venue, ...agg(rs) })).sort((x, y) => y.n - x.n).slice(0, 10);
      blocks.push(card(`Your sales · ${fmtInt(a.n)}`, null, h("div", {},
        h("p", {}, h("b", { class: a.p >= 0 ? "up" : "down", text: sm(a.p) }), ` profit · ${a.roi == null ? "—" : `${a.roi >= 0 ? "+" : ""}${a.roi.toFixed(1)}%`} ROI · ${fmtInt(a.q)} tix · ${Math.round((a.w / a.n) * 100)}% made money`),
        h("ul", { class: "today-list" }, byArtist.map((g) => li(h("span", {}, h("b", { text: g.k }), ` · ${g.venue || "venue unknown"} · ${g.n} sold`), `${sm(g.p)} · ${g.roi == null ? "—" : `${g.roi.toFixed(0)}%`} ROI`, `#p/artist/${encodeURIComponent(g.k)}`))))));
    }
    if (inv.length) {
      const shows = [...inv.reduce((m, r) => { const k = `${r.event_date}|${r.artist}|${r.venue || ""}`; const g = m.get(k) || { ...r, remaining_qty: 0, remaining_cost: 0 }; g.remaining_qty += Number(r.remaining_qty || 0); g.remaining_cost += Number(r.remaining_cost || 0); return m.set(k, g); }, new Map()).values()].filter((s) => s.remaining_qty > 0);
      if (shows.length) blocks.push(card(`Inventory · ${fmtInt(shows.reduce((t, s) => t + s.remaining_qty, 0))} tix still held`, "#inventory", h("ul", { class: "today-list" }, shows.slice(0, 10).map((s) =>
        li(h("span", {}, h("b", { text: s.artist }), ` · ${fmtInt(s.remaining_qty)} tix left`), `${fmtDate(s.event_date)}${s.venue ? ` · ${s.venue}` : ""} · ${fmtMoney(s.remaining_cost, true)} at cost`, "#inventory")))));
    }
    if (orders.length) blocks.push(card(`Orders on your sheet · ${orders.length}`, "#inventory", h("ul", { class: "today-list" }, orders.map((o) =>
      li(h("span", {}, h("b", { class: "num", text: o.order_number }), ` · ${o.artist || ""}`), `${o.event_date ? fmtDate(o.event_date) : ""} · ${o.quantity || "?"} tix · ${fmtMoney(o.total_cost || 0, true)} · ${o.account || ""} · bought ${o.purchase_date ? fmtDate(o.purchase_date) : "?"}`)))));
    if (deals.length) {
      const PAGE = { signup: "#signups", deal: "#deals", presale: "#presales", onsale: "#presales" };
      blocks.push(card(`Presales, sign-ups & deals · ${deals.length}`, "#presales", h("ul", { class: "today-list" }, deals.map((e) =>
        li(h("span", {}, h("span", { class: "pill", text: e.kind }), " ", h("b", { text: (e.artists || [])[0] || e.event_name || "" }), ` ${e.discount ? `· ${e.discount} ` : ""}· ${e.subject}`),
          `${e.starts_at ? `starts ${fmtDate(e.starts_at)}` : `emailed ${fmtDate(e.received_at)}`}${e.done ? " · done" : ""}`, PAGE[e.kind] || "#presales")))));
    }
    if (codes.length) blocks.push(card(`Presale codes · ${codes.length}`, "#codes", h("ul", { class: "today-list" }, codes.map((c) =>
      h("li", {}, h("button", { type: "button", class: "pc-code num", onclick: () => copyText(c.code, "Code copied") }, c.code),
        h("span", { class: `sub ${c.used_at ? "down" : "up"}`, text: c.used_at ? `USED ${fmtDate(c.used_at)}${c.used_show ? ` · ${c.used_show}` : ""}${c.used_qty != null ? ` · ${c.used_qty} tix` : ""}` : `not used${c.label ? ` · ${c.label}` : ""}` }))))));
    if (plt.length) {
      const a = agg(plt);
      blocks.push(card(`PLT (office) · last 60 days`, `#plt/artist/${encodeURIComponent(plt[0].artist)}`, h("p", {}, `${fmtInt(a.n)} sales · ${fmtInt(a.q)} tix · `, h("b", { class: a.p >= 0 ? "up" : "down", text: sm(a.p) }), ` · ${a.roi == null ? "—" : `${a.roi.toFixed(1)}%`} ROI. Kept separate from your numbers.`)));
    }
    if (spot.length) blocks.push(card("Spotify", "#spotify", h("ul", { class: "today-list" }, spot.map((s) =>
      li(h("span", {}, h("b", { text: s.name }), ` · ${big(s.listeners)} monthly listeners`), `today ${s.daily_change >= 0 ? "+" : ""}${big(s.daily_change)} (${s.pct_1d ?? "—"}%)${s.change_7d != null ? ` · 7 days ${s.change_7d >= 0 ? "+" : ""}${big(s.change_7d)}` : ""} · #${fmtInt(s.rank)} on Spotify`)))));

    out.replaceChildren(...(blocks.length ? [h("div", { class: "today-grid" }, blocks)] : [h("p", { class: "muted", text: `Nothing found for “${q}”.` })]));
  }
}
