// Codes & Cards: card-presale unlock codes, a presale code tracker (so a used code is never tried twice),
// and an encrypted card vault with one-tap copy for checkout.
import { sb, h, fmtInt, toast, modal, niceError, copyText } from "./common.js";
import { arrange } from "./layout.js";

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
              reveal.replaceChildren(...FIELDS.filter(([k]) => v[k]).map(([k, t]) => h("div", { class: "cv-line" }, h("span", { class: "muted small", text: t }), h("span", { class: "num", text: v[k] }),
                h("button", { type: "button", class: "small ghost", onclick: () => copyText(v[k], `${t} copied`) }, "Copy"))));
              reveal.classList.remove("hidden"); e.target.textContent = "Hide";
              setTimeout(() => { reveal.classList.add("hidden"); reveal.replaceChildren(); e.target.textContent = "Show"; }, 60000);
            } catch (err) { toast(niceError(err), "error"); }
          } }, "Show"),
          h("button", { type: "button", class: "small ghost", onclick: () => editCard(c) }, "Edit")),
        h("div", { class: "cv-copy" }, copyField("number", "Number"), copyField("exp", "Exp"), copyField("cvv", "CVV"), copyField("name", "Name"), copyField("zip", "ZIP"), copyField("address", "Address")),
        reveal);
    };
    return h("div", {},
      cards.length ? h("div", { class: "cv-list" }, cards.map(row)) : h("p", { class: "muted", text: "No cards saved yet." }),
      h("button", { type: "button", class: "mt small", onclick: () => editCard(null) }, "+ Add a card"));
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
          const data = Object.fromEntries(FIELDS.map(([k]) => [k, inputs[k].value.trim()]).filter(([, x]) => x));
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
      card("Cards", cardsBody(), "Card details are encrypted the same way as your saved site logins and only decrypted when you tap Show or Copy.", "cards")));
  paintList();
  arrange(root, "codes");
}
