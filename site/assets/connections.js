// Connections: is everything the hub depends on still working? One line each, problems first. Opened from the gear menu.
import { sb, h, fmtInt, fmtDate } from "./common.js";

const STATE = { down: ["Not working", "bad"], paused: ["Paused", "warn"], wait: ["Nothing due yet", ""], up: ["Working", "good"] };
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`; };
const at = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
export const loadConnections = () => sb.rpc("connections").then((r) => { if (r.error) throw r.error; return r.data || []; });

function row(c, pcDown) {
  const held = pcDown && c.pc && c.s === "down", [label, tone] = held ? ["Waiting for Chrome", "warn"] : STATE[c.s] || STATE.down;
  const when = c.k === "storage" ? `${fmtInt(c.mb)} of ${fmtInt(c.of)} MB used` : c.day ? `updated ${fmtDate(c.day)}` : c.at ? `last worked ${ago(c.at)}` : "has never run";
  const extra = c.last && ["mine", "plt"].includes(c.k) ? `, last sale came in ${ago(c.last)}` : c.last && c.k === "sheet" ? `, last change ${ago(c.last)}` : "";
  return h("li", { class: `cx-row cx-${held ? "paused" : c.s}` }, h("i", { class: "cx-dot", "aria-hidden": "true" }),
    h("div", { class: "cx-main" }, h("b", { text: c.n }), h("span", { class: `pill ${tone}`, text: label }), h("small", { text: c.does }),
      c.s !== "up" && c.s !== "wait" && !held ? h("p", { text: `${c.until ? `Starts again ${at(c.until)}. ` : ""}${c.fix}` }) : "", c.note ? h("small", { text: `Last result: ${c.note}` }) : ""),
    h("span", { class: "cx-when", text: when + extra }),
    c.href && c.s !== "up" && c.s !== "wait" && !held ? h("a", { class: `btn small ${c.s === "down" ? "primary" : ""}`, href: c.href, ...(c.href.startsWith("#") ? {} : { target: "_blank", rel: "noopener noreferrer" }), text: `${c.btn}${c.href.startsWith("#") ? "" : " ↗"}` }) : h("span", {}));
}

export async function renderConnections(root) {
  const list = h("ul", { class: "cx-list" }), sum = h("p", { class: "sub" }), btn = h("button", { type: "button", class: "small", onclick: () => load() }, "Check again");
  const order = { down: 0, paused: 1, wait: 2, up: 3 };
  async function load() {
    btn.disabled = true;
    try {
      const all = await loadConnections(), pcDown = all.some((c) => c.k === "chrome" && c.s === "down"), bad = all.filter((c) => c.s === "down" && !(pcDown && c.pc)).length, held = pcDown ? all.filter((c) => c.pc && c.s === "down").length : 0, paused = all.filter((c) => c.s === "paused").length;
      sum.textContent = [bad ? `${bad} ${bad === 1 ? "needs" : "need"} a look.` : "Everything is working.", held ? `${held} more ${held === 1 ? "is" : "are"} waiting for Chrome.` : "", paused ? `${paused} paused.` : ""].filter(Boolean).join(" ");
      list.replaceChildren(...all.map((c, i) => [c, i]).sort((a, b) => order[a[0].s] - order[b[0].s] || a[1] - b[1]).map(([c]) => row(c, pcDown)));
    } catch { sum.textContent = "Couldn't check just now. Press Check again."; }
    btn.disabled = false;
  }
  root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Connections" }), sum), h("span", { class: "spacer" }), btn), h("section", { class: "card cx" }, list));
  await load();
  const t = setInterval(() => { if (!root.isConnected) return clearInterval(t); if (document.visibilityState === "visible") load(); }, 60000);
  return () => clearInterval(t);
}
