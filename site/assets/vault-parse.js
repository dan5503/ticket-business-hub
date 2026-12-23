// Turns pasted spreadsheet cells into logins and cards. Pure functions: nothing here is sent or stored.
const kind = (v) => !v ? "" : /^https?:\/\/|^[\w-]+(\.[\w-]+)*\.(com|net|org|io|co|app|ca)(\/\S*)?$/i.test(v) ? "url" : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? "email" : /\s/.test(v) ? "words" : "tok";
const secretish = (v) => kind(v) === "tok" && v.length >= 5 && v.length <= 40 && /[\d\W_]/.test(v);
const host = (u) => { try { return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return u; } };

export function parseLogins(grid) {
  const g = grid.map((r) => r.map((c) => (c || "").trim())), at = (r, c) => g[r]?.[c] || "", used = new Set(), out = [], K = (r, c) => `${r},${c}`;
  const titleFor = (r, c) => {
    let url = "", gap = 0;
    for (let i = r - 1; i >= 0 && i >= r - 12; i--) {
      const v = at(i, c), k = kind(v);
      if (!v) { if (url || ++gap > 1) break; continue; }
      if (used.has(K(i, c)) || k === "email") continue;
      if (k === "url") { if (url) break; url = v; continue; }
      if (v.length > 80 || (secretish(v) && /\d/.test(v))) continue; // never use something that looks like a password as the name
      return { title: v.replace(/\s+/g, " ").replace(/[:\-\s]+$/, ""), url };
    }
    return { title: url ? host(url) : "", url };
  };
  const add = (r, c, pr, pc) => { used.add(K(r, c)); if (pr != null) used.add(K(pr, pc)); out.push({ r, c, username: at(r, c), password: pr == null ? "" : at(pr, pc) }); };
  g.forEach((row, r) => row.forEach((v, c) => {
    if (used.has(K(r, c))) return;
    const k = kind(v), right = at(r, c + 1), below = at(r + 1, c);
    if (k === "email") {
      if (kind(right) === "tok" && right.length >= 4) add(r, c, r, c + 1);
      else if (secretish(below)) add(r, c, r + 1, c);
      else add(r, c);
    } else if (k === "tok" && v.length >= 4 && v.length <= 40 && !/^\d+$/.test(v) && secretish(right) && !/^\d{1,2}\/\d{2,4}$/.test(right)) add(r, c, r, c + 1);
  }));
  const seen = new Set();
  return out.map((x) => { let t = titleFor(x.r, x.c); if (!t.title && x.c) t = titleFor(x.r, x.c - 1); const u = kind(at(x.r, x.c + 1)) === "url" ? at(x.r, x.c + 1) : t.url;
    return { title: t.title || (u ? host(u) : "Unnamed"), url: u ? (/^https?:/i.test(u) ? u : `https://${u}`) : "", username: x.username, password: x.password }; })
    .filter((x) => { const k = `${x.title}|${x.username}|${x.password}`.toLowerCase(); return seen.has(k) ? false : seen.add(k); });
}

export function brandOf(number) {
  return /^3[47]/.test(number) ? "Amex" : /^4/.test(number) ? "Visa" : /^(5[1-5]|2[2-7])/.test(number) ? "Mastercard" : /^6/.test(number) ? "Discover" : "Other";
}
const luhn = (n) => [...n].reverse().reduce((s, d, i) => { let x = +d; if (i % 2) { x *= 2; if (x > 9) x -= 9; } return s + x; }, 0) % 10 === 0;
export function parseCards(grid) {
  const out = [];
  for (const row of grid) {
    const cells = row.map((c) => (c || "").trim()), i = cells.findIndex((c) => /^[\d\s-]{13,23}$/.test(c) && /^\d{13,19}$/.test(c.replace(/\D/g, "")));
    if (i < 0) continue;
    const number = cells[i].replace(/\D/g, ""), rest = cells.slice(i + 1);
    const exp = rest.find((c) => /^\d{1,2}\s*[\/-]\s*\d{2,4}$/.test(c)) || "", cvv = rest.find((c) => /^\d{2,4}$/.test(c)) || "";
    const nick = rest.find((c) => /[a-z]/i.test(c)) || cells.slice(0, i).find((c) => /[a-z]/i.test(c)) || "";
    const m = exp.match(/^(\d{1,2})\D+(\d{2,4})$/);
    out.push({ label: nick, number, exp: m ? `${m[1].padStart(2, "0")}/${m[2].slice(-2)}` : "", cvv, brand: brandOf(number), ok: luhn(number), shortCvv: !!cvv && cvv.length < 3 });
  }
  return out;
}
