// Goals: money goals count from your sales feed, presale and drop goals from your orders sheet.
import { sb, h, fmtMoney, fmtInt, fmtDate, toast, niceError } from "./common.js";

const nyNow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const mon = (m, style = "short") => new Date(`${m}-15T12:00:00`).toLocaleDateString("en-US", { month: style });
const next = (m) => { const [y, x] = m.split("-").map(Number); return x === 12 ? `${y + 1}-01` : `${y}-${String(x + 1).padStart(2, "0")}`; };
const months = (a, b) => { const out = []; for (let m = a.slice(0, 7); m <= b.slice(0, 7) && out.length < 24; m = next(m)) out.push(m); return out; };
export const loadGoals = () => sb.rpc("goals_data").then((r) => { if (r.error) throw r.error; return r.data; });

// where each goal stands today
export function standing(g, d, today = nyNow()) {
  const now = today.slice(0, 7), early = g.starts && today < g.starts, p = (m) => Number(d.profit[m] || 0), t = Number(g.target);
  if (g.kind === "check") return { done: Boolean(g.done_at), pct: g.done_at ? 1 : 0, text: g.done_at ? "Done" : "In progress" };
  if (g.kind === "month_profit") {
    const ms = months(g.starts, g.due), past = ms.filter((m) => m <= now), best = Math.max(0, ...past.map(p)), hit = ms.find((m) => p(m) >= t);
    return { early, ms, done: Boolean(hit), pct: Math.min(1, best / t), hit, best, text: hit ? `Hit in ${mon(hit, "long")}` : early ? "Starts Jan 1" : `Best month so far ${fmtMoney(best)}`, short: early ? "Starts Jan 1" : `${Math.round((100 * best) / t)}%` };
  }
  if (g.kind === "streak") {
    let run = 0, best = 0; const ms = months(g.starts, g.due).filter((m) => m <= now);
    ms.forEach((m) => { if (p(m) >= t) best = Math.max(best, ++run); else if (m < now) run = 0; });
    return { early, run, done: best >= g.need, pct: Math.min(1, Math.max(run, best >= g.need ? g.need : 0) / g.need), text: best >= g.need ? "Reached" : early ? "Starts Jan 1" : `${run} of ${g.need} months in a row`, short: early ? "Starts Jan 1" : `${run} of ${g.need}` };
  }
  const count = (m) => d.buys.filter((b) => b.m === m && (g.kind === "presales" ? b.tag === "presale" : b.tag === "drop" && b.q >= (g.need || 1))).length, c = count(now);
  return { early, count, ms: months(g.starts, g.due), done: c >= t, pct: Math.min(1, c / t), text: `${c} of ${t} in ${mon(now, "long")}`, short: early ? `${c} of ${t} (warm-up)` : `${c} of ${t}` };
}
const bar = (pct, label) => h("div", { class: "goal-bar gl-bar", role: "img", "aria-label": label }, h("i", { style: { width: `${Math.max(0, pct) * 100}%` } }));

// the box on Today
export function goalsBox(d) {
  return h("ul", { class: "today-list gl-mini" }, d.goals.filter((g) => !g.done_at || g.kind !== "check").map((g) => { const s = standing(g, d); return h("li", {}, h("a", { href: "#goals" }, h("b", { text: g.title }), h("span", { class: `pill ${s.done ? "good" : ""}`, text: s.short || s.text })), g.kind === "check" ? "" : bar(s.pct, s.text)); }));
}

