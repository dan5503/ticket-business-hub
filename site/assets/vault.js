// Logins & Notes: usernames, passwords and private notes. Everything is encrypted in the database;
// passwords and note text are only fetched when you tap, and forgotten after a minute.
import { sb, h, toast, modal, copyText, niceError } from "./common.js";
import { parseCsv } from "./csv.js";
import { parseLogins } from "./vault-parse.js";
import { loadPrefs, savePrefs } from "./layout.js";

let tab = "login"; // which list is showing: login or note

const cache = new Map();
async function reveal(id) {
  if (cache.has(id)) return cache.get(id);
  const { data, error } = await sb.rpc("secret_reveal", { p_id: id });
  if (error) throw error;
  cache.set(id, data || {}); setTimeout(() => cache.delete(id), 60000);
  return data || {};
}
const save = (rows) => sb.rpc("secrets_save", { p_rows: rows });
const DOTS = "••••••••";

export async function renderVault(root) {
  const { data, error } = await sb.rpc("secrets_list");
  if (error) throw error;
  const all = data || [], reload = () => renderVault(root);
  const prefs = await loadPrefs(), pins = new Set(prefs.vt_pins ||= []);
  let q = "";
  const listEl = h("div", {}), tabsEl = h("div", { class: "vt-tabs" });
  const search = h("input", { type: "search", class: "vt-search", placeholder: "Search…", "aria-label": "Search logins and notes", oninput: () => { q = search.value.toLowerCase(); paint(); } });
  const err = (e) => toast(niceError(e), "error");
  const byPin = (a, b) => pins.has(b.id) - pins.has(a.id) || a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
  const star = (x) => h("button", { type: "button", class: `vt-star ${pins.has(x.id) ? "on" : ""}`, title: pins.has(x.id) ? "Unpin" : "Keep at the top", "aria-label": `${pins.has(x.id) ? "Unpin" : "Pin"} ${x.title}`, "aria-pressed": String(pins.has(x.id)),
    onclick: () => { pins.has(x.id) ? pins.delete(x.id) : pins.add(x.id); prefs.vt_pins = [...pins]; savePrefs(); paint(); } }, pins.has(x.id) ? "★" : "☆");
  const pencil = (x) => h("button", { type: "button", class: "vt-ic", title: "Edit", "aria-label": `Edit ${x.title} ${x.username || ""}`, onclick: () => edit(x) }, "✎");

  // one line per login: tap the username or the password to copy it
  function loginRow(x) {
    const pw = h("span", { class: "num", text: DOTS }); let timer;
    const hide = () => { pw.textContent = DOTS; eye.textContent = "Show"; };
    const eye = h("button", { type: "button", class: "vt-eye", "aria-label": `Show or hide the password for ${x.title}`, onclick: async () => {
      if (eye.textContent === "Hide") return hide();
      try { pw.textContent = (await reveal(x.id)).password || "none"; eye.textContent = "Hide"; clearTimeout(timer); timer = setTimeout(hide, 30000); } catch (e) { err(e); }
    } }, "Show");
    const url = /^https?:/i.test(x.url || "") ? x.url : "";
    return h("div", { class: "vt-line" }, star(x),
      h("div", { class: "vt-name" }, url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer", title: "Open site" }, x.title, h("i", { text: " ↗" })) : h("span", { text: x.title })),
      x.username ? h("button", { type: "button", class: "vt-copy vt-u", title: "Copy username", onclick: () => copyText(x.username, "Username copied") }, h("span", { text: x.username })) : h("span", { class: "vt-u muted", text: "no username" }),
      x.has_password ? h("div", { class: "vt-p" }, h("button", { type: "button", class: "vt-copy", title: "Copy password", "aria-label": `Copy the password for ${x.title}`, onclick: async () => { try { copyText((await reveal(x.id)).password, "Password copied"); } catch (e) { err(e); } } }, pw), eye) : h("span", { class: "vt-p muted", text: "no password" }),
      pencil(x));
  }
  function noteRow(x) {
    const body = h("pre", { class: "vt-note hidden" });
    const open = h("button", { type: "button", class: "vt-ntitle", "aria-expanded": "false", onclick: async () => {
      if (!body.classList.contains("hidden")) { body.classList.add("hidden"); body.textContent = ""; open.setAttribute("aria-expanded", "false"); return; }
      try { body.textContent = (await reveal(x.id)).note || "Empty note"; body.classList.remove("hidden"); open.setAttribute("aria-expanded", "true"); } catch (e) { err(e); }
    } }, h("span", { text: x.title }), h("small", { class: "muted", text: new Date(x.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) }));
    return h("div", { class: "vt-nwrap" }, h("div", { class: "vt-line vt-nline" }, star(x), open, pencil(x)), body);
  }
  function paint() {
    const hits = (k) => all.filter((x) => x.kind === k && (!q || [x.title, x.username, x.url].some((v) => (v || "").toLowerCase().includes(q)))).sort(byPin);
    const list = hits(tab);
    tabsEl.replaceChildren(...[["login", "Logins"], ["note", "Notes"]].map(([k, t]) => h("button", { type: "button", class: k === tab ? "on" : "", "aria-pressed": String(k === tab), onclick: () => { tab = k; paint(); } }, `${t} ${hits(k).length}`)));
    addBtn.textContent = tab === "note" ? "+ Note" : "+ Login";
    pasteBtn.classList.toggle("hidden", tab === "note");
    listEl.replaceChildren(list.length ? h("section", { class: "card vt-list" }, list.map(tab === "note" ? noteRow : loginRow))
      : q ? h("p", { class: "muted", text: "Nothing matches that search." })
      : tab === "note" ? h("section", { class: "card empty" }, h("h2", { text: "No notes yet" }), h("button", { type: "button", class: "primary", onclick: () => edit(null, "note") }, "Write a note"))
      : h("section", { class: "card empty" }, h("h2", { text: "Bring in your logins" }), h("p", { text: "Copy the User/Pass tab in your Google sheet (Ctrl+A, Ctrl+C) and paste it here. You check the list before anything is saved." }), h("button", { type: "button", class: "primary", onclick: paste }, "Paste from my sheet")));
  }

  async function edit(x, kind = x?.kind || "login") {
    let v = {}; if (x) { try { v = await reveal(x.id); } catch (e) { return err(e); } }
    const isNote = kind === "note", f = {
      title: h("input", { id: "vt-title", value: x?.title || "", maxlength: "160", placeholder: isNote ? "What is this note about?" : "e.g. Discord" }), url: h("input", { id: "vt-url", value: x?.url || "", maxlength: "500", placeholder: "https://" }),
      username: h("input", { id: "vt-user", value: x?.username || "", autocomplete: "off" }), password: h("input", { id: "vt-pass", value: v.password || "", type: "password", autocomplete: "new-password" }), note: h("textarea", { id: "vt-note", rows: isNote ? "10" : "2" }) };
    f.note.value = v.note || "";
    const eye = h("button", { type: "button", class: "small ghost", onclick: () => { const p = f.password.type === "password"; f.password.type = p ? "text" : "password"; eye.textContent = p ? "Hide" : "Show"; } }, "Show");
    const line = (id, t, el) => h("div", {}, h("label", { for: id, text: t }), el);
    modal(x ? `Edit ${x.title}` : isNote ? "New note" : "Add a login", h("div", {}, line("vt-title", isNote ? "Title" : "Site or app", f.title),
      isNote ? "" : [line("vt-url", "Web address (optional)", f.url), line("vt-user", "Username or email", f.username), line("vt-pass", "Password", h("div", { class: "row" }, h("div", { class: "grow" }, f.password), eye))], line("vt-note", isNote ? "Note" : "Extra note (optional)", f.note)),
      (close) => [x ? h("button", { type: "button", class: "danger", onclick: async () => { if (!confirm(`Delete ${x.title}? This can't be undone.`)) return; const { error: e } = await sb.from("hub_secrets").delete().eq("id", x.id); if (e) return err(e); cache.delete(x.id); close(); reload(); } }, "Delete") : "",
        h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
        h("button", { type: "button", class: "primary", onclick: async (ev) => {
          const url = f.url.value.trim(); if (!f.title.value.trim()) return toast("Give it a name", "error"); if (url && !/^https?:\/\/.+/i.test(url)) return toast("The web address must start with https://", "error");
          ev.target.disabled = true;
          const { error: e } = await save([{ id: x?.id || "", kind, title: f.title.value.trim(), url, username: f.username.value.trim(), password: f.password.value, note: f.note.value }]);
          if (e) { ev.target.disabled = false; return err(e); }
          if (x) cache.delete(x.id); close(); toast("Saved", "ok"); reload();
        } }, "Save")]);
  }

  // paste a whole sheet tab, check the list, save
  function paste() {
    const box = h("textarea", { id: "vt-paste", rows: "4", spellcheck: "false", autocomplete: "off", placeholder: "Open the User/Pass tab, press Ctrl+A then Ctrl+C, click here and press Ctrl+V" });
    const out = h("div", { class: "vp-found" }), keep = h("input", { type: "checkbox", checked: true }); let list = [], shown = false;
    const draw = () => out.replaceChildren(box.value.trim() ? h("div", {},
      h("div", { class: "row" }, h("b", { class: "grow", text: `${list.length} login${list.length === 1 ? "" : "s"} found. Fix a name or untick any you don't want.` }), h("button", { type: "button", class: "small ghost", onclick: () => { shown = !shown; draw(); } }, shown ? "Hide passwords" : "Show passwords")),
      h("div", { class: "vp-list" }, list.map((x) => h("div", { class: "vp-row" }, h("input", { type: "checkbox", checked: !x.skip, "aria-label": `Save ${x.title}`, onchange: (e) => (x.skip = !e.target.checked) }),
        h("input", { value: x.title, "aria-label": "Site or app", oninput: (e) => (x.title = e.target.value) }), h("span", { class: "vp-u", text: x.username }), h("span", { class: "num vp-p", text: !x.password ? "no password" : shown ? x.password : DOTS })))),
      h("label", { class: "check" }, keep, "Also save the whole tab as one private note, so nothing gets lost")) : "");
    box.oninput = () => { list = parseLogins(parseCsv(box.value)); draw(); };
    modal("Paste logins from a sheet", h("div", {}, box, out), (close) => [h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"),
      h("button", { type: "button", class: "primary", onclick: async (ev) => {
        const go = list.filter((x) => !x.skip); if (!box.value.trim() || (!go.length && !keep.checked)) return toast("Paste your sheet first", "error");
        ev.target.disabled = true;
        const key = (t, u) => `${t}|${u}`.toLowerCase().trim(), rows = [], usedIds = new Set();
        try {
          for (const x of go) {
            const title = x.title.trim() || "Unnamed", old = all.find((o) => o.kind === "login" && !usedIds.has(o.id) && key(o.title, o.username) === key(title, x.username)); if (old) usedIds.add(old.id);
            const had = old ? await reveal(old.id) : {};
            rows.push({ id: old?.id || "", kind: "login", title, url: x.url || old?.url || "", username: x.username, password: x.password || had.password || "", note: had.note || "" });
          }
        } catch (e) { ev.target.disabled = false; return err(e); }
        if (keep.checked) rows.push({ kind: "note", title: `Sheet copy, ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`, note: parseCsv(box.value).map((r) => r.map((c) => c.trim()).filter(Boolean).join("   ")).join("\n") });
        const { error: e } = await save(rows);
        if (e) { ev.target.disabled = false; return err(e); }
        cache.clear(); box.value = ""; close(); toast(`${go.length} login${go.length === 1 ? "" : "s"} saved`, "ok"); reload();
      } }, "Save")]);
  }

  const addBtn = h("button", { type: "button", class: "primary", onclick: () => edit(null, tab) }), pasteBtn = h("button", { type: "button", class: "ghost", onclick: paste }, "Paste from my sheet");
  root.replaceChildren(h("div", { class: "vt-page" }, h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Logins & Notes" }), h("p", { class: "sub", text: "Tap a username or password to copy it." }))),
    h("div", { class: "vt-bar" }, tabsEl, search, pasteBtn, addBtn), listEl));
  paint();
}
