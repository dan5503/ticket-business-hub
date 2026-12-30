// Notifications on this device (phone or computer) that arrive even when the hub is closed.
import { sb, h, toast } from "./common.js";

const can = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const device = () => (apple ? "iPhone or iPad" : /Android/.test(navigator.userAgent) ? "Android phone" : /Windows/.test(navigator.userAgent) ? "Windows computer" : /Mac/.test(navigator.userAgent) ? "Mac" : "This device");
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const reg = () => navigator.serviceWorker.register("sw.js");
const store = (sub) => { const j = sub.toJSON(); return sb.from("push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: device(), off_at: null }, { onConflict: "endpoint" }); };

export async function pushOn() { if (!can() || Notification.permission !== "granted") return false; const r = await navigator.serviceWorker.getRegistration(); return Boolean(r && (await r.pushManager.getSubscription())); }
async function turnOn() {
  if ((await Notification.requestPermission()) !== "granted") { toast("Notifications are blocked for the hub. Allow them in this browser's site settings, then try again.", "error"); return false; }
  const { data: key } = await sb.rpc("push_key"); if (!key) throw new Error("no key");
  await reg(); const r = await navigator.serviceWorker.ready;
  const sub = (await r.pushManager.getSubscription()) || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
  const { error } = await store(sub); if (error) throw error;
  await sb.rpc("push_test"); return true;
}
async function turnOff() { const r = await navigator.serviceWorker.getRegistration(), s = r && (await r.pushManager.getSubscription()); if (s) { await sb.from("push_subs").update({ off_at: new Date().toISOString() }).eq("endpoint", s.endpoint); await s.unsubscribe(); } }

// a line with the right button for this device
export function pushLine() {
  const el = h("div", { class: "push-line" });
  const paint = async () => {
    if (!can()) return el.replaceChildren(h("span", { text: apple ? "To get alerts on this iPhone: open the hub in Safari, tap Share, then Add to Home Screen. Open it from the new icon and turn alerts on there." : "This browser can't get alerts. Open the hub in Chrome." }));
    const on = await pushOn(), b = h("button", { type: "button", class: `small ${on ? "ghost" : "primary"}` }, on ? "Send a test" : "Turn on alerts");
    b.onclick = async () => { b.disabled = true; try { if (on) { await sb.rpc("push_test"); toast("Test sent. It should show up in a few seconds."); } else if (await turnOn()) toast("Alerts are on for this device. A test is on its way."); } catch (e) { console.error(e); toast("Couldn't turn alerts on. Try again.", "error"); } paint(); };
    el.replaceChildren(h("span", { text: on ? "Alerts are on for this device. \"You sold\" alerts are your own sales. \"Market\" alerts are other sellers, checked about once an hour." : "Get alerts on this device when a deal you're watching sells above your cost, even with the hub closed." }), b, on ? h("button", { type: "button", class: "small ghost", text: "Turn off", onclick: async () => { await turnOff(); paint(); } }) : "");
  };
  paint(); return el;
}
// keeps this device's sign-up fresh, and opens the right page when an alert is tapped
export async function startPush() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (e) => { if (/^[a-z0-9/-]+$/i.test(e.data?.go || "")) location.hash = `#${e.data.go}`; });
  try { if (await pushOn()) { await reg(); const r = await navigator.serviceWorker.ready; await store(await r.pushManager.getSubscription()); } } catch {}
}
