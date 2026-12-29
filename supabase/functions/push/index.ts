// push: sends the hub's queued notifications to your phone and computers. Only the database can call it (shared secret in the vault).
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

Deno.serve(async (req: Request) => {
  const secret = req.headers.get("x-cron-secret") || "";
  if (req.method !== "POST" || secret.length < 32) return new Response("no", { status: 401 });
  let { data: work, error } = await admin.rpc("push_work", { p_secret: secret });
  if (error) return new Response("no", { status: 401 });
  if (!work.keys) { // first run: make the keys here, so nobody ever sees the private one
    const k = webpush.generateVAPIDKeys();
    ({ data: work, error } = await admin.rpc("push_work", { p_secret: secret, p_pub: k.publicKey, p_priv: k.privateKey }));
    if (error) return new Response("keys", { status: 500 });
  }
  const ok = new Set<string>(), gone = new Set<string>(), notes: string[] = [], ids: number[] = [];
  for (const it of work.items) {
    const subs = work.subs.filter((s: { o: string }) => s.o === it.o); let sent = 0;
    for (const s of subs) {
      try {
        const d = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: it.title, body: it.body, go: it.go, tag: it.tag }),
          { TTL: 10800, urgency: "high", vapidDetails: { subject: "https://dan5503.github.io/ticket-business-hub/", publicKey: work.keys.pub, privateKey: work.keys.priv } });
        const r = await fetch(d.endpoint, { method: "POST", headers: d.headers as Record<string, string>, body: d.body, signal: AbortSignal.timeout(10000) });
        if (r.ok) { sent++; ok.add(s.endpoint); } else { if (r.status === 404 || r.status === 410) gone.add(s.endpoint); notes.push(`${r.status} ${(await r.text()).slice(0, 80)}`); }
      } catch (e) { notes.push(String((e as Error).message || e).slice(0, 80)); }
    }
    if (sent || !subs.length || subs.every((s: { endpoint: string }) => gone.has(s.endpoint))) ids.push(it.id); // otherwise it's tried again in 5 minutes
  }
  if (ids.length || ok.size || gone.size) await admin.rpc("push_done", { p_secret: secret, p_ids: ids, p_result: `${ok.size} device(s)${notes.length ? "; " + notes.join("; ") : ""}`, p_ok: [...ok], p_gone: [...gone] });
  return Response.json({ items: work.items.length, sent: ok.size, notes });
});
