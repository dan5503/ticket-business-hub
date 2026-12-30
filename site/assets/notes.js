// Notes: write, format, search, file and restore private notes. Everything saves by itself.
// Note text is encrypted in the database and never kept on the device.
import { sb, h, toast, modal, copyText, niceError } from "./common.js";
import { loadPrefs, savePrefs } from "./layout.js";
import { toNodes, toText } from "./notes-format.js";

const call = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; };
const when = (t) => { const d = new Date(t), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }); };
const err = (e) => toast(niceError(e), "error");
const plain = (t) => t.replace(/^( *)- \[[ x]\] /gm, "$1").replace(/^( *)(#{1,2}|-) /gm, "$1").replace(/\*\*|~~|(?<!\\)\*/g, "").replace(/\\(.)/g, "$1");
let sort = "updated", folder = "", archived = false; // kept while the hub is open

export async function renderNotes(root, rest = []) {
  const prefs = await loadPrefs(), pins = new Set(prefs.vt_pins ||= []);
  let rows = (await call("notes_list", {})) || [], hits = null, q = "", qTimer, qSeq = 0;
  let cur = null; // the open note: { id, title, folder, seen, ... }
  let dirty = false, saving = null, timer = null, stuck = false, openSeq = 0;

  /* ---------- the list ---------- */
  const listEl = h("div", { class: "nt-items" }), chips = h("div", { class: "nt-chips" });
  const search = h("input", { type: "search", placeholder: "Search inside all notes…", "aria-label": "Search notes" });
  const runSearch = async () => { const my = ++qSeq; if (!q) { hits = null; return paintList(); } try { const r = await call("notes_list", { p_q: q }); if (my === qSeq) { hits = r || []; paintList(); } } catch (e) { err(e); } };
  search.oninput = () => { q = search.value.trim(); clearTimeout(qTimer); qTimer = setTimeout(runSearch, 250); };
  const sortSel = h("select", { "aria-label": "Sort notes", onchange: () => { sort = sortSel.value; paintList(); } }, [["updated", "Last edited"], ["created", "Newest"], ["title", "Title A–Z"]].map(([v, t]) => h("option", { value: v, text: t, selected: v === sort })));
  const folders = () => [...new Set(rows.filter((r) => !r.archived_at && r.folder).map((r) => r.folder))].sort((a, b) => a.localeCompare(b));

  function paintList() {
    const fs = folders(); if (folder && !fs.includes(folder)) folder = "";
    const chip = (label, on, go) => h("button", { type: "button", class: on ? "on" : "", "aria-pressed": String(on), onclick: () => { go(); paintList(); } }, label);
    chips.replaceChildren(chip("All", !folder && !archived, () => { folder = ""; archived = false; }), ...fs.map((f) => chip(`📁 ${f}`, folder === f && !archived, () => { folder = f; archived = false; })),
      rows.some((r) => r.archived_at) || archived ? chip("Archive", archived, () => { archived = true; folder = ""; }) : "");
    const cmp = { updated: (a, b) => b.updated_at.localeCompare(a.updated_at), created: (a, b) => b.created_at.localeCompare(a.created_at), title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) }[sort];
    const list = (hits || rows).filter((r) => Boolean(r.archived_at) === archived && (!folder || r.folder === folder)).sort((a, b) => pins.has(b.id) - pins.has(a.id) || cmp(a, b));
    listEl.replaceChildren(...(list.length ? list.map((r) => h("button", { type: "button", class: `nt-item ${cur?.id === r.id ? "on" : ""}`, onclick: () => open(r.id) },
      h("b", {}, pins.has(r.id) ? h("i", { class: "nt-pin", text: "★ " }) : "", r.title), h("span", { class: "nt-prev", text: plain(r.preview || "") || "No text yet" }),
      h("small", {}, when(r.updated_at), r.folder ? ` · ${r.folder}` : ""))) : [h("p", { class: "muted nt-none", text: q ? "Nothing matches that search." : archived ? "The archive is empty." : "No notes here yet." })]));
  }

  /* ---------- the editor ---------- */
  const title = h("input", { class: "nt-title", maxlength: "160", placeholder: "Title", "aria-label": "Note title" });
  const page = h("div", { class: "nt-page", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Note", "data-hint": "Start writing. Type - for a list, [] for a checklist, # for a heading.", spellcheck: "true" });
  const state = h("span", { class: "nt-state muted small", role: "status" }), words = h("span", { class: "muted small" }), folderSel = h("select", { "aria-label": "Folder" });
  const say = (t, bad) => { state.textContent = t; state.classList.toggle("neg", Boolean(bad)); };
  const hint = () => page.classList.toggle("blank", !page.textContent.trim() && !page.querySelector("li"));
  const count = () => { const n = (page.innerText.match(/\S+/g) || []).length; words.textContent = `${n.toLocaleString("en-US")} word${n === 1 ? "" : "s"}`; };

  function changed() { if (!cur || cur.archived_at) return; dirty = true; hint(); if (!stuck) say("Editing…"); clearTimeout(timer); timer = setTimeout(flush, 1000); }
  // saves what's on screen; waits for a save already on its way so nothing gets written out of order
  async function flush(opts = {}) {
    clearTimeout(timer);
    if (saving) await saving;
    if (!cur || !dirty || (stuck && !opts.force)) return !dirty;
    const n = cur, body = toText(page), t = title.value.trim() || plain(body).split("\n").find((l) => l.trim())?.trim().slice(0, 80) || "Untitled";
    if (!n.id && !body.trim() && !title.value.trim()) { dirty = false; return true; }
    dirty = false; say("Saving…");
    let ok = false;
    saving = (async () => {
      try {
        const r = await call("note_save", { p_id: n.id, p_title: t, p_body: body, p_folder: n.folder || null, p_seen: opts.force ? null : n.seen || null, p_snapshot: Boolean(opts.snapshot) });
        if (r.conflict) { dirty = true; stuck = true; conflict(); return; }
        const isNew = !n.id; n.id = r.id; n.seen = r.updated_at; ok = true; stuck = false;
        const row = { id: n.id, title: t, folder: n.folder || null, preview: body.slice(0, 160), archived_at: null, created_at: r.updated_at, updated_at: r.updated_at };
        if (isNew) rows.unshift(row); else rows = rows.map((x) => (x.id === n.id ? { ...x, ...row, created_at: x.created_at } : x));
        if (hits) hits = hits.map((x) => (x.id === n.id ? { ...x, title: t, updated_at: r.updated_at } : x));
        if (cur === n && !dirty) say("Saved ✓"); paintList(); if (cur === n) count();
      } catch (e) { dirty = true; if (cur === n) say(`Not saved: ${niceError(e)} Trying again…`, true); clearTimeout(timer); timer = setTimeout(flush, 8000); }
    })();
    await saving; saving = null; return ok;
  }
  function conflict() {
    say("Changed on another device", true);
    modal("This note was changed somewhere else", h("p", { text: "It was edited on another device or tab after you opened it here. Which version do you want? The other one stays in History if you keep yours." }), (close) => [
      h("button", { type: "button", onclick: () => { close(); dirty = false; stuck = false; load(cur.id); } }, "Use the other version"), h("span", { class: "spacer" }),
      h("button", { type: "button", class: "primary", onclick: () => { close(); flush({ force: true, snapshot: true }); } }, "Keep mine")]);
  }

  // moving away: never drop unsaved words
  async function leave() { if (!dirty && !saving) return true; await flush(); if (dirty) { if (stuck) conflict(); else toast("This note hasn't saved yet. Check your connection and try again.", "error"); return false; } return true; }
  async function open(id) { if (cur?.id === id && wrap.classList.contains("open")) return; if (await leave()) load(id); }
  async function load(id) {
    const my = ++openSeq;
    try { const n = await call("note_get", { p_id: id }); if (my !== openSeq) return; if (!n) return toast("That note is gone", "error"); show({ id: n.id, title: n.title, folder: n.folder || "", seen: n.updated_at, archived_at: n.archived_at }, n.body, n.fmt); } catch (e) { err(e); }
  }
  function show(n, body = "", fmt = "md") {
    cur = n; dirty = false; stuck = false; clearTimeout(timer);
    title.value = n.title || ""; page.replaceChildren(toNodes(body, fmt)); if (!body) page.replaceChildren(toNodes(""));
    title.disabled = Boolean(n.archived_at); page.setAttribute("contenteditable", String(!n.archived_at));
    paintFolders(); paintBar(); hint(); count(); say(n.archived_at ? "In the archive" : n.id ? `Edited ${when(n.seen)}` : "New note");
    wrap.classList.add("open"); empty.classList.add("hidden"); editor.classList.remove("hidden"); page.scrollTop = 0; paintList(); mark();
  }
  async function create() { if (!(await leave())) return; archived = false; show({ id: null, title: "", folder }); title.focus(); }
  // back to the list
  async function back() { if (!(await leave())) return; cur = null; wrap.classList.remove("open"); editor.classList.add("hidden"); empty.classList.remove("hidden"); paintList(); }

  // light up what you searched for and jump to the first one
  function mark() {
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.delete("note-hit"); if (!q) return;
    const found = [], want = q.toLowerCase(), it = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    while (it.nextNode() && found.length < 500) { const t = it.currentNode.data.toLowerCase(); for (let i = t.indexOf(want); i >= 0; i = t.indexOf(want, i + want.length)) { const r = new Range(); r.setStart(it.currentNode, i); r.setEnd(it.currentNode, i + want.length); found.push(r); } }
    if (!found.length) return;
    CSS.highlights.set("note-hit", new Highlight(...found)); found[0].startContainer.parentElement?.scrollIntoView({ block: "center" });
  }

  /* ---------- formatting ---------- */
  const cmd = (c, v) => { page.focus(); document.execCommand(c, false, v); };
  const here = (sel) => { const n = getSelection().anchorNode, e = n?.nodeType === 1 ? n : n?.parentElement; const x = e?.closest?.(sel); return x && page.contains(x) && x !== page ? x : null; };
  const block = (tag) => { if (here("ul,ol")) return; cmd("formatBlock", here(tag) ? "p" : tag); changed(); };
  const items = () => { const s = getSelection(); if (!s.rangeCount) return []; const all = [...page.querySelectorAll("li")].filter((x) => s.getRangeAt(0).intersectsNode(x)), one = here("li"); return s.isCollapsed ? (one ? [one] : []) : all; };
  function list(kind) {
    page.focus(); const l = here("ul,ol"), now = !l ? "" : l.tagName === "OL" ? "ol" : here("li")?.classList.contains("todo") ? "todo" : "ul", make = kind === "ol" ? "insertOrderedList" : "insertUnorderedList";
    if (now === kind) cmd(make); // same button again: back to normal text
    else {
      if (!l && here("h2,h3")) cmd("formatBlock", "p");
      if (!l || (now === "ol") !== (kind === "ol")) cmd(make);
      items().forEach((x) => { x.classList.toggle("todo", kind === "todo"); if (kind !== "todo") x.classList.remove("done"); });
    }
    changed();
  }
  const tool = (label, name, fn, cls = "") => h("button", { type: "button", class: `nt-tool ${cls}`, title: name, "aria-label": name, onmousedown: (e) => e.preventDefault(), onclick: fn }, label);
  const style = (c) => () => { cmd(c); changed(); };
  const tools = h("div", { class: "nt-tools", role: "toolbar", "aria-label": "Formatting" },
    tool("H1", "Heading", () => block("h2"), "b"), tool("H2", "Small heading", () => block("h3"), "b"), tool("B", "Bold (Ctrl+B)", style("bold"), "b"), tool("I", "Italic (Ctrl+I)", style("italic"), "i"), tool("S", "Strikethrough", style("strikeThrough"), "s"),
    tool("☑", "Checklist", () => list("todo")), tool("•", "Bullets", () => list("ul")), tool("1.", "Numbers", () => list("ol")), tool("↶", "Undo (Ctrl+Z)", style("undo")), tool("↷", "Redo", style("redo")));

  document.execCommand("defaultParagraphSeparator", false, "p");
  title.oninput = changed; page.addEventListener("input", changed);
  title.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); page.focus(); } };
  // pasting brings in the words, not the other site's fonts and colours
  page.addEventListener("paste", (e) => { e.preventDefault(); const t = e.clipboardData.getData("text/plain"); if (!t) return; const box = document.createElement("div"); box.append(toNodes(t.replace(/\n+$/, ""), "text")); const one = box.children.length === 1; document.execCommand(one ? "insertText" : "insertHTML", false, one ? t.trim() : box.innerHTML); });
  page.addEventListener("drop", (e) => e.preventDefault());
  page.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); return void flush(); }
    if (e.key === "Tab" && here("li")) { e.preventDefault(); cmd(e.shiftKey ? "outdent" : "indent"); return changed(); }
    if (e.key === "Enter" && !e.shiftKey && here("li.done")) return void setTimeout(() => { const li = here("li"); if (li && !li.textContent.trim()) li.classList.remove("done"); });
    if (e.key === " " && !mod) { // "- ", "1. ", "[] ", "# " at the start of a line
      const s = getSelection(), b = here("p,div"); if (!s.isCollapsed || !b || here("ul,ol")) return;
      const r = document.createRange(); r.selectNodeContents(b); r.setEnd(s.anchorNode, s.anchorOffset);
      const go = { "-": () => list("ul"), "*": () => list("ul"), "1.": () => list("ol"), "[]": () => list("todo"), "[ ]": () => list("todo"), "#": () => block("h2"), "##": () => block("h3") }[r.toString()];
      if (go) { e.preventDefault(); s.removeAllRanges(); s.addRange(r); document.execCommand("delete"); go(); }
    }
  });
  page.addEventListener("click", (e) => {
    const a = e.target.closest("a"); if (a) { e.preventDefault(); return void window.open(a.href, "_blank", "noopener,noreferrer"); }
    const li = e.target.closest("li"); if (li?.classList.contains("todo") && !cur?.archived_at && e.clientX < li.getBoundingClientRect().left) { li.classList.toggle("done"); changed(); }
  });

  /* ---------- folder, pin, history, archive ---------- */
  function paintFolders() {
    const fs = [...new Set([...folders(), cur?.folder].filter(Boolean))];
    folderSel.replaceChildren(h("option", { value: "", text: "No folder" }), ...fs.map((f) => h("option", { value: `f:${f}`, text: `📁 ${f}` })), h("option", { value: "new", text: "+ New folder…" }));
    folderSel.value = cur?.folder ? `f:${cur.folder}` : ""; folderSel.disabled = Boolean(cur?.archived_at);
  }
  const setFolder = (f) => { cur.folder = f; paintFolders(); changed(); };
  folderSel.onchange = () => {
    if (folderSel.value !== "new") return setFolder(folderSel.value.slice(2));
    paintFolders(); const name = h("input", { maxlength: "60", placeholder: "e.g. Presales", "aria-label": "Folder name" });
    modal("New folder", name, (close) => { const go = () => { if (!name.value.trim()) return; setFolder(name.value.trim()); close(); }; name.onkeydown = (e) => { if (e.key === "Enter") go(); }; return [h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Cancel"), h("button", { type: "button", class: "primary", onclick: go }, "Create")]; });
  };
  const words4 = () => page.innerText.replace(/\n{3,}/g, "\n\n").trim();
  function download() { const a = h("a", { href: URL.createObjectURL(new Blob([`${title.value}\n\n${words4()}\n`], { type: "text/plain" })), download: `${(title.value || "Note").replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Note"}.txt` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  async function history() {
    if (!cur?.id || !(await leave())) return; const n = cur; let vs; try { vs = await call("note_history", { p_id: n.id }); } catch (e) { return err(e); }
    const view = h("div", { class: "nt-old" }), pick = h("div", { class: "nt-vers" }); let sel = null;
    const close = modal("History", h("div", {}, vs.length ? "" : h("p", { class: "muted", text: "No earlier versions yet. A copy is kept as you edit, at most one every 10 minutes." }), pick, view), (x) => [h("button", { type: "button", onclick: x }, "Close"), h("span", { class: "spacer" }),
      vs.length ? h("button", { type: "button", class: "primary", onclick: async () => { if (!sel) return; close(); if (cur !== n) return; title.value = sel.title; page.replaceChildren(toNodes(sel.body, sel.fmt)); hint(); dirty = true; if (await flush({ snapshot: true })) toast("Restored. The version you had is in History too.", "ok"); } }, "Restore this version") : ""]);
    const choose = (v) => { sel = v; pick.replaceChildren(...vs.map((x) => h("button", { type: "button", class: `small ${x === v ? "on" : ""}`, onclick: () => choose(x) }, new Date(x.saved_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })))); view.replaceChildren(h("b", { text: v.title }), toNodes(v.body, v.fmt)); };
    if (vs.length) choose(vs[0]);
  }
  async function archive(on) {
    if (!(await leave())) return; if (!cur.id) return back(); const n = cur;
    try { await call("note_archive", { p_id: n.id, p_on: on }); } catch (e) { return err(e); }
    rows = rows.map((r) => (r.id === n.id ? { ...r, archived_at: on ? new Date().toISOString() : null } : r)); if (hits) hits = hits.map((r) => rows.find((x) => x.id === r.id) || r);
    toast(on ? "Moved to the archive" : "Back in your notes", "ok"); if (!on) archived = false; on ? back() : load(n.id);
  }
  const forever = () => { const n = cur; modal("Delete forever?", h("p", { text: `“${n.title}” and its history will be gone for good. This can't be undone.` }), (close) => [h("span", { class: "spacer" }), h("button", { type: "button", onclick: close }, "Keep it"),
    h("button", { type: "button", class: "danger", onclick: async () => { const { error } = await sb.from("hub_secrets").delete().eq("id", n.id); if (error) return err(error); close(); rows = rows.filter((r) => r.id !== n.id); if (hits) hits = hits.filter((r) => r.id !== n.id); toast("Deleted", "ok"); back(); } }, "Delete forever")]); };
  const bar = h("div", { class: "nt-actions" });
  function paintBar() {
    const b = (t, name, fn) => h("button", { type: "button", class: "small ghost", title: name, "aria-label": name, onclick: fn }, t); tools.classList.toggle("hidden", Boolean(cur?.archived_at));
    bar.replaceChildren(...(cur?.archived_at ? [b("Put back", "Put back in your notes", () => archive(false)), b("Delete forever", "Delete forever", forever)] : [
      b(pins.has(cur?.id) ? "★ Pinned" : "☆ Pin", "Keep at the top", async () => { if (!cur.id && !(await flush())) return; if (!cur.id) return toast("Write something first"); pins.has(cur.id) ? pins.delete(cur.id) : pins.add(cur.id); prefs.vt_pins = [...pins]; savePrefs(); paintBar(); paintList(); }),
      b("Copy", "Copy the whole note", () => copyText(words4(), "Note copied")), b("Download", "Download as a text file", download), b("History", "See and restore earlier versions", history), b("Archive", "Move to the archive", () => archive(true))]));
  }

  const editor = h("section", { class: "card nt-edit hidden" }, h("div", { class: "nt-top" }, h("button", { type: "button", class: "small ghost nt-back", onclick: back }, "‹ Notes"), folderSel, state, h("span", { class: "spacer" }), bar), title, tools, page, h("div", { class: "nt-foot" }, words));
  const empty = h("section", { class: "card empty nt-empty" }, h("h2", { text: "Pick a note, or start a new one" }), h("p", { class: "muted", text: "Everything saves by itself." }));
  const wrap = h("div", { class: "nt-wrap" }, h("aside", { class: "card nt-side" }, h("div", { class: "nt-find" }, search, h("button", { type: "button", class: "primary", onclick: create }, "+ Note")), chips, h("div", { class: "nt-sort muted small" }, "Sort", sortSel), listEl), empty, editor);
  root.replaceChildren(h("div", { class: "page-head nt-head" }, h("div", {}, h("h1", { text: "Notes" }), h("p", { class: "sub", text: "Private and encrypted. Saves as you type." }))), wrap);
  paintList();
  if (rows.some((r) => r.id === rest[0])) load(rest[0]);

  const hide = () => { if (document.visibilityState === "hidden") flush(); }, warn = (e) => { if (dirty || saving) { flush(); e.preventDefault(); } };
  document.addEventListener("visibilitychange", hide); addEventListener("beforeunload", warn);
  return () => { document.removeEventListener("visibilitychange", hide); removeEventListener("beforeunload", warn); window.CSS?.highlights?.delete("note-hit"); flush().then(() => { if (dirty) toast("Your last note change hasn't saved yet. Keep the hub open, it will keep trying.", "error"); }); };
}
