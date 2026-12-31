// Today: one screen of what needs you now. Every card links to its full page.
import { sb, h, fetchAll, roiTier, ROI_TIERS, fmtMoney, fmtInt, fmtDate, todayISO, loadOrders, seatInfo, loadGifts, giftFix, emailLink, loadDealChecks, dealSeen } from "./common.js";
import { loadPrefs, arrange } from "./layout.js";
import { buyScore } from "./learning.js";
import { loadMarket, marketSlot } from "./market.js";
import { loadMovers } from "./movers.js";
import { loadGoals, goalsBox } from "./goals.js";
import { starredSoon, passwords } from "./dataplt.js";

const NY = "America/New_York";
const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" });
const when = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: NY });
const sm = (v) => `${v >= 0 ? "+" : "-"}${fmtMoney(Math.abs(v), true)}`;
let showMoney = false;

function until(iso) {
  const ms = Date.parse(iso) - Date.now(), m = Math.round(ms / 60000);
  if (ms < 0) return { t: "live now", c: "up" };
  if (m < 60) return { t: `in ${m} min`, c: "down" };
  if (m < 24 * 60) return { t: `in ${Math.round(m / 60)}h`, c: "meh" };
  return { t: `in ${Math.round(m / 1440)}d`, c: "" };
}

export async function renderToday(root) {
  const now = Date.now(), today = todayISO();
  const in7 = new Date(now + 7 * 86400000).toISOString().slice(0, 10);
  const todayNY = nyDay.format(new Date());
  // everything that doesn't depend on something else starts at the same time
  const todosP = sb.from("reminders").select("id,text,created_at").is("done_at", null).order("created_at").limit(50).then((r) => (r.error ? null : r.data || []), () => null);
  const boughtP = Promise.all([
    sb.from("purchases").select("artist,venue,event_date,quantity,total_cost,order_number,account,site:raw->>Site").eq("purchase_date", todayNY).limit(500).then((r) => r.data || []),
    sb.from("order_check").select("status,received_at").gte("received_at", new Date(`${todayNY}T00:00:00-05:00`).toISOString()).limit(500).then((r) => r.data || []),
  ]);
  const moversP = sb.from("inventory_outlook").select("artist,discord_artist").gte("event_date", today).gt("remaining_qty", 0).limit(1000).then(async (r) => {
    const held = [...new Set((r.data || []).flatMap((x) => [x.discord_artist, x.artist]).filter(Boolean))];
    if (!held.length) return [];
    const short = [...new Set(held.map((n) => n.split(/\s*[:(|]\s*|\s+[-–—]\s+/)[0].trim()).filter((n) => n.length > 1))].slice(0, 300);
    const { data } = await sb.from("spotify_artists").select("name,listeners,daily_change").in("name", short).not("daily_change", "is", null);
    return (data || []).map((m) => ({ ...m, pct_1d: m.listeners - m.daily_change ? (100 * m.daily_change) / (m.listeners - m.daily_change) : 0 }))
      .sort((a, b) => Math.abs(b.pct_1d || 0) - Math.abs(a.pct_1d || 0)).slice(0, 4);
  }).catch(() => []);
  const healthP = sb.rpc("hub_health").then((r) => (r.error ? [] : r.data || []), () => []);
  const goalsP = loadGoals().catch(() => null);
  const moversLeft = loadMovers().catch(() => []);
  const bigP = sb.from("deal_alerts_pending").select("id,kind,subject,artists,starts_at,ends_at,link,score,my_n,plt_n").gte("score", 75).order("score", { ascending: false }).limit(6).then((r) => r.data || [], () => []);
  const dropsP = sb.from("drop_picks").select("id,event_id,site,artist,event_name,venue,event_date,section,qty,price,pinged_at,buy_link,my_n,my_roi,plt_n,plt_roi,basis,est_roi,verdict,resale_min,resale_n,source,row_name,available,vivid_url,vivid_level_floor").is("dismissed_at", null).gte("pinged_at", new Date(Date.now() - 48 * 3600000).toISOString()).order("est_roi", { ascending: false }).limit(10).then((r) => r.data || [], () => []);
  const staleP = sb.from("stale_inventory").select("artist,venue,event_date,days_left,left_qty,left_cost,breakeven_per,sold_qty,last_sale,expected_profit,recent_per,recent_n,reason").order("event_date").limit(30).then((r) => r.data || [], () => []);
  const [orders, upcoming, sales, shows, prefs] = await Promise.all([
    sb.from("order_check").select("id,status,event_name,order_number,account,site,received_at,problems").in("status", ["missing", "mismatch"]).limit(20).then((r) => r.data || []),
    sb.from("deal_emails").select("id,kind,subject,artists,starts_at,ends_at,link,discount,event_name,pinned")
      .eq("done", false).or(`and(kind.in.(presale,onsale,signup),starts_at.gte.${new Date(now - 6 * 3600000).toISOString()},starts_at.lte.${new Date(now + 48 * 3600000).toISOString()}),and(kind.eq.deal,ends_at.gte.${new Date(now).toISOString()},ends_at.lte.${new Date(now + 48 * 3600000).toISOString()})`)
      .limit(80).then((r) => r.data || []),
    Promise.all([fetchAll("sales", "artist,venue,city,event_date,section,row_name,order_number,profit,total_cost,quantity,sold_at,sold_date,created_at", "created_at").catch(() => []), loadGifts()]).then(([rows, gifts]) => rows.map((r) => giftFix(r, gifts))),
    sb.from("inventory_outlook").select("artist,venue,event_date,remaining_qty,remaining_cost").gte("event_date", today).lte("event_date", in7).gt("remaining_qty", 0).order("event_date").limit(200).then((r) => r.data || []),
    loadPrefs().catch(() => ({})),
  ]);
  const todos = await todosP;
  const ids = upcoming.map((e) => e.id);
  const prio = ids.length ? new Map(((await sb.from("deal_priority").select("id,score,plt_n").in("id", ids)).data || []).map((p) => [p.id, p])) : new Map();
  const scores = new Map([...prio].map(([k, v]) => [k, v.score]));
  const [bought, orderMail] = await boughtP, checks = await loadDealChecks(), checkOf = (e) => checks.get(String(e.id));

  // ---------- money ----------
  const dayOf = (r) => (r.sold_at ? nyDay.format(new Date(r.sold_at)) : r.sold_date || nyDay.format(new Date(r.created_at)));
  const todayKey = nyDay.format(new Date()), monthKey = todayKey.slice(0, 7);
  const sum = (rows) => rows.reduce((a, r) => ({ n: a.n + 1, p: a.p + Number(r.profit || 0) + (r.gift || 0), t: a.t + Number(r.quantity || 0) }), { n: 0, p: 0, t: 0 });
  const tday = sum(sales.filter((r) => dayOf(r) === todayKey)), tmon = sum(sales.filter((r) => dayOf(r).startsWith(monthKey)));
  const dim = new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0).getDate(), dayNow = Number(todayKey.slice(8, 10)), daysLeft = dim - dayNow + 1;
  const goal = Number(prefs.goal) > 0 ? Number(prefs.goal) : todayKey >= "2027" ? 40000 : [10000, 25000, 50000, 75000, 100000].find((g) => g > tmon.p) || 100000;
  const need = Math.max(0, goal - tmon.p);

  // ---------- cards ----------
  // title "Bought today · 12 tix · $1,200" → title "Bought today" + grey details; the plain title is the card's key for moving it
  const ACCENT = { goals: "gold", "moving with seats sitting": "green", "drops worth a look": "green", "sell soon": "orange", "to do": "pink", "needs you now": "red", deadlines: "pink", money: "gold", "bought today": "cyan", "latest sales": "green", "shows this week": "orange", "worth a look": "violet" };
  const card = (title, href, body, cls = "", extra = null) => {
    const [main, ...meta] = title.replace(/^⚠\s*/, "").split(" · ");
    const key = main.toLowerCase().trim();
    return h("section", { class: `card today-card acc-${ACCENT[key] || "blue"} ${cls}`, "data-move-key": key },
      h("div", { class: "card-head" }, h("h2", { class: "card-title", text: main }), meta.length ? h("span", { class: "tc-meta", text: meta.join(" · ") }) : "",
        h("span", { class: "spacer" }), extra, href ? h("a", { class: "tc-open", href, text: "Open ›" }) : ""),
      h("div", { class: "tc-body" }, body));
  };
  const blocks = [];

  // ---------- to do: your own reminders; ticking one archives it under Done ----------
  if (todos) {
    const list = h("ul", { class: "today-list todo-list" });
    const meta = h("span", { class: "tc-meta" });
    const count = () => { const n = list.children.length; meta.textContent = n ? String(n) : ""; empty.hidden = n > 0; };
    const empty = h("p", { class: "muted", text: "Nothing to do. Add a reminder below." });
    const row = (t) => {
      const li = h("li", { class: "todo-item" });
      const box = h("input", { type: "checkbox", "aria-label": `Done: ${t.text}`, onchange: async () => {
        box.disabled = true; li.classList.add("todo-done");
        const { error } = await sb.from("reminders").update({ done_at: new Date().toISOString() }).eq("id", t.id);
        if (error) { box.checked = false; box.disabled = false; li.classList.remove("todo-done"); alert("Couldn't save that. Try again."); return; }
        setTimeout(() => { li.remove(); count(); if (archive.open) loadDone(); }, 450);
      } });
      li.append(h("label", { class: "todo-label" }, box, h("span", { text: t.text })),
        h("span", { class: "sub", text: `added ${new Date(t.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: NY })}` }));
      return li;
    };
    todos.forEach((t) => list.append(row(t)));
    const input = h("input", { type: "text", placeholder: "Add a reminder…", maxlength: "200" });
    const form = h("form", { class: "todo-add", onsubmit: async (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.disabled = true;
      const { data, error } = await sb.from("reminders").insert({ text }).select("id,text,created_at").single();
      input.disabled = false;
      if (error) { alert("Couldn't add that. Try again."); return; }
      input.value = ""; list.append(row(data)); count(); input.focus();
    } }, input, h("button", { type: "submit", class: "small", text: "Add" }));
    // finished tasks are archived (never deleted): open "Done" to see them or put one back
    const doneList = h("ul", { class: "today-list todo-list" });
    async function loadDone() {
      const { data } = await sb.from("reminders").select("id,text,created_at,done_at").not("done_at", "is", null).order("done_at", { ascending: false }).limit(100);
      doneList.replaceChildren(...(data || []).map((t) => h("li", { class: "todo-item todo-archived" },
        h("span", { class: "todo-label" }, h("s", { text: t.text })),
        h("span", { class: "sub" }, `done ${new Date(t.done_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: NY })} · `,
          h("button", { type: "button", class: "linkish", text: "Put back", onclick: async () => {
            const { data: back, error } = await sb.from("reminders").update({ done_at: null }).eq("id", t.id).select("id,text,created_at").single();
            if (error) { alert("Couldn't put that back. Try again."); return; }
            list.append(row(back)); count(); loadDone();
          } })))));
      if (!data?.length) doneList.replaceChildren(h("li", { class: "muted", text: "Nothing finished yet." }));
    }
    const archive = h("details", { class: "mt", ontoggle: () => { if (archive.open) loadDone(); } }, h("summary", { class: "small muted", text: "Done (archived)" }), doneList);
    const sec = card("To do", null, h("div", {}, list, empty, form, archive), "today-todo", meta);
    count();
    blocks.push(sec);
  }

  // ---------- needs you now: hub problems, orders not on the sheet, big presales (the old morning digest email) ----------
  const [health, bigs] = (await Promise.all([healthP, bigP])).map((l, i) => (i ? l.filter((e) => e.kind !== "deal" || dealSeen(checkOf(e))) : l));
  if (orders.length || health.length || bigs.length) {
    const item = (o) => h("li", {},
      h("a", { href: "#inventory" }, h("b", { text: o.status === "missing" ? "Not on your orders sheet" : "Doesn't match your sheet" }), ` · ${o.event_name || "Order"} · `, h("span", { class: "num", text: o.order_number || "" })),
      h("span", { class: "sub", text: [o.account, o.site, o.problems].filter(Boolean).join(" · ") + (o.status === "missing" ? " · add it to the sheet so the back office can PO it" : "") }));
    const fix = (x) => h("li", {}, h(x.link ? "a" : "span", x.link ? { href: x.link } : {}, h("span", { class: `pill ${x.level === "warn" ? "bad" : ""}`, text: x.level === "warn" ? "Hub problem" : "Heads up" }), " ", h("b", { text: x.title })),
      h("span", { class: "sub", text: x.detail || "" }));
    const VB = { signup: "Sign up by", presale: "Presale", onsale: "On sale", deal: "Deal ends" };
    const bigItem = (e) => { const at = e.kind === "deal" ? e.ends_at : e.starts_at; return h("li", {},
      h("a", { href: emailLink(e) }, h("span", { class: "pill bad", text: "🔥 Big" }), " ", h("b", { text: (e.artists || [])[0] || e.subject }), ` · ${VB[e.kind] || e.kind}${at ? ` ${when(at)}` : ""}`),
      h("span", { class: "sub", text: [`score ${e.score}`, e.my_n ? `you sold ${fmtInt(e.my_n)}` : "", e.plt_n ? `${fmtInt(e.plt_n)} PLT sales` : ""].filter(Boolean).join(" · ") })); };
    const total = orders.length + health.length + bigs.length;
    blocks.push(card(`⚠ Needs you now · ${total}`, null, h("ul", { class: "today-list" }, [...health.map(fix), ...orders.slice(0, 6).map(item), ...bigs.map(bigItem)]), "today-alert"));
  }

  // ---------- Go / Careful: your own past results for the artist ----------
  const lcs = (v) => (v || "").toLowerCase().trim();
  const histFor = (names) => {
    const ks = (names || []).map(lcs).filter((k) => k.length >= 3);
    if (!ks.length) return null;
    const rows = sales.filter((r) => { const a = lcs(r.artist); return a && ks.some((k) => a === k || a.startsWith(k + ":") || a.startsWith(k + " -") || a.startsWith(k + " (") || a.startsWith(k + " ")); });
    if (!rows.length) return null;
    const c = rows.reduce((t, r) => t + Number(r.total_cost || 0), 0), p = rows.reduce((t, r) => t + Number(r.profit || 0), 0), q = rows.reduce((t, r) => t + Number(r.quantity || 0), 0);
    const st = { n: rows.length, roi: c > 0 ? p / c : null, ppt: q ? p / q : 0, win: rows.filter((r) => Number(r.profit) > 0).length / rows.length, p };
    st.s = buyScore(st);
    return st;
  };
  const verdict = (st) => !st ? null : st.n < 3 ? { t: "Little history", c: "" } : (st.s >= 60 && (st.roi ?? 0) >= 0.15) ? { t: "Go", c: "good" } : ((st.roi ?? 0) < 0.05 || st.s < 45) ? { t: "Careful", c: "bad" } : { t: "OK", c: "warn" };

  // a deal is only listed here if its tickets were really seen in the last day and a half; the rest stay on the Deals page
  const hidden = upcoming.filter((e) => e.kind === "deal" && !dealSeen(checkOf(e)) && checkOf(e)?.status !== "gone").length;
  const dl = upcoming.filter((e) => e.kind !== "deal" || dealSeen(checkOf(e))).map((e) => ({ ...e, score: scores.get(e.id) || 0, at: e.kind === "deal" ? e.ends_at : e.starts_at }))
    .sort((a, b) => (b.score >= 75) - (a.score >= 75) || Date.parse(a.at) - Date.parse(b.at)).slice(0, 8);
  const VERB = { signup: "Sign-up closes", presale: "Presale", onsale: "On sale", deal: "Deal ends" };
  blocks.push(card("Deadlines · next 48 hours", "#presales", h("div", {}, dl.length ? h("ul", { class: "today-list" }, dl.map((e) => {
    const u = until(e.at);
    return h("li", {}, h("a", { href: emailLink(e) },
      e.score >= 75 ? h("span", { class: "pill bad", text: "🔥 Big" }) : e.score >= 50 ? h("span", { class: "pill warn", text: "Worth a look" }) : "",
      " ", h("b", { text: (e.artists || [])[0] || e.event_name || e.subject }), ` · ${VERB[e.kind] || e.kind}${e.discount ? ` (${e.discount})` : ""} `,
      h("span", { class: u.c, text: u.t })),
      e.kind === "deal" ? h("span", { class: "sub up", text: `✓ ${checkOf(e).note || "Seen on Ticketmaster"}` }) : "",
      h("span", { class: "sub" }, when(e.at), (() => {
        const st = histFor(e.artists), v = verdict(st), pn = prio.get(e.id)?.plt_n || 0;
        if (!st) return h("span", { class: "dl-verdict" }, h("span", { class: "pill", text: "No history" }), pn ? ` PLT sold ${fmtInt(pn)}` : "");
        return h("span", { class: "dl-verdict", title: `Buy score ${st.s}/100 from your past sales of this artist` },
          h("span", { class: `pill ${v.c}`, text: v.t }), ` you sold ${fmtInt(st.n)} · ${st.roi == null ? "—" : `${st.roi >= 0 ? "+" : ""}${Math.round(st.roi * 100)}%`} ROI · ${sm(st.ppt)}/tix · score ${st.s}`);
      })()));
  })) : h("p", { class: "muted", text: "Nothing starting or closing in the next 48 hours." }),
    hidden ? h("p", { class: "small mt" }, h("a", { href: "#deals/email" }, `${fmtInt(hidden)} more email deal${hidden === 1 ? "" : "s"} ending soon, not confirmed ›`)) : "")));

  // ---------- bought today ----------
  const byArtist = [...bought.reduce((m, b) => { const k = b.artist || "Unknown"; const g = m.get(k) || { artist: k, orders: 0, tix: 0, spent: 0, sites: new Set(), dates: new Set() };
    g.orders++; g.tix += Number(b.quantity || 0); g.spent += Number(b.total_cost || 0); if (b.site) g.sites.add(b.site); if (b.event_date) g.dates.add(b.event_date); return m.set(k, g); }, new Map()).values()].sort((a, b) => b.spent - a.spent);
  const spent = byArtist.reduce((t, g) => t + g.spent, 0), tixB = byArtist.reduce((t, g) => t + g.tix, 0);
  const ok = orderMail.filter((o) => o.status === "ok" || o.status === "resolved").length, waitingN = orderMail.filter((o) => o.status === "waiting").length, badN = orderMail.filter((o) => o.status === "missing" || o.status === "mismatch").length;
  blocks.push(card(`Bought today · ${fmtInt(tixB)} tix · ${fmtMoney(spent, true)}`, "#inventory", h("div", {},
    byArtist.length ? h("ul", { class: "today-list" }, byArtist.slice(0, 8).map((g) => h("li", {},
      h("span", {}, h("b", { text: g.artist }), ` · ${fmtInt(g.tix)} tix in ${g.orders} order${g.orders === 1 ? "" : "s"}`),
      h("span", { class: "sub", text: `${fmtMoney(g.spent, true)}${g.sites.size ? ` · ${[...g.sites].join(", ")}` : ""}${g.dates.size ? ` · show ${[...g.dates].sort().slice(0, 2).map(fmtDate).join(", ")}` : ""}` })))) :
      h("p", { class: "muted", text: "Nothing on your orders sheet bought today yet." }),
    h("p", { class: `small mt ${badN ? "neg" : "muted"}`, text: orderMail.length ? `Order emails today: ${ok} matched your sheet${waitingN ? `, ${waitingN} waiting for the sheet to sync` : ""}${badN ? `, ${badN} need attention` : ""}. (Checked by the inbox scan.)` : "Order emails are checked against your sheet by the inbox scan twice a day." }))));

  // ---------- today's sales feed ----------
  const ts = (r) => (r.sold_at ? Date.parse(r.sold_at) : Date.parse((r.sold_date || r.created_at.slice(0, 10)) + "T12:00:00"));
  const feed = sales.slice().sort((a, b) => ts(b) - ts(a)).slice(0, 8);
  const orderMap = await loadOrders(), seatsOf = (r) => { const x = seatInfo(r, orderMap); return [r.section && `Sec ${r.section}`, r.row_name && `Row ${r.row_name}`, x && x.seats].filter(Boolean).join(" · "); };
  const tm = (r) => new Date(ts(r)).toLocaleString("en-US", { month: "short", day: "numeric", hour: r.sold_at ? "numeric" : undefined, minute: r.sold_at ? "2-digit" : undefined, timeZone: NY });
  // one clean line per sale: tier colour strip + emoji, artist, when; profit and ROI on the right (Discord notifier colours)
  const showDay = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
  blocks.push(card("Latest sales", "#p/sales", h("div", {}, feed.length ? h("ul", { class: "feed2" }, feed.map((r) => {
    const p = Number(r.profit || 0), c = Number(r.total_cost || 0), roi = c > 0 ? (p / c) * 100 : null, t = roiTier(roi);
    return h("li", { class: `f2 roi-${t.k}`, title: t.label },
      h("div", { class: "f2-l" },
        h("div", { class: "f2-a" }, h("span", { class: "f2-e", text: r.gift ? "🎁" : t.emoji }), h("b", { text: r.artist || "Sale" })),
        h("div", { class: "f2-v", text: [r.venue, r.city].filter(Boolean).join(", ") || "Venue unknown" }),
        h("div", { class: "f2-s", text: seatsOf(r) }),
        h("div", { class: "f2-s", text: [tm(r), `${fmtInt(r.quantity || 0)} tix`, r.event_date ? `show ${showDay(r.event_date)}` : ""].filter(Boolean).join(" · ") })),
      h("div", { class: "f2-r" }, h("b", { class: "f2-p", text: sm(p) }), h("span", { class: "f2-roi", text: roi != null ? `${roi >= 0 ? "+" : ""}${roi.toFixed(1)}%` : "" })));
  })) : h("p", { class: "muted", text: "No sales yet." }),
    feed.length ? h("p", { class: "f2-key", text: ROI_TIERS.map((t) => `${t.emoji} ${t.range}`).join("   ") }) : "")));

  const mask = (v) => h("span", {}, h("span", { class: "m-hide", text: "••••" }), h("span", { class: "m-show", text: v }));
  const eye = h("button", { type: "button", class: "eye small ghost" }, showMoney ? "Hide" : "Show");
  eye.onclick = () => { showMoney = !showMoney; eye.closest(".today-card")?.classList.toggle("reveal", showMoney); eye.textContent = showMoney ? "Hide" : "Show"; };
  const stat = (label, v, sub, c = "") => h("div", { class: "today-stat" }, h("span", { class: "lbl", text: label }), h("b", { class: c }, v), sub ? h("span", { class: "sub" }, sub) : "");
  const pct = Math.min(100, Math.max(0, (tmon.p / goal) * 100));
  blocks.push(card("Money", "#p/month", h("div", {}, h("div", { class: "today-stats" },
      stat("Sold today", mask(sm(tday.p)), `${fmtInt(tday.n)} sale${tday.n === 1 ? "" : "s"} · ${fmtInt(tday.t)} tix`, tday.p >= 0 ? "up" : "down"),
      stat("This month (TAG)", mask(sm(tmon.p)), `${fmtInt(tmon.n)} sales`, tmon.p >= 0 ? "up" : "down"),
      stat(`To ${fmtMoney(goal, true)} goal`, mask(fmtMoney(need, true)), need > 0 ? h("span", {}, mask(fmtMoney(need / daysLeft, true)), `/day for ${daysLeft} day${daysLeft === 1 ? "" : "s"}`) : "Goal reached 🎉")),
    h("div", { class: "goal-bar today-goal" }, h("i", { class: "m-show-bar", style: { width: `${pct}%` } }))), showMoney ? "money reveal" : "money", eye));

  const byShow = new Map();
  for (const s of shows) { const k = `${s.event_date}|${s.artist}|${s.venue || ""}`; const g = byShow.get(k) || { ...s, remaining_qty: 0, remaining_cost: 0 }; g.remaining_qty += Number(s.remaining_qty || 0); g.remaining_cost += Number(s.remaining_cost || 0); byShow.set(k, g); }
  const sl = [...byShow.values()].sort((a, b) => a.event_date.localeCompare(b.event_date));
  const tix = sl.reduce((t, s) => t + s.remaining_qty, 0);
  blocks.push(card(`Shows this week · ${fmtInt(tix)} tix still held`, "#inventory", sl.length ? h("ul", { class: "today-list" }, sl.slice(0, 10).map((s) => {
    const days = Math.round((Date.parse(s.event_date + "T12:00:00") - now) / 86400000);
    return h("li", {}, h("span", {}, h("b", { text: s.artist }), ` · ${fmtInt(s.remaining_qty)} tix left`), h("span", { class: `sub ${days <= 2 ? "down" : ""}`, text: `${fmtDate(s.event_date)}${days <= 0 ? " · today" : days === 1 ? " · tomorrow" : ` · in ${days} days`}${s.venue ? ` · ${s.venue}` : ""}` }));
  })) : h("p", { class: "muted", text: "No tickets held for shows in the next 7 days." })));

  // ---------- drops worth a look: Phantom drops priced well under what similar tickets resold for ----------
  const drops = await dropsP;
  if (drops.length) {
    const ul = h("ul", { class: "today-list" });
    const pct = (v) => (v == null ? "" : `${Math.round(v)}%`);
    drops.forEach((d) => {
      const li = h("li", {});
      const hist = [d.my_n ? `you: ${fmtInt(d.my_n)} sold, ${pct(d.my_roi)} ROI` : "", d.plt_n ? `PLT: ${fmtInt(d.plt_n)} sold, ${pct(d.plt_roi)} ROI` : ""].filter(Boolean).join(" · ");
      li.append(
        h("div", {}, h("span", { class: `pill ${d.verdict === "good" ? "good" : "warn"}`, text: d.verdict === "good" ? `~${pct(d.est_roi)} upside` : `maybe ~${pct(d.est_roi)}` }), " ",
          h("b", { text: d.artist }), ` · ${d.venue || d.event_name || ""}${d.event_date ? ` · ${fmtDate(d.event_date.slice(0, 10))}` : ""}`),
        h("span", { class: "sub", text: [`${d.qty ? `${d.qty} tix` : "tix"} in ${d.section || "?"} from ${fmtMoney(d.price)}`, d.vivid_level_floor != null ? `Vivid same level from ${fmtMoney(d.vivid_level_floor)}` : d.resale_min ? `resale floor ${fmtMoney(d.resale_min)}${d.resale_n ? ` (${fmtInt(d.resale_n)} listed)` : ""}` : "", d.source === "lionchecker" ? "via Lion Checker" : "via Phantom", `${d.site}`, `dropped ${when(d.pinged_at)}`].filter(Boolean).join(" · ") }),
        h("span", { class: "sub", text: `${hist}${d.basis ? ` · compared with ${d.basis}` : ""}` }),
        h("div", { class: "row mt" },
          d.buy_link ? h("a", { class: "btn small primary", href: d.buy_link, target: "_blank", rel: "noopener noreferrer", text: `Open on ${d.site} ↗` }) : h("span", { class: "small muted", text: `Search ${d.site} for this show` }),
          h("button", { type: "button", class: "small ghost", text: "Not interested", onclick: async () => {
            const { error } = await sb.from("drop_picks").update({ dismissed_at: new Date().toISOString() }).eq("id", d.id);
            if (!error) li.remove();
          } })));
      ul.append(li);
    });
    blocks.push(card(`Drops worth a look · ${fmtInt(drops.length)}`, null, h("div", {}, ul, h("p", { class: "small muted", text: "From Lion Checker (live, while Chrome is open) and Phantom. Upside compares the drop price with what the cheaper quarter of similar tickets resold for. Check the live map before buying." })), "today-drops"));
  }

  // ---------- sell soon: tickets that need a push before the show ----------
  const stale = await staleP;
  const WHY = {
    urgent: (s) => `Show ${s.days_left <= 0 ? "today" : s.days_left === 1 ? "tomorrow" : `in ${s.days_left} days`}. Price to sell now, even at break-even.`,
    loss: () => "Past sales of this show lose money. Sell early, before prices drop more.",
    slow: (s) => (s.sold_qty ? "No sales in over a week. Try a lower price." : "Nothing sold yet. Check the listing and price."),
    nohistory: () => "No past sales to compare. Watch it closely.",
  };
  const PILL = { urgent: ["Sell now", "bad"], loss: ["Losing", "bad"], slow: ["Slow", "warn"], nohistory: ["No history", ""] };
  const ORDER = { urgent: 0, loss: 1, slow: 2, nohistory: 3 };
  const st = stale.slice().sort((a, b) => ORDER[a.reason] - ORDER[b.reason] || a.event_date.localeCompare(b.event_date));
  const atRisk = st.reduce((t, s) => t + Number(s.left_cost || 0), 0);
  const stars = await starredSoon();
  if (stars.length) blocks.push(card("On sale soon · your starred shows", "#shows", h("ul", { class: "today-list" }, stars.slice(0, 10).map((x) => h("li", {},
    h("span", {}, /^https:\/\//.test(x.u || "") ? h("a", { href: x.u, target: "_blank", rel: "noopener noreferrer" }, h("b", { text: x.n })) : h("b", { text: x.n }), ` · ${when(x.at)} ET`), h("span", { class: "sub dp" }, x.v || "", x.p ? " · " : "", x.p ? passwords({ presale_password: x.p }) : ""))))));
  const gd = await goalsP;
  if (gd?.goals.length) blocks.push(card("Goals", "#goals", goalsBox(gd)));

  // ---------- selling on resale while primary still has seats ----------
  const mv = (await moversLeft).filter((m) => m.strong);
  if (mv.length) blocks.push(card(`Moving with seats sitting · ${fmtInt(mv.length)} show${mv.length === 1 ? "" : "s"}`, "#deals/movers", h("ul", { class: "today-list" }, mv.slice(0, 6).map((m) => h("li", {},
    h("a", { href: `#deals/movers/${m.tm_id}` }, m.first && Date.now() - Date.parse(m.first) < 864e5 ? h("span", { class: "pill warn", text: "New" }) : null, h("b", { text: m.name }), ` · ${m.city} · ${fmtDate(m.d)}`),
    h("span", { class: "sub", text: `${fmtInt(m.left_n)} primary left from ${fmtMoney(Math.round(m.lo))} · resale from ${fmtMoney(Math.round(m.low))} · ${fmtInt(m.s7)} sold this week` }))))));
  const marketRows = await loadMarket();
  blocks.push(card(`Sell soon · ${fmtInt(st.length)} show${st.length === 1 ? "" : "s"} · ${fmtMoney(atRisk, true)} at cost`, "#inventory", st.length ? h("ul", { class: "today-list" }, st.slice(0, 8).map((s) => {
    const [pt, pc] = PILL[s.reason] || ["", ""];
    const price = [s.breakeven_per ? `break-even ${fmtMoney(s.breakeven_per)}/tix` : "", s.recent_per ? `recent sales ${fmtMoney(s.recent_per)}/tix` : ""].filter(Boolean).join(" · ");
    return h("li", {}, h("a", { href: `#inventory/find/${encodeURIComponent(s.artist)}` }, h("span", { class: `pill ${pc}`, text: pt }), " ", h("b", { text: s.artist }), ` · ${fmtInt(s.left_qty)} tix · ${fmtDate(s.event_date)}`),
      h("span", { class: "sub", text: [WHY[s.reason]?.(s), price, s.venue].filter(Boolean).join(" · ") }), marketSlot(marketRows, { name: s.artist, date: s.event_date, venue: s.venue }));
  })) : h("p", { class: "muted", text: "Nothing needs a push. Every show in the next 3 weeks is selling on pace." })));

  // ---------- worth a look: Spotify moves for artists you hold ----------
  const movers = await moversP;
  const big = (v) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  blocks.push(card("Worth a look · artists you hold", "#spotify", movers.length ? h("ul", { class: "today-list" }, movers.map((m) => h("li", {},
    h("span", {}, h("b", { text: m.name }), " ", h("span", { class: m.daily_change >= 0 ? "up" : "down", text: `${m.daily_change >= 0 ? "▲ +" : "▼ "}${big(m.daily_change)} Spotify listeners today (${m.pct_1d >= 0 ? "+" : ""}${Number(m.pct_1d).toFixed(1)}%)` })),
    h("span", { class: "sub", text: `${big(m.listeners)} monthly listeners` })))) : h("p", { class: "muted", text: "No big Spotify moves for artists you hold today." })));

  const hello = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: NY });
  const grid = h("div", { class: "today-grid" }, blocks);
  root.replaceChildren(
    h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Today" }), h("p", { class: "sub", text: `${hello}. What needs you now. Open › takes you to the full page; use the arrows or drag the ⋮ handle to move boxes.` }))),
    grid);
  arrange(grid, "today");
}
