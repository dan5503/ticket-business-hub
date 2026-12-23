// Codes & Cards: card-presale unlock codes, a presale code tracker (so a used code is never tried twice),
// and an encrypted card vault with one-tap copy for checkout.
import { sb, h, fmtInt, toast, modal, niceError, copyText } from "./common.js";
import { arrange } from "./layout.js";
import { parseCsv } from "./csv.js";
import { parseCards } from "./vault-parse.js";

const UI = { filter: "unused", q: "" };
const NET = (label) => {
  const l = (label || "").toLowerCase();
  return l.includes("master") ? "mc" : l.includes("citi") ? "citi" : l.includes("amex") || l.includes("american") ? "amex"
    : l.includes("capital") ? "cap1" : l.includes("chase") ? "chase" : l.includes("visa") ? "visa" : l.includes("discover") ? "disc" : "other";
};
export const netClass = NET;

// ---------- quick codes shared with the top bar ----------
export async function loadQuickCodes() {
  const { data } = await sb.from("hub_quick_codes").select("id,label,code,sort_order").order("sort_order").order("created_at");
  return data || [];
}

// ---------- card vault (decrypt only on tap, forget after 60s) ----------
const cardCache = new Map();
async function revealCard(id) {
  const c = cardCache.get(id);
  if (c) return c;
  const { data, error } = await sb.rpc("reveal_card", { p_id: id });
  if (error) throw error;
  const v = data || {};
  cardCache.set(id, v); setTimeout(() => cardCache.delete(id), 60000);
  return v;
}
const FIELDS = [
  ["name", "Name on card"], ["number", "Card number"], ["exp", "Expiry (MM/YY)"], ["cvv", "CVV"],
  ["zip", "ZIP"], ["address", "Billing address"], ["city", "City"], ["state", "State"], ["phone", "Phone"], ["email", "Email"],
];

// every line you might paste at checkout, in the order checkout forms ask for it
export function cardLines(v) {
  const [mm, yy] = (v.exp || "").split("/");
  return [["number", "Card number", v.number], ["exp", "Expiry", v.exp], ["mm", "Exp month", yy ? mm : ""], ["yy", "Exp year", yy ? (yy.length === 2 ? `20${yy}` : yy) : ""], ["cvv", "CVV", v.cvv], ["name", "Name on card", v.name],
    ["address", "Billing address", v.address], ["city", "City", v.city], ["state", "State", v.state], ["zip", "ZIP", v.zip], ["phone", "Phone", v.phone], ["email", "Email", v.email]].filter((x) => x[2]);
}
const pretty = (k, x) => (k === "number" ? x.replace(/(.{4})(?=.)/g, "$1 ") : x);

// ---------- 💳 in the top bar: pick a card, tap a line to copy it ----------
export function mountCardButton(btn, panel) {
  let timer;
  const hide = () => { panel.classList.add("hidden"); panel.replaceChildren(); btn.setAttribute("aria-expanded", "false"); clearTimeout(timer); };
  async function open() {
    panel.classList.remove("hidden"); btn.setAttribute("aria-expanded", "true");
    panel.replaceChildren(h("p", { class: "muted", text: "Loading…" }));
    const { data, error } = await sb.from("hub_cards").select("id,label,brand,last4").order("sort_order").order("created_at");
    if (error) return panel.replaceChildren(h("p", { text: niceError(error) }));
    const go = h("a", { class: "btn small", href: "#codes", onclick: hide }, data.length ? "Manage cards" : "Add your card");
    if (!data.length) return panel.replaceChildren(h("p", { class: "muted", text: "No cards saved yet." }), go);
    let last = null; try { last = localStorage.getItem("hub-last-card"); } catch {}
    const pick = h("select", { "aria-label": "Card" }, data.map((c) => h("option", { value: c.id, text: `${c.label} •••• ${c.last4 || ""}`, selected: c.id === last }))), lines = h("div", { class: "cardpop-lines" });
    const show = async () => {
      try { localStorage.setItem("hub-last-card", pick.value); } catch {}
      const id = pick.value;
      try {
        const v = await revealCard(id); if (pick.value !== id) return;
        lines.replaceChildren(...cardLines(v).map(([k, t, x]) => h("button", { type: "button", class: "cardpop-line", title: `Copy ${t.toLowerCase()}`, onclick: () => copyText(x, `${t} copied`) },
          h("span", { text: t }), h("b", { class: "num", text: k === "number" ? `•••• ${x.slice(-4)}` : k === "cvv" ? "•••" : pretty(k, x) }), h("i", { text: "Copy" }))));
      } catch (e) { lines.replaceChildren(h("p", { text: niceError(e) })); }
    };
    pick.onchange = show;
    panel.replaceChildren(h("div", { class: "cardpop-head" }, pick, h("button", { type: "button", class: "small ghost", "aria-label": "Close", onclick: hide }, "✕")), lines, go);
    clearTimeout(timer); timer = setTimeout(hide, 5 * 60000);
    await show();
  }
  btn.onclick = (e) => { e.stopPropagation(); panel.classList.contains("hidden") ? open() : hide(); };
  document.addEventListener("click", (e) => { if (!panel.contains(e.target) && !e.composedPath().includes(panel)) hide(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.classList.contains("hidden")) hide(); });
}

