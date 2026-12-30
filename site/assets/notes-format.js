// Turns saved note text into page elements and back. Notes are stored as light markdown:
// "# " heading, "## " small heading, "- " bullet, "1. " number, "- [ ] " / "- [x] " checklist, **bold**, *italic*, ~~strike~~.
// Anything you typed that looks like one of those is escaped with a backslash, so it always comes back exactly as written.
const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const ESCAPED = /[\\*~#\-.[\]]/;

// ---------- text -> elements ----------
function addText(to, text) {
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g)) {
    if (m.index > last) to.append(text.slice(last, m.index));
    const a = el("a"); a.href = m[0]; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = m[0]; to.append(a); last = m.index + m[0].length;
  }
  if (last < text.length) to.append(text.slice(last));
}
function inline(to, src) {
  const on = { b: false, i: false, s: false }; let buf = "";
  const flush = () => { if (!buf) return; let t = to; for (const k of ["b", "i", "s"]) if (on[k]) { const e = el(k); t.append(e); t = e; } addText(t, buf); buf = ""; };
  for (let n = 0; n < src.length; n++) {
    const c = src[n], two = src.slice(n, n + 2);
    if (c === "\\" && ESCAPED.test(src[n + 1] || "")) { buf += src[++n]; continue; }
    if (two === "**") { flush(); on.b = !on.b; n++; } else if (two === "~~") { flush(); on.s = !on.s; n++; } else if (c === "*") { flush(); on.i = !on.i; } else buf += c;
  }
  flush(); if (!to.childNodes.length) to.append(el("br"));
}
export function toNodes(text, fmt = "md") {
  const out = document.createDocumentFragment(); let lists = [];
  for (const line of String(text || "").replace(/\r\n?/g, "\n").split("\n")) {
    if (fmt !== "md") { const p = el("p"); if (line) addText(p, line); else p.append(el("br")); out.append(p); continue; }
    const li = line.match(/^( *)(?:- \[( |x)\] |(- )|\d+\. )(.*)$/);
    if (li) {
      const depth = Math.min(Math.floor(li[1].length / 2), lists.length), kind = li[2] || li[3] ? "ul" : "ol";
      lists = lists.slice(0, depth + 1);
      let cur = lists[depth];
      if (!cur || cur.kind !== kind) { cur = { kind, el: el(kind) }; (depth ? lists[depth - 1].el.lastElementChild : out).append(cur.el); lists[depth] = cur; }
      const item = el("li", li[2] ? `todo${li[2] === "x" ? " done" : ""}` : ""); inline(item, li[4]); cur.el.append(item); continue;
    }
    lists = [];
    const hd = line.match(/^(#{1,2}) (.*)$/), p = el(hd ? (hd[1].length === 1 ? "h2" : "h3") : "p"); inline(p, hd ? hd[2] : line); out.append(p);
  }
  return out;
}

// ---------- elements -> text ----------
const LISTS = /^(UL|OL)$/, BLOCKS = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|SECTION|ARTICLE|TABLE|TBODY|TR)$/;
function runs(node, st, out) {
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { const t = n.data.replace(/\u200b/g, "").replace(/\u00a0/g, " ").replace(/\n/g, " "); if (t) out.push({ t, ...st }); continue; }
    if (n.nodeType !== 1 || LISTS.test(n.tagName)) continue;
    if (n.tagName === "BR") { out.push({ br: true }); continue; }
    const w = n.style?.fontWeight;
    runs(n, { b: st.b || /^(B|STRONG)$/.test(n.tagName) || w === "bold" || Number(w) >= 600, i: st.i || /^(I|EM)$/.test(n.tagName) || n.style?.fontStyle === "italic", s: st.s || /^(S|STRIKE|DEL)$/.test(n.tagName) }, out);
  }
  return out;
}
function lines(list) {
  if (list.length && list[list.length - 1].br) list = list.slice(0, -1); // the browser keeps one empty break at the end of a line
  const out = [""], at = { b: false, i: false, s: false }, mark = { b: "**", i: "*", s: "~~" };
  const to = (st) => { for (const k of ["b", "i", "s"]) if (at[k] !== Boolean(st[k])) { out[out.length - 1] += mark[k]; at[k] = !at[k]; } };
  for (const r of list) { if (r.br) { to({}); out.push(""); } else { to(r); out[out.length - 1] += r.t.replace(/[\\*~]/g, "\\$&"); } }
  to({}); return out;
}
const guard = (l) => l.replace(/^( *)(#{1,2} |- )/, (_, a, b) => `${a}\\${b}`).replace(/^( *\d+)(\. )/, "$1\\$2");
function listText(list, depth, out) {
  let n = 0;
  for (const c of list.children) {
    if (LISTS.test(c.tagName)) { listText(c, depth + 1, out); continue; }
    const mark = c.classList.contains("todo") ? `- [${c.classList.contains("done") ? "x" : " "}] ` : list.tagName === "OL" ? `${++n}. ` : "- ";
    out.push("  ".repeat(depth) + mark + lines(runs(c, {}, [])).join(" "));
    c.querySelectorAll("ul,ol").forEach((x) => { if (x.parentElement.closest("li") === c) listText(x, depth + 1, out); });
  }
}
export function toText(root) {
  const out = []; let loose = [];
  const done = () => { if (loose.length) { out.push(...lines(loose).map(guard)); loose = []; } };
  const walk = (parent) => {
    for (const n of parent.childNodes) {
      if (n.nodeType === 1 && BLOCKS.test(n.tagName)) {
        done();
        if (LISTS.test(n.tagName)) listText(n, 0, out);
        else if ([...n.children].some((c) => BLOCKS.test(c.tagName))) { walk(n); done(); }
        else if (/^H[1-6]$/.test(n.tagName)) out.push((Number(n.tagName[1]) <= 2 ? "# " : "## ") + lines(runs(n, {}, [])).join(" "));
        else out.push(...lines(runs(n, {}, [])).map(guard));
      } else { const box = document.createElement("span"); box.append(n.cloneNode(true)); runs(box, {}, loose); }
    }
  };
  walk(root); done();
  return out.join("\n").replace(/\n+$/, "");
}