export async function renderGoals(root) {
  root.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
  let d = await loadGoals(), all = false; const today = nyNow(), now = today.slice(0, 7);
  const save = async (q) => { const { error } = await q; if (error) { toast(niceError(error), "error"); return false; } return true; };
  const reload = async () => { d = await loadGoals(); paint(); };
  const cell = (label, val, on, soon) => h("span", { class: `gl-m ${on ? "hit" : ""} ${soon ? "soon" : ""}` }, h("small", { text: label }), h("b", { text: val }));

  function goal(g) {
    const s = standing(g, d, today), t = Number(g.target), p = (m) => Number(d.profit[m] || 0), left = new Date(Number(now.slice(0, 4)), Number(now.slice(5)), 0).getDate() - Number(today.slice(8)) + 1, body = [];
    if (g.kind === "month_profit") {
      body.push(h("div", { class: "gl-ms" }, s.ms.map((m) => cell(mon(m), m > now ? "–" : fmtMoney(p(m)), p(m) >= t, m > now))));
      if (!s.done) body.push(h("p", { class: "muted small", text: s.early ? `Counts any one month from January to March with ${fmtMoney(t)} in profit (TAG). That's about ${fmtMoney(Math.ceil(t / 31))} a day. Your last month this high was June, at ${fmtMoney(p("2026-06"))}.` : `${mon(now, "long")} needs ${fmtMoney(Math.max(0, t - p(now)))} more, about ${fmtMoney(Math.max(0, t - p(now)) / left)} a day for ${left} day${left === 1 ? "" : "s"}.` }));
    } else if (g.kind === "streak") {
      body.push(h("div", { class: "gl-ms" }, Array.from({ length: g.need }, (_, i) => cell(`Month ${i + 1}`, i < s.run || s.done ? "✓" : "–", i < s.run || s.done, i >= s.run && !s.done))));
      if (!s.done) body.push(h("p", { class: "muted small", text: `Three months in a row at ${fmtMoney(t)} or more. To make it by summer, the run has to start in March at the latest (March, April, May).` }));
    } else if (g.kind === "check") {
      const note = h("textarea", { rows: "2", placeholder: "What you've learned, what to try next…", maxlength: "2000", "aria-label": `Notes on ${g.title}` }); note.value = g.note || ""; note.onchange = () => save(sb.from("goals").update({ note: note.value.trim() || null }).eq("id", g.id)).then((ok) => ok && toast("Saved"));
      body.push(note, h("div", { class: "row" }, h("button", { type: "button", class: "small", onclick: async () => { if (await save(sb.from("goals").update({ done_at: g.done_at ? null : new Date().toISOString() }).eq("id", g.id))) reload(); } }, g.done_at ? "Not done yet" : "Mark done"), /presale/i.test(g.title) ? h("a", { class: "btn small ghost", href: "#presales", text: "Presales ›" }) : ""));
    } else {
      body.push(h("div", { class: "gl-ms" }, s.ms.map((m) => cell(mon(m), m > now ? "–" : `${s.count(m)}`, m <= now && s.count(m) >= t, m > now))));
      if (s.early) body.push(h("p", { class: "muted small", text: `December is a warm-up: ${s.count(now)} so far. The goal starts January 1.` }));
    }
    return h("section", { class: `card gl ${s.done ? "gl-done" : ""}` }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: g.title }), h("span", { class: "spacer" }), h("span", { class: `pill ${s.done ? "good" : ""}`, text: s.text }), g.due && g.kind !== "presales" && g.kind !== "drops" ? h("span", { class: "muted small", text: `by ${fmtDate(g.due)}` }) : ""), g.kind === "check" ? "" : bar(s.pct, s.text), body);
  }

  function buys() {
    const list = d.buys.filter((b) => b.m === now || (Number(today.slice(8)) <= 10 && next(b.m) === now)), todo = list.filter((b) => !b.tag), big = todo.filter((b) => b.q >= 30).length, shown = all ? list : todo.slice(0, 12);
    const tag = async (b, kind) => { const off = b.tag === kind; if (await save(off ? sb.from("buy_tags").delete().eq("k", b.k) : sb.from("buy_tags").upsert({ k: b.k, kind, at: new Date().toISOString() }, { onConflict: "owner_id,k" }))) { b.tag = off ? null : kind; paint(); } };
    return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Was it a presale or a drop?" }), h("span", { class: "spacer" }), h("button", { type: "button", class: "small ghost", onclick: () => { all = !all; paint(); } }, all ? "Only unsorted" : `All ${fmtInt(list.length)}`)),
      h("p", { class: "muted small", text: `Your orders sheet doesn't say, so tap one for each buy. ${big ? `${big} with 30+ seats still need${big === 1 ? "s" : ""} sorting.` : ""} A drop counts at 30 or more seats for one event in a month.` }),
      shown.length ? h("div", { class: "gl-buys" }, shown.map((b) => h("div", { class: "gl-buy" }, h("div", {}, h("b", { text: b.a || "Unknown" }), h("small", { text: [b.d ? fmtDate(b.d) : "", `bought ${fmtDate(b.last)}`, b.site, fmtMoney(b.c)].filter(Boolean).join(" · ") })), h("span", { class: `gl-q ${b.q >= 30 ? "big" : ""}`, text: `${fmtInt(b.q)} seats` }),
        h("div", { class: "seg", role: "group", "aria-label": b.a }, [["presale", "Presale"], ["drop", "Drop"], ["other", "Neither"]].map(([k, l]) => h("button", { type: "button", class: b.tag === k ? "on" : "", "aria-pressed": String(b.tag === k), onclick: () => tag(b, k) }, l)))))) : h("p", { class: "muted", text: list.length ? "All sorted." : "Nothing bought yet this month." }),
      !all && todo.length > 12 ? h("p", { class: "muted small", text: `${fmtInt(todo.length - 12)} smaller ones not shown. Tap All to see them.` }) : "");
  }
  function adder() {
    const t = h("input", { type: "text", placeholder: "Add another goal…", maxlength: "200" }), by = h("input", { type: "date", "aria-label": "By when" });
    return h("form", { class: "gl-add", onsubmit: async (e) => { e.preventDefault(); if (t.value.trim() && (await save(sb.from("goals").insert({ title: t.value.trim(), due: by.value || null })))) reload(); } }, t, by, h("button", { type: "submit", class: "small", text: "Add" }));
  }
  function paint() {
    root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "2027 goals" }), h("p", { class: "sub", text: "Money counts from your sales. Presales and drops count from your orders sheet." }))), h("div", { class: "gl-grid" }, d.goals.map(goal)), buys(), adder());
  }
  paint();
}