export async function renderCodes(root) {
  const [quick, codesRes, cardsRes] = await Promise.all([
    loadQuickCodes(),
    sb.from("presale_codes").select("*").order("created_at", { ascending: false }).limit(2000),
    sb.from("hub_cards").select("id,label,brand,last4,sort_order,updated_at").order("sort_order").order("created_at"),
  ]);
  let codes = codesRes.data || [];
  const cards = cardsRes.data || [];
  const reload = () => renderCodes(root);
  const when = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const card = (title, body, note, key) => h("section", { class: "card", "data-move-key": key || null }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: title })), body, note ? h("p", { class: "note-line", text: note }) : "");

  // ---------- quick card-presale codes ----------
  function quickBody() {
    const list = h("div", { class: "qc-list" }, quick.map((q) => h("div", { class: `qc qc-${NET(q.label)}` },
      h("button", { type: "button", class: "qc-copy", title: "Copy", onclick: () => copyText(q.code, `${q.label} code copied`) }, h("span", { class: "qc-l", text: q.label }), h("b", { class: "num", text: q.code }), h("span", { class: "qc-c", text: "Copy" })),
      h("button", { type: "button", class: "icon ghost small", "aria-label": `Edit ${q.label}`, onclick: () => editQuick(q) }, "✎"))));
    return h("div", {}, list, h("button", { type: "button", class: "mt small", onclick: () => editQuick(null) }, "+ Add a code"));
  }
  function editQuick(q) {
    const label = h("input", { id: "qc-label", value: q?.label || "", maxlength: "40", placeholder: "e.g. Mastercard" });
    const code = h("input", { id: "qc-code", value: q?.code || "", maxlength: "80", placeholder: "e.g. 542418" });
    const order = h("input", { id: "qc-order", type: "number", value: String(q?.sort_order ?? quick.length + 1), style: { width: "90px" } });
    modal(q ? `Edit ${q.label}` : "Add a quick-copy code", h("div", {},
      h("label", { for: "qc-label", text: "Name" }), label, h("label", { for: "qc-code", text: "Code" }), code, h("label", { for: "qc-order", text: "Position" }), order),
      (close) => [
        q ? h("button", { type: "button", class: "danger", onclick: async () => {
          if (!confirm(`Remove ${q.label}?`)) return;
          const { error } = await sb.from("hub_quick_codes").delete().eq("id", q.id);
          if (error) return toast(niceError(error), "error");
          close(); window.dispatchEvent(new Event("quickcodes")); reload();
        } }, "Remove") : null,
        h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", onclick: async () => {
          const row = { label: label.value.trim(), code: code.value.trim(), sort_order: Number(order.value) || 0 };
          if (!row.label || !row.code) return toast("Fill in a name and a code", "error");
          const { error } = q ? await sb.from("hub_quick_codes").update(row).eq("id", q.id) : await sb.from("hub_quick_codes").insert(row);
          if (error) return toast(niceError(error), "error");
          close(); toast("Saved", "ok"); window.dispatchEvent(new Event("quickcodes")); reload();
        } }, "Save")]);
  }

  // ---------- presale code tracker ----------
  const key = (c) => (c || "").trim().toUpperCase();
  const byCode = () => { const m = new Map(); codes.forEach((c) => { const k = key(c.code); if (!m.has(k)) m.set(k, []); m.get(k).push(c); }); return m; };
  const paste = h("textarea", { id: "pc-paste", rows: "4", placeholder: "Paste codes here, one per line (or separated by commas or spaces)" });
  const forWhat = h("input", { id: "pc-for", maxlength: "120", placeholder: "What they're for, e.g. Morgan Wallen artist presale" });
  const warn = h("div", { class: "pc-warn" });
  const split = (t) => [...new Set(t.split(/[\s,;]+/).map((s) => s.trim()).filter((s) => s.length >= 3))];
  paste.oninput = () => {
    const m = byCode(), hits = split(paste.value).filter((c) => m.has(key(c)));
    warn.replaceChildren(...hits.slice(0, 8).map((c) => {
      const used = m.get(key(c)).find((x) => x.used_at);
      return h("div", { class: used ? "neg" : "meh" }, used
        ? `⚠ ${c} was already USED ${when(used.used_at)}${used.used_show ? ` for ${used.used_show}` : ""}${used.used_qty ? ` (${used.used_qty} tix)` : ""}.`
        : `${c} is already in your list (not used yet).`);
    }));
  };
  async function addCodes() {
    const list = split(paste.value);
    if (!list.length) return toast("Paste at least one code", "error");
    const m = byCode(), fresh = list.filter((c) => !m.has(key(c)));
    if (!fresh.length) return toast("All of those are already in your list", "error");
    const { error } = await sb.from("presale_codes").insert(fresh.map((c) => ({ code: c, label: forWhat.value.trim() || null })));
    if (error) return toast(niceError(error), "error");
    toast(`Added ${fresh.length} code${fresh.length === 1 ? "" : "s"}${fresh.length < list.length ? ` (${list.length - fresh.length} already there)` : ""}`, "ok");
    reload();
  }
  function markUsed(c) {
    const show = h("input", { id: "pu-show", value: c.used_show || c.label || "", maxlength: "160", placeholder: "Show / date / city" });
    const qty = h("input", { id: "pu-qty", type: "number", min: "0", max: "100", value: c.used_qty ?? "", placeholder: "e.g. 4", style: { width: "110px" } });
    const acct = h("input", { id: "pu-acct", value: c.used_account || "", maxlength: "160", placeholder: "Buyer account (optional)" });
    const note = h("input", { id: "pu-note", value: c.note || "", maxlength: "300", placeholder: "Note (optional)" });
    modal(`Mark ${c.code} as used`, h("div", {},
      h("label", { for: "pu-show", text: "Used for which show" }), show,
      h("div", { class: "row" }, h("div", {}, h("label", { for: "pu-qty", text: "Tickets bought" }), qty), h("div", { class: "grow" }, h("label", { for: "pu-acct", text: "Account" }), acct)),
      h("label", { for: "pu-note", text: "Note" }), note),
      (close) => [h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", onclick: async () => {
          const { error } = await sb.from("presale_codes").update({ used_at: c.used_at || new Date().toISOString(), used_show: show.value.trim() || null, used_qty: qty.value === "" ? null : Number(qty.value), used_account: acct.value.trim() || null, note: note.value.trim() || null }).eq("id", c.id);
          if (error) return toast(niceError(error), "error");
          close(); toast("Marked as used", "ok"); reload();
        } }, "Mark used")]);
  }
  const listBox = h("div");
  const search = h("input", { type: "search", placeholder: "Find a code, show or artist", value: UI.q, "aria-label": "Find a code", "data-keep": "pc-q" });
  search.oninput = () => { UI.q = search.value; paintList(); };
  function paintList() {
    const q = UI.q.trim().toLowerCase();
    const pick = { unused: (c) => !c.used_at, used: (c) => c.used_at, all: () => true }[UI.filter];
    const list = codes.filter(pick).filter((c) => !q || [c.code, c.label, c.used_show, c.used_account, c.note].some((v) => (v || "").toLowerCase().includes(q)));
    const counts = { unused: codes.filter((c) => !c.used_at).length, used: codes.filter((c) => c.used_at).length, all: codes.length };
    const seg = h("div", { class: "seg", role: "group" }, [["unused", "Not used"], ["used", "Used"], ["all", "All"]].map(([k, t]) =>
      h("button", { type: "button", class: UI.filter === k ? "on" : "", onclick: () => { UI.filter = k; paintList(); } }, `${t} ${fmtInt(counts[k])}`)));
    const row = (c) => h("tr", { class: c.used_at ? "pc-used" : "" },
      h("td", {}, h("button", { type: "button", class: "pc-code num", title: "Tap to copy", onclick: () => copyText(c.code, "Code copied") }, c.code)),
      h("td", {}, c.label || h("span", { class: "muted", text: "—" })),
      h("td", {}, c.used_at ? h("div", {}, h("span", { class: "pill bad", text: "Used" }), " ", h("span", { class: "small", text: `${when(c.used_at)}${c.used_show ? ` · ${c.used_show}` : ""}${c.used_qty != null ? ` · ${c.used_qty} tix` : ""}${c.used_account ? ` · ${c.used_account}` : ""}` })) : h("span", { class: "pill good", text: "Not used" })),
      h("td", { class: "r" },
        c.used_at
          ? h("button", { type: "button", class: "small ghost", onclick: async () => { await sb.from("presale_codes").update({ used_at: null, used_show: null, used_qty: null, used_account: null }).eq("id", c.id); reload(); } }, "Undo")
          : h("button", { type: "button", class: "small primary", onclick: () => markUsed(c) }, "Mark used"),
        " ",
        h("button", { type: "button", class: "small ghost", "aria-label": "Remove code", onclick: async () => { if (!confirm(`Remove ${c.code}?`)) return; await sb.from("presale_codes").delete().eq("id", c.id); reload(); } }, "✕")));
    listBox.replaceChildren(h("div", { class: "row" }, seg, h("span", { class: "spacer" }), search),
      list.length ? h("div", { class: "table-wrap mt" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Code (tap to copy)", "For", "Status", ""].map((t) => h("th", { text: t })))),
        h("tbody", {}, list.slice(0, 300).map(row)))) : h("p", { class: "muted mt", text: codes.length ? "Nothing here." : "No codes yet. Paste some above." }));
  }
  const trackerBody = h("div", {},
    h("div", { class: "pc-add" }, paste, h("div", { class: "row mt" }, forWhat, h("button", { type: "button", class: "primary", onclick: addCodes }, "Add codes"))),
    warn, h("div", { class: "mt" }, listBox));

  // ---------- card vault ----------
  function cardsBody() {
    const row = (c) => {
      const copyField = (f, label) => h("button", { type: "button", class: "small", onclick: async () => {
        try { const v = await revealCard(c.id); if (!v[f]) return toast(`No ${label.toLowerCase()} saved`, "error"); copyText(v[f], `${label} copied`); } catch (e) { toast(niceError(e), "error"); }
      } }, label);
      const reveal = h("div", { class: "cv-reveal hidden" });
      return h("div", { class: `cv-card cv-${NET(c.brand || c.label)}` },
        h("div", { class: "cv-head" },
          h("div", {}, h("b", { text: c.label }), h("span", { class: "sub num", text: `${c.brand || "Card"} •••• ${c.last4 || "----"}` })),
          h("span", { class: "spacer" }),
          h("button", { type: "button", class: "small ghost", onclick: async (e) => {
            if (!reveal.classList.contains("hidden")) { reveal.classList.add("hidden"); reveal.replaceChildren(); e.target.textContent = "Show"; return; }
            try {
              const v = await revealCard(c.id);
              reveal.replaceChildren(...cardLines(v).map(([k, t, x]) => h("div", { class: "cv-line" }, h("span", { class: "muted small", text: t }), h("span", { class: "num", text: pretty(k, x) }),
                h("button", { type: "button", class: "small ghost", onclick: () => copyText(x, `${t} copied`) }, "Copy"))));
              reveal.classList.remove("hidden"); e.target.textContent = "Hide";
              setTimeout(() => { reveal.classList.add("hidden"); reveal.replaceChildren(); e.target.textContent = "Show"; }, 60000);
            } catch (err) { toast(niceError(err), "error"); }
          } }, "Show"),
          h("button", { type: "button", class: "small ghost", onclick: () => editCard(c) }, "Edit")),
        h("div", { class: "cv-copy" }, copyField("number", "Number"), copyField("exp", "Exp"), copyField("cvv", "CVV"), copyField("name", "Name"), copyField("address", "Address"), copyField("city", "City"), copyField("state", "State"), copyField("zip", "ZIP"), copyField("phone", "Phone"), copyField("email", "Email")),
        reveal);
    };
    return h("div", {},
      cards.length ? h("div", { class: "cv-list" }, cards.map(row)) : h("p", { class: "muted", text: "No cards saved yet." }),
      h("div", { class: "row mt" }, h("button", { type: "button", class: "small", onclick: () => editCard(null) }, "+ Add a card"), h("button", { type: "button", class: "small", onclick: pasteCards }, "Paste cards from a sheet")));
  }
  // copy the whole CITI Cards tab, paste it here, fill the shared billing details once
  function pasteCards() {
    const box = h("textarea", { id: "cv-paste", rows: "4", autocomplete: "off", spellcheck: "false", placeholder: "Open the CITI Cards tab, press Ctrl+A then Ctrl+C, click here and press Ctrl+V" });
    const brand = h("select", { id: "cv-pbrand" }, ["Citi", "Match the number", "Capital One", "Chase"].map((b) => h("option", { value: b, text: b })));
    const shared = FIELDS.filter(([k]) => !["number", "exp", "cvv"].includes(k)), inputs = Object.fromEntries(shared.map(([k]) => [k, h("input", { id: `cvp-${k}`, autocomplete: "off" })]));
    const found = h("div", { class: "vp-found" }); let list = [];
    box.oninput = () => {
      list = parseCards(parseCsv(box.value));
      found.replaceChildren(list.length ? h("div", {}, h("b", { text: `${list.length} card${list.length === 1 ? "" : "s"} found` }), list.map((c, i) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true, onchange: (e) => (c.skip = !e.target.checked) }),
        `${c.label || `Card ${i + 1}`} •••• ${c.number.slice(-4)} · ${c.exp || "no expiry"}${c.cvv ? "" : " · no CVV"}`,
        !c.ok ? h("span", { class: "neg small", text: " check the number" }) : c.shortCvv ? h("span", { class: "neg small", text: " CVV looks short, a leading 0 may be missing" }) : "")))
        : box.value.trim() ? h("p", { class: "neg small", text: "No card numbers found in that." }) : "");
    };
    modal("Paste cards from a sheet", h("div", {}, box, found,
      h("div", { class: "mt" }, h("label", { for: "cv-pbrand", text: "Bank" }), brand),
      h("p", { class: "muted small mt", text: "Billing details, added to every card above (you can change one card later):" }),
      h("div", { class: "cv-form" }, shared.map(([k, t]) => h("div", {}, h("label", { for: `cvp-${k}`, text: t }), inputs[k])))),
      (close) => [h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", onclick: async (e) => {
          const go = list.filter((c) => !c.skip); if (!go.length) return toast("Paste your cards first", "error");
          const bill = Object.fromEntries(shared.map(([k]) => [k, inputs[k].value.trim()]).filter(([, x]) => x));
          e.target.disabled = true; let n = 0;
          for (const [i, c] of go.entries()) {
            const old = cards.find((x) => x.last4 === c.number.slice(-4));
            let had = {}; if (old) { try { had = await revealCard(old.id); } catch { had = null; } }
            if (had && old && had.number && had.number.replace(/\D/g, "") !== c.number) had = {};
            const same = old && had?.number;
            const { error } = had ? await sb.rpc("save_card", { p_id: same ? old.id : null, p_label: c.label || old?.label || `Card ${i + 1}`, p_brand: brand.value === "Match the number" ? c.brand : brand.value,
              p_data: { ...(same ? had : {}), ...bill, number: c.number, ...(c.exp ? { exp: c.exp } : {}), ...(c.cvv ? { cvv: c.cvv } : {}) } }) : { error: { message: "Couldn't read the saved card" } };
            if (error) { toast(`${c.label || "A card"}: ${niceError(error)}`, "error"); break; }
            if (same) cardCache.delete(old.id); n++;
          }
          box.value = ""; close(); if (n) toast(`${n} card${n === 1 ? "" : "s"} saved`, "ok"); reload();
        } }, "Save cards")]);
  }
  async function editCard(c) {
    let v = {};
    if (c) { try { v = await revealCard(c.id); } catch (e) { return toast(niceError(e), "error"); } }
    const label = h("input", { id: "cv-label", value: c?.label || "", maxlength: "60", placeholder: "e.g. Company Visa, Citi Costco" });
    const brand = h("select", { id: "cv-brand" }, ["Visa", "Mastercard", "Amex", "Discover", "Citi", "Capital One", "Chase", "Other"].map((b) => h("option", { value: b, text: b, selected: (c?.brand || "") === b })));
    const inputs = Object.fromEntries(FIELDS.map(([k, t]) => [k, h("input", { id: `cv-${k}`, value: v[k] || "", autocomplete: "off", inputmode: ["number", "cvv", "zip", "phone"].includes(k) ? "numeric" : null })]));
    modal(c ? `Edit ${c.label}` : "Add a card", h("div", {},
      h("p", { class: "muted small", text: "Saved encrypted. Only shown or copied when you tap, and forgotten again after a minute." }),
      h("div", { class: "row" }, h("div", { class: "grow" }, h("label", { for: "cv-label", text: "Nickname" }), label), h("div", {}, h("label", { for: "cv-brand", text: "Type" }), brand)),
      h("div", { class: "cv-form" }, FIELDS.map(([k, t]) => h("div", {}, h("label", { for: `cv-${k}`, text: t }), inputs[k])))),
      (close) => [
        c ? h("button", { type: "button", class: "danger", onclick: async () => {
          if (!confirm(`Delete ${c.label}? This can't be undone.`)) return;
          const { error } = await sb.from("hub_cards").delete().eq("id", c.id);
          if (error) return toast(niceError(error), "error");
          cardCache.delete(c.id); close(); reload();
        } }, "Delete") : null,
        h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", onclick: async (e) => {
          if (!label.value.trim()) return toast("Give the card a nickname", "error");
          const data = Object.fromEntries(FIELDS.map(([k]) => [k, k === "number" ? inputs[k].value.replace(/[\s-]/g, "") : inputs[k].value.trim()]).filter(([, x]) => x));
          e.target.disabled = true;
          const { error } = await sb.rpc("save_card", { p_id: c?.id || null, p_label: label.value.trim(), p_brand: brand.value, p_data: data });
          if (error) { e.target.disabled = false; return toast(niceError(error), "error"); }
          if (c) cardCache.delete(c.id);
          close(); toast("Card saved", "ok"); reload();
        } }, "Save")]);
  }

  root.replaceChildren(
    h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Codes & Cards" }), h("p", { class: "sub", text: "Everything you paste at checkout: card-presale codes, presale codes (with what you used them on) and your cards." }))),
    h("div", { class: "stack" },
      card("Card presale codes", quickBody(), "These also sit in the top bar on every page. Tap to copy.", "card presale codes"),
      card("Presale codes", trackerBody, "Paste the codes you get, then tap Mark used after you buy, with the show and how many tickets. Pasting a code you already used shows a red warning, so you don't try it twice.", "presale codes"),
      card("Cards", cardsBody(), "Card details are encrypted the same way as your saved site logins and only decrypted when you open them. The 💳 button in the top bar gets you every line from any page.", "cards")));
  paintList();
  arrange(root, "codes");
}
