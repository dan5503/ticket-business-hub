// Logins & Notes: usernames, passwords and private notes. Everything is encrypted in the database;
// passwords and note text are only fetched when you tap, and forgotten after a minute.
import { sb, h, toast, modal, copyText, niceError } from "./common.js";
import { parseCsv } from "./csv.js";
import { parseLogins } from "./vault-parse.js";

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
  let q = "";
  const listEl = h("div", { class: "stack" });
  const search = h("input", { type: "search", class: "grow", placeholder: "Search site or username…", "aria-label": "Search logins and notes", oninput: () => { q = search.value.toLowerCase(); paint(); } });
  const err = (e) => toast(niceError(e), "error");

  function loginRow(x) {
    const pw = h("span", { class: "num vt-pw", text: x.has_password ? DOTS : "none saved" }); let timer;
    const show = h("button", { type: "button", class: "small ghost", onclick: async () => {
      if (show.textContent === "Hide") { pw.textContent = DOTS; show.textContent = "Show"; return; }
      try { pw.textContent = (await reveal(x.id)).password || "none saved"; show.textContent = "Hide"; clearTimeout(timer); timer = setTimeout(() => { pw.textContent = DOTS; show.textContent = "Show"; }, 30000); } catch (e) { err(e); }
    } }, "Show");
    return h("div", { class: "vt-row" },
      h("div", { class: "vt-user" }, h("span", { text: x.username || "No username" }), x.username ? h("button", { type: "button", class: "small", onclick: () => copyText(x.username, "Username copied") }, "Copy") : ""),
      h("div", { class: "vt-pass" }, pw, x.has_password ? [show, h("button", { type: "button", class: "small", onclick: async () => { try { copyText((await reveal(x.id)).password, "Password copied"); } catch (e) { err(e); } } }, "Copy")] : ""),
      h("button", { type: "button", class: "small ghost", "aria-label": `Edit ${x.title} ${x.username || ""}`, onclick: () => edit(x) }, "Edit"));
  }
  function noteRow(x) {
    const body = h("pre", { class: "vt-note hidden" });
    const b = h("button", { type: "button", class: "small", onclick: async () => {
      if (!body.classList.contains("hidden")) { body.classList.add("hidden"); body.textContent = ""; b.textContent = "Open"; return; }
      try { body.textContent = (await reveal(x.id)).note || "Empty note"; body.classList.remove("hidden"); b.textContent = "Close"; } catch (e) { err(e); }
    } }, "Open");
    return h("div", { class: "vt-n" }, h("div", { class: "row" }, h("b", { class: "grow", text: x.title }), b, h("button", { type: "button", class: "small ghost", onclick: () => edit(x) }, "Edit")), body);
  }
  function paint() {
    const hit = all.filter((x) => !q || [x.title, x.username, x.url].some((v) => (v || "").toLowerCase().includes(q)));
    const groups = new Map(); hit.filter((x) => x.kind === "login").forEach((x) => { const k = x.title.toLowerCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    const notes = hit.filter((x) => x.kind === "note");
    if (!all.length) return listEl.replaceChildren(h("section", { class: "card empty" }, h("h2", { text: "Bring in your logins" }), h("p", { text: "Open the User/Pass tab in your Google sheet, press Ctrl+A then Ctrl+C, and paste it here. You check the list before anything is saved." }), h("button", { type: "button", class: "primary", onclick: paste }, "Paste from my sheet")));
    listEl.replaceChildren(
      groups.size ? h("div", { class: "vt-grid" }, [...groups.values()].map((g) => { const url = g.find((x) => /^https?:/i.test(x.url || ""))?.url;
        return h("section", { class: "card vt-card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: g[0].title }), h("span", { class: "spacer" }), url ? h("a", { class: "btn small", href: url, target: "_blank", rel: "noopener noreferrer" }, "Open site") : ""), g.map(loginRow)); })) : "",
      notes.length ? h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Notes" })), notes.map(noteRow)) : "",
      !hit.length ? h("p", { class: "muted", text: "Nothing matches that search." }) : "");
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

  root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Logins & Notes" }), h("p", { class: "sub", text: "Encrypted. Passwords stay hidden until you tap Show or Copy." })), h("span", { class: "spacer" }),
    h("div", { class: "row" }, h("button", { type: "button", onclick: paste }, "Paste from my sheet"), h("button", { type: "button", onclick: () => edit(null, "note") }, "+ Note"), h("button", { type: "button", class: "primary", onclick: () => edit(null) }, "+ Login"))),
    all.length ? h("div", { class: "row" }, search) : "", listEl);
  paint();
}
