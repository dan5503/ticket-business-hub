// Presale Playbook: a presale-day checklist plus cliff notes from meetings.
// The notes live in the private playbook_notes table, never in this file (the website's code is public).
import { sb, h, fmtDate, niceError } from "./common.js";

const nyDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const KEY = "hub-playbook-ticks";
const ticks = () => { try { const t = JSON.parse(localStorage.getItem(KEY)); return t?.day === nyDay() ? t : { day: nyDay(), on: {} }; } catch { return { day: nyDay(), on: {} }; } };
const at = (t) => (t ? h("span", { class: "pb-at num", title: "Where to find it in the recording", text: t }) : "");
const item = (i) => h("li", {}, i.b ? h("b", { text: `${i.b} ` }) : "", i.t, " ", at(i.at));

function checklist(steps, noteId) {
  const box = h("div", { class: "pb-steps" });
  const paint = () => {
    const s = ticks();
    box.replaceChildren(...steps.map((g, gi) => h("section", { class: `pb-step tone-${g.tone || "blue"}` },
      h("h3", {}, g.title, h("span", { class: "muted small", text: ` ${g.when || ""}` })),
      h("ul", {}, g.items.map((i, n) => {
        const k = `${noteId}.${gi}.${n}`, box2 = h("input", { type: "checkbox", checked: Boolean(s.on[k]) });
        box2.onchange = () => { const c = ticks(); if (box2.checked) c.on[k] = 1; else delete c.on[k]; try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };
        return h("li", {}, h("label", {}, box2, h("span", { text: i.t })), i.go ? h("a", { class: "small", href: `#${i.go}`, text: `${i.label || "Open"} ›` }) : "");
      })))));
  };
  paint();
  return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Presale day checklist" }), h("span", { class: "muted small", text: "Ticks clear themselves every day" }), h("span", { class: "spacer" }),
    h("button", { type: "button", class: "small ghost", text: "Start over", onclick: () => { try { localStorage.removeItem(KEY); } catch {} paint(); } })), box);
}

export async function renderPlaybook(root, rest = []) {
  const { data, error } = await sb.from("playbook_notes").select("id,title,held_on,source,body").order("held_on", { ascending: false, nullsFirst: false });
  if (error) throw new Error(niceError(error));
  const notes = data || [], n = notes.find((x) => String(x.id) === rest[0]) || notes[0];
  const head = h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Presale Playbook" }), h("p", { class: "sub", text: "What to do on presale day, and the cliff notes behind it." })));
  if (!n) { root.replaceChildren(head, h("p", { class: "muted", text: "No notes yet." })); return; }
  const b = n.body || {};
  root.replaceChildren(head,
    notes.length > 1 ? h("div", { class: "subtabs" }, notes.map((x) => h("a", { href: `#playbook/${x.id}`, class: x === n ? "active" : "", text: x.title }))) : "",
    h("div", { class: "stack" },
      b.top?.length ? h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "The short version" })), h("ol", { class: "pb-top" }, b.top.map(item))) : "",
      b.steps?.length ? checklist(b.steps, n.id) : "",
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: `Cliff notes: ${n.title}` })),
        h("p", { class: "muted small", text: [n.held_on ? `Recorded ${fmtDate(n.held_on)}` : "", n.source || "", "Times show where to listen in the recording."].filter(Boolean).join(" · ") }),
        (b.sections || []).map((s) => h("details", { class: `pb-sec tone-${s.tone || "blue"}`, open: Boolean(s.open) }, h("summary", { text: s.title }), s.note ? h("p", { class: "muted small", text: s.note }) : "", h("ul", {}, s.items.map(item)),
          s.links?.length ? h("p", { class: "small" }, "Sources: ", s.links.map((l, i) => [i ? ", " : "", h("a", { href: l.url, target: "_blank", rel: "noopener noreferrer", text: l.t })])) : "")))));
}
