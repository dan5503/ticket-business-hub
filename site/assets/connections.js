// Connections: every website the hub takes data from, whether it is connected, and a link to reconnect it. Opened from the gear menu.
import { sb, h, fmtInt, fmtDate } from "./common.js";

const STATE = { down: ["Not connected", "bad"], paused: ["Resting", "warn"], wait: ["Nothing due yet", ""], manual: ["Saves when you open it", ""], up: ["Connected", "good"] };
const GROUPS = [["login", "Websites you sign in to"], ["open", "Websites with no sign-in"], ["hub", "Behind the scenes"]];
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`; };
const at = (iso) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
const hasExt = () => Boolean(document.documentElement.dataset.hubExtension), checkSites = () => window.postMessage({ type: "hub-site-check" }, location.origin);
export const loadConnections = () => sb.rpc("connections").then((r) => { if (r.error) throw r.error; return r.data || []; });
const waiting = new Map(); // k -> when Reconnect was pressed

function row(c, pcDown, again) {
  const held = pcDown && c.pc && c.s === "down", broken = !held && (c.s === "down" || (c.s === "paused" && !c.until)), trying = broken && waiting.has(c.k);
  const [label, tone] = trying ? ["Waiting for you to sign in…", "warn"] : held ? ["Waiting for Chrome", "warn"] : c.lab ? [c.lab, "bad"] : c.g === "hub" && c.s === "down" ? ["Not working", "bad"] : c.g === "hub" && c.s === "up" ? ["Working", "good"] : STATE[c.s] || STATE.down;
  const when = c.k === "storage" ? `${fmtInt(c.mb)} of ${fmtInt(c.of)} MB used` : c.day ? `data from ${fmtDate(c.day)}` : c.at ? `${c.s === "manual" ? "last saved" : "last worked"} ${ago(c.at)}` : "";
  const extra = c.last && ["mine", "plt"].includes(c.k) ? `, last sale ${ago(c.last)}` : c.last && c.k === "sheet" ? `, last change ${ago(c.last)}` : c.last && c.k === "portal" ? `, last copy ${ago(c.last)}` : "";
  return h("li", { class: `cx-row cx-${broken ? "down" : held ? "paused" : c.s}` }, h("i", { class: "cx-dot", "aria-hidden": "true" }),
    h("div", { class: "cx-main" }, h("b", { text: c.n }), h("span", { class: `pill ${tone}`, text: label }), c.site ? h("span", { class: "cx-site", text: c.site }) : "", h("small", { text: c.does }),
      broken || c.s === "paused" ? h("p", { text: trying ? "Sign in on the tab that opened, then come back here. This turns green by itself." : `${c.until ? `Starts again ${at(c.until)}. ` : ""}${c.fix}` }) : "", c.note ? h("small", { text: `Last result: ${c.note}` }) : ""),
    h("span", { class: "cx-when", text: when + extra }),
    c.href ? h("a", { class: `btn small ${broken ? "primary" : "ghost"}`, href: c.href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${broken && c.g === "login" ? "Reconnect" : "Open"} ${c.n}`, onclick: () => { if (broken && c.pc) { waiting.set(c.k, Date.now()); again(); } }, text: broken && c.g === "login" ? "Reconnect ↗" : "Open ↗" }) : h("span", {}));
}

export async function renderConnections(root) {
  const box = h("div", {}), sum = h("p", { class: "sub" }), btn = h("button", { type: "button", class: "small", onclick: async () => { btn.disabled = true; btn.textContent = "Checking…"; checkSites(); await new Promise((r) => setTimeout(r, hasExt() ? 7000 : 300)); await load(); btn.disabled = false; btn.textContent = "Check all now"; } }, "Check all now");
  const order = { down: 0, paused: 1, wait: 2, up: 2, manual: 3 };
  let fast = null;
  // after Reconnect: ask the extension to look again every 10 seconds, for up to 4 minutes
  function again() {
    if (fast) return;
    fast = setInterval(async () => { for (const [k, t] of waiting) if (Date.now() - t > 4 * 60000) waiting.delete(k); if (!waiting.size || !root.isConnected) { clearInterval(fast); fast = null; } else checkSites(); await load(); }, 10000);
    setTimeout(load, 50);
  }
  async function load() {
    try {
      const all = await loadConnections(), pcDown = all.some((c) => c.k === "chrome" && c.s === "down"), sites = all.filter((c) => c.g !== "hub" && c.s !== "manual");
      all.forEach((c) => c.s === "up" && waiting.delete(c.k));
      const ok = sites.filter((c) => c.s === "up").length, bad = sites.filter((c) => !(pcDown && c.pc) && (c.s === "down" || (c.s === "paused" && !c.until))), rest = sites.filter((c) => c.s === "paused" && c.until).length;
      sum.textContent = [`${ok} of ${sites.length} connected.`, pcDown ? "Chrome on your computer isn't answering, so most of these are waiting for it." : "", bad.length ? `Reconnect: ${bad.map((c) => c.n).join(", ")}.` : "", rest ? `${rest} resting, back by ${rest === 1 ? "itself" : "themselves"}.` : ""].filter(Boolean).join(" ");
      box.replaceChildren(!hasExt() && bad.some((c) => c.pc) ? h("p", { class: "cx-tip", text: "Reconnecting has to be done in Chrome on your computer, where the extension runs. Signing in on your phone won't reach it." }) : "",
        ...GROUPS.map(([g, title]) => h("section", { class: "card cx" }, h("h2", { text: title }), h("ul", { class: "cx-list" }, all.filter((c) => c.g === g).map((c, i) => [c, i]).sort((a, b) => order[a[0].s] - order[b[0].s] || a[1] - b[1]).map(([c]) => row(c, pcDown, again))),
          g === "open" ? h("p", { class: "muted small", text: "StubHub, SeatGeek and AXS numbers come through Lion Checker, DataIQ and TicketMetric, so they have nothing of their own to connect." }) : "")));
    } catch { sum.textContent = "Couldn't check just now. Press Check all now."; }
  }
  root.replaceChildren(h("div", { class: "page-head" }, h("div", {}, h("h1", { text: "Connections" }), sum), h("span", { class: "spacer" }), btn), box);
  await load(); if (waiting.size) again();
  const t = setInterval(() => { if (!root.isConnected) return clearInterval(t); if (document.visibilityState === "visible" && !fast) load(); }, 60000);
  return () => { clearInterval(t); clearInterval(fast); fast = null; };
}
