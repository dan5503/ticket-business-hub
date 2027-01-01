// ALLPWST Discord Data: sends sales to your Business Hub.
// The sync key below can ONLY add sales to your hub. It cannot read your data or logins.
// You can revoke it any time on the hub's Discord Sales page.
const HUB_URL = 'https://dan5503.github.io/ticket-business-hub/';
const SB_URL = 'https://jhbhkjomjjbldlofuigt.supabase.co';
const SB_KEY = 'sb_publishable_gI0HfDMHu4JkdoO0w_dKbw_N5tz1hOC';
const SYNC_KEY = '__SYNC_KEY__'; // private: keep this extension to yourself

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.url || !tab.url.startsWith('https://discord.com/channels/')) {
    sheetSync(true).catch(() => {});
    chrome.tabs.create({ url: HUB_URL + 'app.html#inventory' });
    return;
  }
  try { await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }); }
  catch (e) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    setTimeout(() => chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => {}), 300);
  }
});

async function rpc(fn, body) {
  const r = await fetch(SB_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_key: SYNC_KEY, ...body })
  });
  const text = await r.text();
  if (!r.ok) { let m = text; try { m = JSON.parse(text).message || text; } catch (e) {} throw new Error('Hub: ' + m.slice(0, 200)); }
  return text ? JSON.parse(text) : null;
}

/* ---------- inventory Google Sheet ----------
   Chrome is already signed in to the Google account that can see the sheet, so the extension downloads it
   (no sharing changes, no admin needed) and hands the CSV to the hub. Runs every 30 minutes while Chrome is open. */
async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function pushToHub(body) {
  const r = await fetch(SB_URL + '/functions/v1/sheet-sync', {
    method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'push', key: SYNC_KEY, ...body })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('Hub error ' + r.status));
  return d;
}
async function downloadSheet(exportUrl) {
  // try each signed-in Google account until one can see the sheet
  let last = '';
  for (const au of ['', '0', '1', '2', '3', '4', '5']) {
    const url = exportUrl + (au === '' ? '' : (exportUrl.includes('?') ? '&' : '?') + 'authuser=' + au);
    try {
      const r = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
      const type = r.headers.get('content-type') || '';
      if (r.ok && !type.includes('text/html')) return await r.text();
      last = r.status === 403 ? 'blocked' : (type.includes('text/html') ? 'signin' : 'http ' + r.status);
    } catch (e) { last = e.message; }
  }
  if (last === 'blocked') throw new Error('Google blocked the download. The sheet owner may have turned off downloading for viewers.');
  throw new Error("Couldn't open the sheet. Make sure Chrome is signed in to the Google account that can see it (" + last + ').');
}
let sheetBusy = false;
async function sheetSync(force = false) {
  if (sheetBusy) return { busy: true };
  sheetBusy = true;
  try {
    const t = await rpc('sheet_target_with_key', {});
    const target = Array.isArray(t) ? t[0] : t;
    if (!target || !target.export_url) return { skipped: 'No Google Sheet connected in the hub' };
    let csv;
    try { csv = await downloadSheet(target.export_url); }
    catch (e) { await pushToHub({ error: e.message }).catch(() => {}); throw e; }
    const hash = await sha(csv);
    const { sheetHash } = await chrome.storage.local.get('sheetHash');
    if (!force && hash === sheetHash) { await pushToHub({ unchanged: true }).catch(() => {}); return { changed: false }; }
    const res = await pushToHub({ csv });
    await chrome.storage.local.set({ sheetHash: hash, sheetSyncedAt: Date.now() });
    return res;
  } finally { sheetBusy = false; }
}
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sheet') sheetSync().catch(() => {}); });
const schedule = () => chrome.alarms.create('sheet', { delayInMinutes: 1, periodInMinutes: 30 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);

const handlers = {
  async sheetSync() { return { result: await sheetSync(true) }; },
  // book 'plt' = company channel (#plt-sales), kept completely separate from your own sales
  async send({ rows, book }) { const res = await rpc(book === 'plt' ? 'ingest_plt_with_key' : 'ingest_sales_with_key', { p_sales: rows }); return { result: res }; },
  async existing({ ids, book }) { if (!ids.length) return { ids: [] }; const d = await rpc(book === 'plt' ? 'existing_plt_with_key' : 'existing_sales_with_key', { p_ids: ids }); return { ids: d || [] }; },
  async status() { return { result: await rpc('sync_status_with_key', {}) }; },
  async openHub() { chrome.tabs.create({ url: HUB_URL + 'app.html#dashboard' }); return {}; }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg.type];
  if (!h) return;
  h(msg).then(r => reply({ ok: true, ...r })).catch(e => reply({ ok: false, error: e.message }));
  return true;
});


/* ---------- Lion Checker drops ----------
   Uses your own Lion Checker login in this Chrome (read-only): follow the restock feed live, send every item to the hub,
   then check Vivid Seats for the few the hub flags as possible buys (a drop is only a buy if Vivid isn't already cheaper). */
const LC = 'https://lionchecker.primelioninc.com';
let lcMetaMem = null, lcMetaAt = 0;
const vividCache = new Map(); // productionId -> { at, tickets }

async function lcJson(path) {
  const r = await fetch(LC + path, { credentials: 'include', cache: 'no-store', redirect: 'manual' });
  if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403 || r.status === 302) throw new Error('signin');
  if (!r.ok) throw new Error('Lion Checker http ' + r.status);
  return r.json();
}
// event details (Ticketmaster, SeatGeek and AXS each have their own list)
let lcMetaP = null;
function lcMeta(force) {
  if (lcMetaMem && !force) { if (Date.now() - lcMetaAt > 10 * 60e3) lcMeta(true).catch(() => {}); return lcMetaMem; } // refresh behind the scenes, never make a drop wait
  return (lcMetaP ||= lcMetaLoad().finally(() => { lcMetaP = null; }));
}
async function lcMetaLoad() {
  const m = {};
  const lists = await Promise.allSettled(['/api/state?include=meta', '/api/sg/meta', '/api/axs/meta'].map(lcJson));
  if (lists.every((l) => l.status === 'rejected')) throw lists[0].reason;
  for (const l of lists) {
    if (l.status !== 'fulfilled') continue;
    const c = l.value.cols || [];
    for (const row of l.value.events || []) {
      const o = Array.isArray(row) ? Object.fromEntries(c.map((k, i) => [k, row[i]])) : row;
      m[o.event_id] = { label: o.label, artist: o.artist, venue: o.venue, city: o.city, state: o.state, date: o.event_date, time: o.event_time,
        vivid: o.vivid_url, stubhub: o.stubhub_url, seatgeek: o.seatgeek_url, axs: o.axs_url || o.url || null, segment: o.segment, ps: o.presale_start ?? null, os: o.onsale_start ?? null };
    }
  }
  lcMetaMem = m; lcMetaAt = Date.now();
  return m;
}
const lcSource = (id) => (/^SG/i.test(id) ? 'seatgeek' : /^AX/i.test(id) ? 'axs' : 'ticketmaster');
const lcBuy = (id, ev) => { const s = lcSource(id); return s === 'ticketmaster' ? 'https://www.ticketmaster.com/event/' + id : s === 'seatgeek' ? (ev.seatgeek || null) : (ev.axs || null); };

// inside the event's presale window (same rule as Lion Checker's Presales tab)
function lcPresale(ts, ev) {
  const n = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v), pre = n(ev.ps), pub = n(ev.os);
  if (pre == null && pub == null) return false;
  return ts >= (pre == null ? pub : pub == null ? pre : Math.min(pre, pub)) && ts < (pub != null ? pub + 86400 : pre + LC_PRE_CAP);
}
const LC_PRE_CAP = 7 * 86400;
// a newly added show, as a feed card ("New load")
function lcNewLoad(r) {
  const ts = Date.parse(r.first_seen) / 1000;
  if (!r.event_id || !Number.isFinite(ts)) return null;
  return { event_id: r.event_id, ts, rec: { k: 'new_load', ty: 'new_load', l: r.name || r.event_id, ar: r.artist_name || r.artist || null, v: r.venue || null, c: r.city || null, st: r.state || null,
    d: r.event_date || null, tm: r.time_tba ? null : r.event_time || null, src: lcSource(r.event_id), buy: r.url || null, ps: r.presale_start || null, pn: r.presale_name || null, os: r.onsale_start || null, mv: r.moved || null, ln: [], secs: [] } };
}

// same card types as Lion Checker's own feed
function lcKind(x) {
  if (x.type === 'price_change') {
    let up = 0, dn = 0;
    for (const [o, n] of Object.values(x.price_changes || {})) { if (n > o) up++; else if (n < o) dn++; }
    return up && dn ? 'price_mixed' : dn ? 'price_drop' : 'price_increase';
  }
  if (x.type === 'ga_price_change') { const g = x.ga || {}; return typeof g.old === 'number' && typeof g.new === 'number' && g.new < g.old ? 'restock' : 'price_increase'; } // a cheaper GA price counts as a restock there
  if (x.type === 'new_seats') return x.released ? 'new_seats' : 'map_update';
  return { new_sections: 'new_section', stock_low: 'low_stock' }[x.type] || 'restock';
}
// seats -> one line per run of neighbouring seats at the same price and ticket type
function lcLines(x) {
  if (x.type === 'new_sections' || x.type === 'stock_low') // these list whole sections, not seats
    return [...(x.seats || []).map((t) => ({ s: String(t), n: 0, raws: [t] })), ...(x.taken_seats || []).map((t) => ({ s: String(t), n: 0, x: 1, raws: [t] }))];
  const src = (x.seats || []).length ? x.seats : (x.taken_seats || []);
  const rows = new Map();
  for (const raw of src) {
    const p = String(raw).split(':'), seat = p.pop(), row = p.length > 1 ? p.pop() : '', sec = p.join(':');
    const k = sec + '\u0001' + row;
    if (!rows.has(k)) rows.set(k, []);
    const ch = (x.price_changes || {})[raw];
    rows.get(k).push({ raw, sec, row, seat, n: /^\d+$/.test(seat) ? Number(seat) : null, p: (x.seat_prices || {})[raw] ?? null, o: ch ? ch[0] : null, t: (x.seat_types || {})[raw] || null });
  }
  const out = [];
  for (const g of rows.values()) {
    g.sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || String(a.seat).localeCompare(String(b.seat)));
    const nums = g.map((s) => s.n).filter((n) => n != null);
    const step = nums.length > 1 && nums.every((n) => n % 2 === nums[0] % 2) ? 2 : 1; // odd-only or even-only rows
    let cur = null;
    for (const s of g) {
      if (cur && s.n != null && cur.b != null && s.n - cur.b === step && s.p === cur.p && s.o === cur.o && s.t === cur.t) { cur.b = s.n; cur.z = s.seat; cur.n++; cur.raws.push(s.raw); }
      else { cur = { s: s.sec, r: s.row, a: s.seat, z: s.seat, b: s.n, n: 1, p: s.p, o: s.o, t: s.t, raws: [s.raw] }; out.push(cur); }
    }
  }
  return out;
}
function lcRec(x, meta) {
  const ev = meta[x.event_id] || {}, lines = lcLines(x), g = x.ga || null;
  let deals = 0, under = 0;
  for (const d of Object.values(x.deals || {})) { deals++; under = Math.max(under, (d.comp || 0) - (d.new || 0)); }
  return {
    k: lcKind(x), ty: x.type, l: x.label || ev.label || '', ar: ev.artist || null, v: ev.venue || null, c: ev.city || null, st: ev.state || null, d: ev.date || null, tm: ev.time || null,
    sg: ev.segment || null, pr: lcPresale(x.ts, ev) || undefined, src: lcSource(x.event_id), buy: lcBuy(x.event_id, ev), sh: ev.stubhub || null, vv: ev.vivid || null, sk: ev.seatgeek || null,
    rel: x.released || 0, tk: x.taken || 0, av: x.available ?? null, rv: x.reverted || null, sl: x.stock || null, dl: deals ? { n: deals, u: under } : null,
    ga: g ? { s: g.display || g.section, sec: g.section, n: g.delta, p: g.price ?? g.new ?? null, o: g.old ?? null, t: g.type || null, m: Object.keys(g.moved || {}) } : null,
    ln: lines.slice(0, 40).map(({ b, raws, ...r }) => ({ ...r, raw: raws[0] })), more: Math.max(0, lines.length - 40),
    secs: [...new Set(lines.map((r) => r.s))].slice(0, 80)
  };
}
// the flat row used for the "is this a buy" check
function lcRow(x, meta) {
  const ev = meta[x.event_id] || {}, seats = Array.isArray(x.seats) ? x.seats : [], g = x.ga || {};
  const prices = Object.values(x.seat_prices || {}).map(Number).filter((n) => n > 0);
  if (!prices.length && g.price > 0) prices.push(Number(g.price));
  const [section, row] = (seats[0] || g.section || '').split(':');
  return {
    event_id: x.event_id, revision: x.revision ?? null, ts: x.ts, label: x.label || ev.label, artist: ev.artist || null,
    venue: ev.venue || null, city: ev.city || null, state: ev.state || null, event_date: ev.date || null, event_time: ev.time || null,
    source: lcSource(x.event_id), section: section || null, row_name: row || null, seats: seats.slice(0, 60), qty: x.released || seats.length || null,
    price: prices.length ? Math.min(...prices) / 100 : null, available: x.available ?? null,
    vivid_url: ev.vivid || null, stubhub_url: ev.stubhub || null, seatgeek_url: ev.seatgeek || null,
    offer_type: Object.values(x.seat_types || {})[0] || g.type || null, segment: ev.segment || null, buy_link: lcBuy(x.event_id, ev)
  };
}
// "310" -> level 3, "Section 214"/"C214" -> level 2, "Floor A"/"GA" -> F
const secNum = (s) => { const m = String(s || '').match(/(\d{1,4})/); return m ? Number(m[1]) : null; };
const secLevel = (s) => { const n = secNum(s); return n == null || n < 100 ? 'F' : String(Math.floor(n / 100)); };
// Vivid only answers its own pages, so the check runs inside a Vivid tab (a quiet background tab is opened once if none is open).
let vividTabId = null;
async function vividTab() {
  if (vividTabId != null) { try { const t = await chrome.tabs.get(vividTabId); if (t && /vividseats\.com/.test(t.url || '')) return vividTabId; } catch (e) {} }
  const open = (await chrome.tabs.query({ url: 'https://www.vividseats.com/*' })).filter((t) => !t.discarded);
  if (open.length) { vividTabId = open[0].id; return vividTabId; }
  const t = await chrome.tabs.create({ url: 'https://www.vividseats.com/', active: false, pinned: true });
  vividTabId = t.id;
  await new Promise((res) => { const f = (id, info) => { if (id === t.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(f); res(); } }; chrome.tabs.onUpdated.addListener(f); setTimeout(res, 15000); });
  return vividTabId;
}
async function vividTickets(url) {
  const id = (String(url || '').match(/production\/(\d+)/) || [])[1];
  if (!id) return null;
  const hit = vividCache.get(id);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.tickets;
  const tabId = await vividTab();
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', args: [id], func: async (pid) => {
    try {
      const r = await fetch('/hermes/api/v1/listings?productionId=' + pid + '&currency=USD', { credentials: 'include' });
      if (!r.ok) return { err: 'vivid ' + r.status };
      const j = await r.json();
      return { tickets: (j.tickets || []).map((t) => ({ s: t.s, p: Number(t.p), q: Number(t.q) })) };
    } catch (e) { return { err: String(e) }; }
  } });
  const out = res && res.result;
  if (!out || out.err) throw new Error((out && out.err) || 'vivid no result');
  const tickets = (out.tickets || []).filter((t) => t.p > 0);
  vividCache.set(id, { at: Date.now(), tickets });
  return tickets;
}
async function vividCheck(c) {
  try {
    const t = await vividTickets(c.vivid_url);
    if (!t) return { id: c.id, ok: false };
    const lvl = secLevel(c.section), sn = secNum(c.section);
    const same = t.filter((x) => secLevel(x.s) === lvl).map((x) => x.p);
    const sec = t.filter((x) => sn != null && secNum(x.s) === sn).map((x) => x.p);
    return { id: c.id, ok: true, n: t.length, level_floor: same.length ? Math.min(...same) : null, sec_floor: sec.length ? Math.min(...sec) : null };
  } catch (e) { return { id: c.id, ok: false, err: e.message }; }
}
/* Live loop: Lion Checker answers the moment something new drops (it holds each request up to 5 seconds, same as its own page).
   New items go to the hub right away; Vivid prices, seat maps and buy checks follow separately so they can never hold up the feed. */
const lcSent = new Set();       // "event|ts" already in the hub
let lcTag = null, lcTs = null, lcRun = 0, lcBeat = 0, lcErrs = 0, lcOkAt = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lcKey = (x) => x.event_id + '|' + x.ts;

// open hub pages on this computer get items straight from the extension, without waiting for the trip through the database
async function hubPush(rows) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://dan5503.github.io/ticket-business-hub/*' });
    for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'lcfRows', rows }).catch(() => {});
  } catch (e) {}
}
// raw Lion Checker items -> hub (skips what was already sent)
async function lcSend(items, live) {
  const seen = new Set();
  const fresh = items.filter((x) => { const k = lcKey(x); if (lcSent.has(k) || seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.ts - b.ts);
  if (!fresh.length) return;
  let meta = await lcMeta();
  const rows = (list) => list.map((x) => (x.rec ? x : { event_id: x.event_id, ts: x.ts, rec: lcRec(x, meta) }));
  if (live) hubPush(rows(fresh));
  if (fresh.some((x) => !x.rec && !meta[x.event_id]) && Date.now() - lcMetaAt > 60e3) { // brand-new event: get its venue and date, then fill the card in
    meta = await lcMeta(true).catch(() => meta);
    if (live) hubPush(rows(fresh));
  }
  for (let i = 0; i < fresh.length; i += 60) {
    const part = fresh.slice(i, i + 60);
    const res = await rpc('lc_feed_with_key', { p_rows: rows(part) });
    part.forEach((x) => lcSent.add(lcKey(x)));
    lcBeat = Date.now();
    if (live) { lcTs = Math.max(lcTs, ...part.map((x) => x.ts)); chrome.storage.local.set({ lcFeedTs: lcTs }); }
    lcVividTags(part.filter((x) => !x.rec && ((x.seats || []).length || x.ga))).catch(() => {});
    queueMaps((res && res.need_map) || []);
    queueBuys(part.filter((x) => !x.rec && lcKind(x) === 'restock' && x.ts > Date.now() / 1000 - 15 * 60).map((x) => lcRow(x, meta)).filter((y) => y.price));
  }
  if (lcSent.size > 12000) [...lcSent].slice(0, 6000).forEach((k) => lcSent.delete(k));
}
// the tabs beside the main feed: newly added shows every minute; older map updates, stock alerts and presale drops once, then now and then
let lcAddedAt = 0, lcHistAt = 0, lcSideBusy = false;
const LC_CHIPS = ['restock', 'new_seats', 'price_drop', 'price_increase', 'map_update', 'low_stock', 'new_section'];
async function lcSide() {
  if (lcSideBusy) return;
  lcSideBusy = true;
  try {
    if (Date.now() - lcAddedAt > 60e3) {
      lcAddedAt = Date.now();
      const d = await lcJson('/api/artists/added');
      await lcSend((d.shows || []).filter((r) => !r.gone).map(lcNewLoad).filter(Boolean), false);
    }
    if (Date.now() - lcHistAt > 6 * 3600e3) {
      lcHistAt = Date.now();
      const only = (k) => '&hide=' + LC_CHIPS.filter((c) => !k.includes(c)).join(',');
      for (const [qs, pages] of [[only(['map_update', 'new_section']), 4], [only(['low_stock']), 2], ['&cat=presales', 4]]) {
        let before = '';
        for (let i = 0; i < pages; i++) {
          const d = await lcJson('/api/restocks?limit=50' + qs + before);
          await lcSend(d.restocks || [], false);
          if (!d.next || !(d.restocks || []).length) break;
          before = '&before_ts=' + d.next.ts;
          await wait(1500);
        }
      }
    }
  } catch (e) {}
  lcSideBusy = false;
}

// anything between the last item we had and the oldest one just received (Chrome was closed, computer slept, a quiet minute)
let lcGap = null, lcGapBusy = false;
async function lcFillGap() {
  if (lcGapBusy) return;
  lcGapBusy = true;
  const from = lcGap; lcGap = null;
  try {
    let url = '/api/restocks?limit=50';
    for (let p = 0; p < 40; p++) {
      const d = await lcJson(url), rs = d.restocks || [];
      await lcSend(rs, false);
      if (!rs.length || rs[rs.length - 1].ts <= from || !d.next) break;
      url = '/api/restocks?limit=50&before_ts=' + d.next.ts;
    }
  } catch (e) { lcGap = Math.min(lcGap ?? Infinity, from); } // try again after the next answer
  lcGapBusy = false;
}

async function lcPoll() {
  if (lcTs == null) { const { lcFeedTs } = await chrome.storage.local.get('lcFeedTs'); lcTs = lcFeedTs || Date.now() / 1000 - 2 * 3600; }
  const r = await fetch(LC + '/api/state?include=restocks&wait=5', { credentials: 'include', cache: 'no-store', redirect: 'manual',
    headers: lcTag ? { 'If-None-Match': lcTag } : {}, signal: AbortSignal.timeout(20000) });
  if (r.status === 304) return false;
  if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) throw new Error('signin');
  if (!r.ok) throw new Error('Lion Checker http ' + r.status);
  const tag = r.headers.get('ETag');
  const items = (await r.json()).restocks || [];
  const oldest = items.length ? Math.min(...items.map((x) => x.ts)) : Date.now() / 1000;
  if (oldest > lcTs) lcGap = Math.min(lcGap ?? Infinity, lcTs);
  await lcSend(items, true); // new drops first, always
  if (lcGap != null) lcFillGap();
  lcTag = tag; // only once everything in this answer is safely in the hub
  return true;
}
async function lcLoop() {
  if (lcRun && Date.now() - lcBeat < 60000) return; // already running
  const me = ++lcRun; lcBeat = Date.now();
  while (me === lcRun) {
    const t0 = Date.now(); lcBeat = t0;
    try {
      const changed = await lcPoll(), held = Date.now() - t0 >= 1000;
      if (lcErrs) lcErrs = 0;
      if (Date.now() - lcOkAt > 30e3) { lcOkAt = Date.now(); chrome.storage.local.set({ lcStatus: { ok: true, at: lcOkAt } }); }
      lcSide();
      // same rhythm as Lion Checker's own page: ask again at once while it is holding our request
      await wait(changed ? 300 : held ? 0 : 1000);
    } catch (e) {
      lcErrs++; lcTag = null;
      await chrome.storage.local.set({ lcStatus: { ok: false, at: Date.now(), error: e.message } }).catch(() => {});
      await wait(e.message === 'signin' ? 30000 : Math.min(30000, 2000 * lcErrs));
    }
  }
}
const lcSync = () => { lcLoop(); };

// Lion Checker's own Vivid price for each drop (what its feed shows next to the price)
// asked from inside your own Lion Checker tab, the same way its page asks (the site doesn't answer this one from outside its page)
let lcTabAt = 0;
async function lcTab() {
  const open = await chrome.tabs.query({ url: LC + '/*' });
  const good = open.find((t) => t.status === 'complete' && !t.discarded) || open[0];
  if (good) return good.id;
  if (Date.now() - lcTabAt < 30 * 60e3) return null; // you closed it: don't keep reopening
  lcTabAt = Date.now();
  const t = await chrome.tabs.create({ url: LC + '/feed', active: false, pinned: true });
  await wait(6000);
  return t.id;
}
async function lcAskTags(keys) {
  const tabId = await lcTab();
  if (tabId == null) return [];
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', args: [keys], func: async (k) => {
    try { const r = await fetch('/api/vivid_tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: k }) }); return r.ok ? (await r.json()).tags : null; } catch (e) { return null; }
  } });
  return (res && res.result) || [];
}
async function lcVividTags(items, tries = 0) {
  if (!items.length || tries > 3) return;
  const tags = await lcAskTags(items.map((x) => [x.event_id, x.ts])), rows = [], later = [];
  items.forEach((x, i) => { const t = tags[i]; if (t === null) later.push(x); else if (t && Object.keys(t).length) rows.push({ event_id: x.event_id, ts: x.ts, tags: t }); });
  if (rows.length) hubPush(rows.map((r) => ({ event_id: r.event_id, ts: r.ts, tags: r.tags })));
  if (rows.length) await rpc('lc_tags_with_key', { p_rows: rows });
  if (later.length) { await wait(tries ? 10000 : 3000); await lcVividTags(later, tries + 1); } // still being worked out on their side
}

// seat maps: fetched once per event, slimmed down in the helper page, stored once per venue layout
const mapQ = [], mapSeen = new Set(); let mapBusy = false;
function queueMaps(ids) { for (const id of ids) if (!mapSeen.has(id)) { mapSeen.add(id); mapQ.unshift(id); } runMaps(); }
async function runMaps() {
  if (mapBusy) return;
  mapBusy = true;
  while (mapQ.length) {
    const id = mapQ.shift();
    try {
      await ensureTicker();
      const [m, names, comps] = await Promise.all([
        fetch(LC + '/api/geo/' + id + '/map', { credentials: 'include' }),
        lcJson('/api/geo/' + id + '/secnames').catch(() => ({})), lcJson('/api/geo/' + id + '/composites').catch(() => null)]);
      let hash = null, body = null;
      if (m.ok && /svg/.test(m.headers.get('content-type') || '')) {
        const res = await chrome.runtime.sendMessage({ type: 'slimMap', svg: await m.text() });
        if (res && res.body && res.body.sh.length) { body = { ...res.body, names }; hash = await sha(JSON.stringify(body)); }
      } else if (m.status >= 500 || m.status === 429) { mapSeen.delete(id); await wait(5000); continue; }
      const cm = comps && comps.labels && Object.keys(comps.labels).length ? { labels: comps.labels, comps: comps.comps } : null;
      if (!hash && m.headers.get('x-geometry-pending')) { mapSeen.delete(id); setTimeout(() => queueMaps([id]), 8000); continue; } // still being prepared on their side
      if (!hash) mapSeen.delete(id); // no map today: the hub asks again later
      await rpc('lc_map_with_key', { p_event: id, p_hash: hash, p_body: body, p_comps: cm && JSON.stringify(cm).length < 400000 ? cm : null });
    } catch (e) { mapSeen.delete(id); }
    await wait(mapQ.length > 5 ? 400 : 50);
  }
  mapBusy = false;
}

// buy check, in its own queue
const buyQ = []; let buyBusy = false;
function queueBuys(rows) { buyQ.push(...rows); runBuys(); }
async function runBuys() {
  if (buyBusy) return;
  buyBusy = true;
  while (buyQ.length) {
    try {
      const res = await rpc('ingest_lc_with_key', { p_rows: buyQ.splice(0, 60) });
      const out = [];
      for (const c of (res && res.check) || []) out.push(await vividCheck(c)); // one at a time, to be gentle with Vivid
      if (out.length) await rpc('lc_vivid_with_key', { p_rows: out });
    } catch (e) {}
  }
  buyBusy = false;
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') lcSync(); });
const scheduleLc = () => chrome.alarms.create('lc', { delayInMinutes: 0.5, periodInMinutes: 1 });
chrome.runtime.onInstalled.addListener(scheduleLc);
chrome.runtime.onStartup.addListener(scheduleLc);
handlers.lcSync = async () => { await lcSync(); const { lcStatus } = await chrome.storage.local.get('lcStatus'); return { result: lcStatus }; };

/* ---------- DataPLT (DataIQ, TicketMetric, Shows On Sale, Presale Sheet, Presale Calls) ----------
   The hub's database decides if anything may be asked at all (daily caps, spacing, reuse). Artist lookups go through
   Lion Checker's sales lookup; everything else runs inside your own signed-in DataPLT tab, the same way that page asks.
   Your DataPLT sign-in never leaves that page. If any service turns us away (403/429), it pauses for 24 hours. */
const DP = 'https://dataiq.primelioninc.com';
const IQ_KEEP = ['id', 'tm_id', 'date', 'name', 'venue', 'city', 'state', 'atp', 'pre_sale', 'pub_sale', 'venue_max_capacity', 'sales_total_qty', 'sales_total_sales', 'sales_qty_CD', 'sales_qty_3_day', 'sales_qty_7_day', 'sales_qty_14_day', 'sales_qty_30_day',
  'sales_atp_change_1_day', 'sales_atp_change_7_day', 'sales_atp_change_30_day', 'tn_listings_qty', 'td_listings_qty', 'sg_listings_qty', 'b2b_listings_qty', 'tn_get_in', 'td_get_in', 'sg_get_in', 'b2b_get_in'];
const TM_KEEP = ['event_id', 'tm_event_id', 'event_date', 'name', 'venueName', 'city', 'venueStateCode', 'capacity', 'primaryTicketsCount', 'primary_sold_percentage', 'tm_price_min', 'tm_price_max', 'resale_tickets_count', 'resale_minimum_price',
  'combined_sold_24h_total_sold', 'combined_sold_3d_total_sold', 'combined_sold_7d_total_sold', 'combined_sold_7d_avg_price', 'combined_sold_14d_total_sold', 'combined_sold_30d_total_sold', 'combined_sold_all_time_total_sold', 'combined_sold_all_time_total_amount', 'combined_sold_all_time_avg_price',
  'sh_listing_get_in_price2', 'sh_listing_tickets_count', 'sg_listing_lowest_price_with_fees', 'sg_listing_num_tickets', 'stubhub_url', 'ticketmaster_url', 'seatgeek_url'];
const slimBy = (keep) => (e) => { const o = {}; for (const k of keep) { const v = e[k]; if (v == null || v === '') continue; o[k] = typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v; } return o; };
const slimIq = slimBy(IQ_KEEP), slimTm = slimBy(TM_KEEP);

// a DataPLT tab to ask from: one you have open, or a pinned one on its lightest page that is closed again afterwards
async function dpTab() {
  const open = (await chrome.tabs.query({ url: DP + '/*' })).filter((t) => !t.discarded).sort((x, y) => (y.lastAccessed || 0) - (x.lastAccessed || 0)); // the tab you used last
  if (open.length) return { id: open[0].id, ours: false };
  const t = await chrome.tabs.create({ url: DP + '/presale-calls', active: false, pinned: true });
  await new Promise((res) => { const f = (id, info) => { if (id === t.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(f); res(); } }; chrome.tabs.onUpdated.addListener(f); setTimeout(res, 20000); });
  await wait(4000); // lets the page renew its own sign-in
  return { id: t.id, ours: true };
}
async function dpAsk(paths) {
  const tab = await dpTab();
  if (!tab.ours && !(await dpSignedIn(tab.id))) await dpRenew();
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', args: [paths], func: async (list) => {
      const out = [], nap = (ms) => new Promise((r) => setTimeout(r, ms));
      const session = () => { try { const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x)); const s = JSON.parse(localStorage.getItem(k)); return s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 5000) ? s.access_token : null; } catch (e) { return null; } };
      for (let i = 0; i < list.length; i++) {
        if (i) await nap(2500);
        let t = session(); for (let n = 0; !t && n < 5; n++) { await nap(1500); t = session(); }
        if (!t) { out.push({ err: 'signin' }); break; }
        try {
          const r = await fetch(list[i], { headers: { Authorization: 'Bearer ' + t }, signal: AbortSignal.timeout(60000) });
          out.push({ s: r.status, j: r.ok ? await r.json() : null });
          if (r.status === 403 || r.status === 429) break;
        } catch (e) { out.push({ err: String(e.message || e) }); }
      }
      return out;
    } });
    const out = (res && res.result) || [];
    dpNoSign = out.some((x) => x.err === 'signin') ? Date.now() : 0;
    if (dpNoSign || out.some((x) => x.s === 200)) dpNote(!dpNoSign);
    return out;
  } finally { if (tab.ours) chrome.tabs.remove(tab.id).catch(() => {}); }
}
const dpWhy = (r) => (!r ? 'no answer' : r.err === 'signin' ? 'DataPLT needs you to sign in' : r.err || 'answered ' + r.s);
const dpNo = (rs) => rs.some((r) => r && (r.s === 403 || r.s === 429));
const qs = (o) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(o)) { if (v == null || v === '') continue; if (Array.isArray(v)) v.forEach((x) => u.append(k, x)); else u.append(k, v); } return u.toString(); };

let marketBusy = false, dpBusy = false, dpNoSign = 0;
const dpNote = (ok) => chrome.storage.local.set({ dpStatus: { ok, at: Date.now() } }).catch(() => {}); // shown on the hub's Connections page
async function marketRun() {
  if (marketBusy || dpBusy) return;
  marketBusy = true;
  try {
    const lcUp = !lcErrs && lcOkAt > 0;
    // Lion Checker answers artist lookups. When it's down they go to DataPLT instead, and if that is signed out too, try again in 30 minutes.
    const job = lcUp || Date.now() - dpNoSign > 30 * 60000 ? await rpc('market_take_with_key', {}) : null;
    if (job && job.id) {
      const p = job.params || {}, errs = []; let iq = null, tm = null, extra = null, pause = null;
      if (job.kind === 'dataiq') {
        const base = { event_name: p.event, performer: p.performer, venue_name: p.venue, city: p.city, leagues: p.leagues, categories: p.categories, date_from: p.from, date_to: p.to, exclude_parking: !p.parking };
        const r = await dpAsk(['/api/events?' + qs({ ...base, limit: 100, offset: 0, sort_field: p.sort || 'sales_qty_3_day', sort_direction: 'desc' }), '/api/sales-chart?' + qs({ ...base, lookback: 90 }), '/api/exchanges?' + qs(base)]);
        if (r[0] && r[0].j && Array.isArray(r[0].j.results)) { iq = r[0].j.results.slice(0, 100).map(slimIq); extra = { count: r[0].j.count ?? null, chart: r[1]?.j?.plot || null, exchanges: r[2]?.j?.plot || null }; } else errs.push('DataIQ: ' + dpWhy(r[0]));
        if (dpNo(r)) pause = 'dataplt';
      } else if (job.kind === 'ticketmetric') {
        const r = await dpAsk(['/api/ticketmetric/events?' + qs({ search: p.event, venue_search: p.venue, categories: p.categories, date_from: p.from, date_to: p.to, sale_start_from: p.sale_from, sale_start_to: p.sale_to, exclude_parking: true, sort: p.sort || 'combined_sold_24h_total_sold', direction: 'desc', limit: 100, offset: 0 })]);
        if (r[0] && r[0].j && Array.isArray(r[0].j.rows)) { tm = r[0].j.rows.slice(0, 100).map(slimTm); extra = { count: r[0].j.total ?? null, source: r[0].j.source || null }; } else errs.push('TicketMetric: ' + dpWhy(r[0]));
        if (dpNo(r)) pause = 'dataplt';
      } else {
        const ask = async (name, slim) => {
          if (pause) return null;
          try {
            const r = await fetch(LC + '/api/sales_lookup/' + name + '?' + qs({ limit: 100, q: job.q, venue: p.venue }), { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(45000) });
            if (r.status === 403 || r.status === 429) pause = 'all';
            if (!r.ok) throw new Error(r.type === 'opaqueredirect' ? 'Lion Checker needs you to sign in' : 'answered ' + r.status);
            const j = await r.json(), list = j.results || j.rows;
            if (!Array.isArray(list)) throw new Error('unexpected answer');
            return list.slice(0, 100).map(slim);
          } catch (e) { errs.push(name + ': ' + e.message); return null; }
        };
        if (lcUp) { iq = await ask('dataiq', slimIq); tm = await ask('ticketmetric', slimTm); }
        else {
          const r = await dpAsk(['/api/events?' + qs({ event_name: job.q, venue_name: p.venue, exclude_parking: true, limit: 100, offset: 0, sort_field: 'sales_qty_3_day', sort_direction: 'desc' }), '/api/ticketmetric/events?' + qs({ search: job.q, venue_search: p.venue, exclude_parking: true, sort: 'combined_sold_7d_total_sold', direction: 'desc', limit: 100, offset: 0 })]);
          if (Array.isArray(r[0]?.j?.results)) iq = r[0].j.results.slice(0, 100).map(slimIq); else errs.push('DataIQ: ' + dpWhy(r[0]));
          if (Array.isArray(r[1]?.j?.rows)) tm = r[1].j.rows.slice(0, 100).map(slimTm); else errs.push('TicketMetric: ' + dpWhy(r[1]));
          if (dpNo(r)) pause = 'all';
        }
      }
      await rpc('market_save2_with_key', { p_id: job.id, p_dataiq: iq, p_ticketmetric: tm, p_extra: extra, p_error: errs.join('; ') || null, p_pause: pause });
    }
  } catch (e) {}
  marketBusy = false;
}
// "12/23/2026, 9:00 AM EST" -> a real time
const dpTime = (t) => { const d = Date.parse(String(t || '').replace(',', '')); return Number.isFinite(d) ? new Date(d).toISOString() : null; };
const dpShows = (rows) => (rows || []).map((r) => ({ key: [r.ticket_url || r.event_name + '|' + r.location, r.event_date, r.presale_date_time, r.presale_name].join('\u0001'), pre: dpTime(r.presale_date_time), pub: dpTime(r.public_sale_date_time), row: Object.fromEntries(Object.entries(r).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length))) }));
// one refresh: the next 7 days of Shows On Sale in a single pull, plus your Presale Sheet and the Presale Calls
// DataPLT only renews its sign-in in a tab you're using, so a hidden tab can look signed out when you aren't.
// Ask for a refresh only when a tab really is signed in; with none open, try a background tab at most every 4 hours.
const dpSignedIn = async (id) => { try { const [r] = await chrome.scripting.executeScript({ target: { tabId: id }, world: 'MAIN', func: () => { try { const s = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x)))); return !!(s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 60000)); } catch (e) { return false; } } }); return !!(r && r.result); } catch (e) { return false; } };
// The sign-in lasts about an hour and an open tab only renews it while you look at it. A freshly loaded page renews it straight away, and all
// DataPLT tabs share it, so open one in the background for a few seconds. If that doesn't help, you really are signed out.
let dpRenewAt = 0;
async function dpRenew(force) {
  if (Date.now() - dpRenewAt < (force ? 60000 : 20 * 60000)) return false;
  dpRenewAt = Date.now();
  const t = await chrome.tabs.create({ url: DP + '/presale-calls', active: false, pinned: true });
  try { for (let i = 0; i < 10; i++) { await wait(2000); if (await dpSignedIn(t.id)) return true; } return false; } catch (e) { return false; } finally { chrome.tabs.remove(t.id).catch(() => {}); }
}
async function dpReady() {
  const open = (await chrome.tabs.query({ url: DP + '/*' })).filter((t) => !t.discarded).sort((x, y) => (y.lastAccessed || 0) - (x.lastAccessed || 0)); // the tab you used last
  if (open.length) { const ok = (await dpSignedIn(open[0].id)) || (await dpRenew()); dpNote(ok); return ok; }
  const { dpTry = 0 } = await chrome.storage.local.get('dpTry');
  if (Date.now() - dpTry < 4 * 3600000) return false;
  await chrome.storage.local.set({ dpTry: Date.now() });
  const t = await dpTab(); try { for (let i = 0; i < 4; i++) { if (await dpSignedIn(t.id)) return true; await wait(2000); } return false; } finally { if (t.ours) chrome.tabs.remove(t.id).catch(() => {}); }
}
async function dpRun() {
  if (dpBusy || marketBusy) return;
  dpBusy = true;
  try {
    if (!(await dpReady())) { dpBusy = false; return; }
    const job = await rpc('dp_take_with_key', {});
    if (job && job.id) {
      const r = await dpAsk(['/api/shows-on-sale/live?date_opt=8&sale_type=6&countries=US&countries=CA', '/api/presale-sheet', '/api/presale-calls/weeks']);
      const docs = {}; let extraNo = false;
      if (r[1]?.j?.rows) docs.sheet = { rows: r[1].j.rows };
      const weeks = r[2]?.j?.weeks;
      if (Array.isArray(weeks) && weeks.length) {
        const c = await dpAsk(weeks.slice(0, 2).map((w) => '/api/presale-calls?week=' + encodeURIComponent(w))); extraNo = dpNo(c);
        docs.calls = { weeks: c.map((x, i) => ({ week: weeks[i], rows: x?.j?.rows || [] })) };
      }
      const ok = Array.isArray(r[0]?.j?.rows);
      await rpc('dp_save_with_key', { p_id: job.id, p_shows: ok ? dpShows(r[0].j.rows) : null, p_docs: docs, p_error: ok ? null : 'Shows On Sale: ' + dpWhy(r[0]), p_pause: dpNo(r) || extraNo });
    }
  } catch (e) {}
  dpBusy = false;
}
chrome.alarms.onAlarm.addListener(async (a) => { if (a.name === 'lc') { await marketRun(); dpRun(); } });
handlers.marketNow = async () => { await marketRun(); return {}; };
handlers.dpNow = async () => { await dpRun(); return {}; };

// Anything you look at yourself on DataPLT is copied to the hub, so it costs no extra search there.
const dpSeenParams = (u) => { const g = (k) => u.searchParams.get(k) || undefined, all = (k) => { const v = u.searchParams.getAll(k); return v.length ? v : undefined; }; return { g, all }; };
let dpNudge = 0;
handlers.dpSeen = async ({ url, body }) => {
  dpNote(true);
  if (Date.now() - dpNudge > 10 * 60000) { dpNudge = Date.now(); setTimeout(() => dpRun(), 8000); } // you're on DataPLT now, so any refresh that's due can run
  const u = new URL(url, DP), { g, all } = dpSeenParams(u), path = u.pathname;
  if (Number(g('offset') || 0) > 0 || g('exchange') || g('event_id') || g('artist_id') || g('adv')) return {}; // only plain first pages
  if (path === '/api/shows-on-sale/live' || path === '/api/shows-on-sale') { if (Array.isArray(body.rows)) await rpc('dp_save_with_key', { p_id: null, p_shows: dpShows(body.rows), p_docs: null, p_error: null, p_pause: false }); return {}; }
  if (path === '/api/presale-sheet') { if (!g('owner') && Array.isArray(body.rows)) await rpc('dp_save_with_key', { p_id: null, p_shows: null, p_docs: { sheet: { rows: body.rows } }, p_error: null, p_pause: false }); return {}; }
  if (path === '/api/ticketmetric/events') {
    if (!Array.isArray(body.rows)) return {};
    const p = { event: g('search'), venue: g('venue_search'), categories: all('categories'), from: g('date_from'), to: g('date_to'), sale_from: g('sale_start_from'), sale_to: g('sale_start_to'), sort: g('sort') };
    await rpc('market_seen_with_key', { p_kind: 'ticketmetric', p_q: [p.event, p.venue].filter(Boolean).join(' · ') || 'All events', p_params: p, p_dataiq: null, p_ticketmetric: body.rows.slice(0, 100).map(slimTm), p_extra: { count: body.total ?? null, source: body.source || null } });
    return {};
  }
  const p = { event: g('event_name'), performer: g('performer'), venue: g('venue_name'), city: g('city'), leagues: all('leagues'), categories: all('categories'), from: g('date_from'), to: g('date_to'), parking: g('exclude_parking') === 'false' || undefined };
  const q = [p.event, p.performer, p.venue, p.city].filter(Boolean).join(' · ') || 'All events';
  if (path === '/api/events') { if (Array.isArray(body.results)) await rpc('market_seen_with_key', { p_kind: 'dataiq', p_q: q, p_params: { ...p }, p_dataiq: body.results.slice(0, 100).map(slimIq), p_ticketmetric: null, p_extra: { count: body.count ?? null } }); }
  else if (path === '/api/sales-chart' && Array.isArray(body.plot)) await rpc('market_seen_with_key', { p_kind: 'dataiq', p_q: q, p_params: p, p_dataiq: null, p_ticketmetric: null, p_extra: { chart: body.plot.slice(-400) } });
  else if (path === '/api/exchanges' && Array.isArray(body.plot)) await rpc('market_seen_with_key', { p_kind: 'dataiq', p_q: q, p_params: p, p_dataiq: null, p_ticketmetric: null, p_extra: { exchanges: body.plot } });
  return {};
};

/* ---------- Pricing Portal: copies of the inventory and reports you open there ---------- */
const prLast = new Map(); let prSeenAt = 0;
handlers.prSeen = async ({ path, params, body }) => {
  prSeenAt = Date.now();
  const k = path + '|' + JSON.stringify(params || {}), h = await sha(JSON.stringify(body));
  if (prLast.get(k) === h) return {}; // the page refreshes itself every minute; only send changes
  await rpc('portal_seen_with_key', { p_k: path.replace(/\/\d+(?=\/|$)/g, '/n'), p_params: params || {}, p_body: body });
  prLast.set(k, h); return {};
};

/* ---------- Pricing Portal: stay connected while its tab is open ----------
   Every 5 minutes one tiny request from inside your own portal tab shows whether you're still signed in. Every 30 minutes it loads the same
   four lists the portal's pages load (read only). It never signs in, never opens the portal by itself, and never touches the sign-in page. */
const PR = 'https://pricingprimelion.com';
let prBusy = false;
async function portalKeep(force) {
  if (prBusy) return; prBusy = true;
  try {
    const { prStatus = {}, prData = 0, prReload = 0, prPause = 0 } = await chrome.storage.local.get(['prStatus', 'prData', 'prReload', 'prPause']);
    const note = (ok, why) => chrome.storage.local.set({ prStatus: { ok, why: ok ? null : why, at: Date.now(), okAt: ok ? Date.now() : prStatus.okAt || null } });
    const tabs = (await chrome.tabs.query({ url: PR + '/*' })).sort((x, y) => (y.lastAccessed || 0) - (x.lastAccessed || 0)), tab = tabs.find((t) => !t.discarded) || tabs[0];
    if (!tab) { const login = (await chrome.tabs.query({ url: 'https://*.cloudflareaccess.com/*' })).some((t) => /pricingprimelion/.test(t.url || '')); return void (await note(false, login ? 'signin' : 'closed')); }
    if (tab.autoDiscardable) chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
    if (tab.discarded) { await chrome.tabs.reload(tab.id); return; }
    if (tab.status !== 'complete' || (!force && Date.now() - (prStatus.at || 0) < 5 * 60000)) return;
    if (Date.now() < prPause) return void (await note(false, 'busy'));
    const ask = async (paths) => { const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [paths], func: async (list) => {
      const out = [];
      for (const p of list) {
        if (out.length) await new Promise((r) => setTimeout(r, 3000));
        try { const r = await fetch(p, { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(45000) }), json = r.ok && /json/.test(r.headers.get('content-type') || ''); out.push({ s: r.status, j: json ? await r.json() : null }); if (!json) break; } catch (e) { out.push({ s: 0, j: null }); break; }
      }
      return out;
    } }); return (res && res.result) || []; };
    const [st] = await ask(['/api/inventory/sync-status']);
    if (st && (st.s === 403 || st.s === 429) && Date.now() - prSeenAt > 10 * 60000) { await chrome.storage.local.set({ prPause: Date.now() + 6 * 3600000 }); return void (await note(false, 'busy')); }
    if (!(st && st.j) && Date.now() - prSeenAt > 10 * 60000) {
      await note(false, 'signin');
      // a plain reload often renews the sign-in by itself; only when you aren't looking at that tab, at most once an hour
      if (!tab.active && Date.now() - prReload > 3600000) { await chrome.storage.local.set({ prReload: Date.now() }); chrome.tabs.reload(tab.id).catch(() => {}); }
      return;
    }
    await note(true);
    if (st && st.j && Date.now() - prData > 30 * 60000) {
      await chrome.storage.local.set({ prData: Date.now() });
      const day = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), week = { dateFrom: day(6), dateTo: day(0) };
      const want = [['/api/inventory', { page: '0', limit: '250' }], ['/api/reports/sales/recent', { ...week, limit: '100', offset: '0' }], ['/api/reports/sales', week], ['/api/reports/purchases', week]];
      const got = await ask(want.map(([p, q]) => p + '?' + new URLSearchParams(q)));
      for (let i = 0; i < got.length; i++) if (got[i].j) await handlers.prSeen({ path: want[i][0], params: want[i][1], body: got[i].j });
    }
  } catch (e) {} finally { prBusy = false; }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') portalKeep(); });

/* ---------- keep the Discord sales tabs alive ----------
   Every minute: does each open sales tab still answer? If not (extension updated, tab put to sleep), reload that tab,
   at most once every 10 minutes. The hub is told, so it can warn you when sales stop coming in. */
const SALES_TAB = /danielbehnam-sales|plt-sales/i;
async function sendBeat(state, ok) {
  const { lcStatus: lc, dpStatus: dp, dcUrl: url = {}, prStatus: pr } = await chrome.storage.local.get(['lcStatus', 'dpStatus', 'dcUrl', 'prStatus']);
  await rpc('ext_beat_with_key', { p_state: { v: chrome.runtime.getManifest().version, state, ok, lc: lc ? { ok: Boolean(lc.ok) || Date.now() - lcOkAt < 120000, at: lc.at, error: lc.error || null } : null, dp: dp || null, url, pr: pr || null } });
}
// "Reconnect" or "Check all now" on the hub's Connections page: look at each sign-in right away instead of at the next turn
let siteCheckAt = 0;
handlers.siteCheck = async () => {
  if (Date.now() - siteCheckAt < 8000) return {};
  siteCheckAt = Date.now();
  const r = await fetch(LC + '/api/state?include=restocks', { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (r) { await chrome.storage.local.set({ lcStatus: { ok: r.ok, at: Date.now(), error: r.ok ? null : 'signin' } }); if (r.ok && lcErrs) { lcErrs = 0; lcBeat = 0; lcLoop(); } }
  const tab = (await chrome.tabs.query({ url: DP + '/*' })).filter((t) => !t.discarded).sort((x, y) => (y.lastAccessed || 0) - (x.lastAccessed || 0))[0];
  if (tab) await dpNote((await dpSignedIn(tab.id)) || (await dpRenew(true)));
  await portalKeep(true);
  await sheetSync().catch(() => {});
  await chrome.storage.local.set({ dcBeat: 0 }); await keepDiscord();
  return {};
};
async function keepDiscord() {
  try {
    const { dcOk = {}, dcUrl = {}, dcReload = 0, dcBeat = 0 } = await chrome.storage.local.get(['dcOk', 'dcUrl', 'dcReload', 'dcBeat']);
    const tabs = (await chrome.tabs.query({ url: 'https://discord.com/channels/*' })).filter((t) => SALES_TAB.test(t.title || '')), state = {}, dead = [];
    for (const t of tabs) {
      if (t.autoDiscardable) chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {});
      let a = null; if (!t.discarded) a = await Promise.race([chrome.tabs.sendMessage(t.id, { type: 'ping' }).catch(() => null), wait(4000).then(() => null)]);
      if (a && a.book) { state[a.book] = a.auto ? 'live' : state[a.book] || 'off'; if (a.auto) dcOk[a.book] = Date.now(); dcUrl[a.book] = String(t.url).split('?')[0]; } else if (!a) dead.push(t.id);
    }
    await chrome.storage.local.set({ dcOk, dcUrl });
    if (dead.length && Date.now() - dcReload > 10 * 60000) { await chrome.storage.local.set({ dcReload: Date.now() }); for (const id of dead) chrome.tabs.reload(id).catch(() => {}); }
    if (Date.now() - dcBeat > 5 * 60000) { await sendBeat(state, dcOk); await chrome.storage.local.set({ dcBeat: Date.now() }); }
  } catch (e) {}
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') keepDiscord(); });

/* ---------- Vivid Seats get-in for your deals ----------
   The hub picks one artist or venue at a time, about every 5 minutes. Vivid's own list of shows gives the lowest price for every show there,
   before fees (minPrice, what your Base Price extension shows) and all-in (minAipPrice). If Vivid says no, it stops for 3 hours, and for 24 if it says no again. */
let vvBusy = false;
async function vividDeals() {
  if (vvBusy) return; vvBusy = true;
  try {
    const job = await rpc('vv_take_with_key', {});
    if (job && job.kind) {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: await vividTab() }, world: 'MAIN', args: [job], func: async (job) => {
        const nap = (ms) => new Promise((r) => setTimeout(r, ms)), get = (u) => fetch(u, { credentials: 'include', signal: AbortSignal.timeout(45000) });
        try {
          if (job.kind === 'venues') {
            const r = await get('/sitemap/venues.xml'); if (!r.ok) return { bad: r.status };
            return { venues: [...(await r.text()).matchAll(/vividseats\.com\/([^<]*?)-tickets\/venue\/(\d+)/g)].map((m) => [m[2], m[1].replace(/-/g, ' ')]) };
          }
          if (job.kind === 'names') {
            const r = await get('/sitemap/' + job.f + '.xml'); if (!r.ok) return { bad: r.status };
            return { names: [...(await r.text()).matchAll(/vividseats\.com\/([^<]*?)-tickets\/performer\/(\d+)/g)].map((m) => [m[2], m[1].split('/').pop().replace(/-/g, ' ')]) };
          }
          const rows = [];
          for (let page = 1, pages = 1; page <= pages && page <= 3; page++) {
            if (page > 1) await nap(8000);
            const r = await get('/hermes/api/v1/productions?' + (job.kind === 'artist' ? 'performerId=' : 'venueId=') + job.vid + '&page=' + page + '&pageSize=50&currency=USD'); if (!r.ok) return { bad: r.status };
            const j = await r.json(); if (!Array.isArray(j.items)) return { bad: 'unexpected answer' };
            pages = j.numberOfPages || 1;
            j.items.forEach((x) => rows.push({ id: String(x.id), vid: x.venue && x.venue.id, at: String(x.localDate || '').slice(0, 16), name: x.name, venue: x.venue && x.venue.name, city: x.venue && x.venue.city, state: x.venue && x.venue.state, base: x.minPrice, aip: x.minAipPrice, med: x.medianPrice, tickets: x.ticketCount, listings: x.listingCount, path: x.webPath }));
          }
          return { rows };
        } catch (e) { return { bad: String(e.message || e) }; }
      } });
      const r = (res && res.result) || { bad: 'no answer' };
      if (job.kind === 'names' || job.kind === 'artist') await rpc('vv_rows_with_key', { p_rows: r.rows || null, p_names: r.names || null, p_file: job.f || null, p_error: r.bad ? 'Vivid answered: ' + r.bad : null, p_pause: [401, 403, 429].includes(r.bad) });
      else await rpc('vv_save_with_key', { p_k: job.k || null, p_vid: job.vid || null, p_rows: r.rows || null, p_venues: r.venues || null, p_error: r.bad ? 'Vivid answered: ' + r.bad : null, p_pause: [401, 403, 429].includes(r.bad) });
    }
  } catch (e) {}
  vvBusy = false;
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') vividDeals(); });
// a Vivid page you opened: keep the prices that are already on it (no extra request)
handlers.vvSeen = async (m) => { if (Array.isArray(m.rows) && m.rows.length) await rpc('vv_rows_with_key', { p_rows: m.rows.slice(0, 300), p_names: null, p_file: null, p_error: null, p_pause: false }); return {}; };
handlers.vividNow = async () => { await vividDeals(); return {}; };

/* ---------- Ticketmaster deals page: the public list of 2-for-1, 4-pack and code offers ----------
   Every 4 hours a background tab opens the deals page, reads its four lists the way the page itself does, and closes.
   If Ticketmaster turns it away or shows a check, it stops for 24 hours. It never signs in, searches or buys. */
const TMD_LISTS = [[48, null], [55, '2for1'], [58, '4pack'], [176, 'TMNTX']], TMD_EVERY = 4 * 3600000;
let tmdBusy = false;
async function tmDeals(force) {
  if (tmdBusy) return; tmdBusy = true;
  let tab = null;
  try {
    const { tmdAt = 0, tmdPause = 0 } = await chrome.storage.local.get(['tmdAt', 'tmdPause']);
    if (Date.now() < tmdPause || Date.now() - tmdAt < (force ? 20 * 60000 : TMD_EVERY)) return;
    await chrome.storage.local.set({ tmdAt: Date.now() });
    tab = await chrome.tabs.create({ url: 'https://www.ticketmaster.com/ticketdeals', active: false, pinned: true });
    await new Promise((res) => { const f = (id, info) => { if (id === tab.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(f); res(); } }; chrome.tabs.onUpdated.addListener(f); setTimeout(res, 45000); });
    await wait(3000);
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', args: [TMD_LISTS], func: async (lists) => {
      const nap = (ms) => new Promise((r) => setTimeout(r, ms)), el = document.createElement('textarea'), dec = (v) => { el.innerHTML = String(v ?? ''); return el.value.trim(); };
      const out = new Map(), offer = (t) => (/2 for 1/i.test(t) ? '2for1' : /4-pack/i.test(t) ? '4pack' : /TMNTX/i.test(t) ? 'TMNTX' : null); let bad = null;
      for (const [id, tag] of lists) {
        if (out.size) await nap(4000);
        let j = null; try { const r = await fetch('/json/search/microsite/event/national?site_tmpl=STYLE_C&page_id=' + id, { credentials: 'include', signal: AbortSignal.timeout(60000) }); if (r.status !== 200) { bad = r.status; break; } j = await r.json(); } catch (e) { bad = bad || 'no list came back'; break; }
        for (const x of (j && j.response && j.response.docs) || []) {
          if (x.VenueCountry && !/^(US|CA)$/.test(x.VenueCountry)) continue;
          const o = tag || offer(x.OfferDescription || ''), had = out.get(x.EventId);
          if (had) { if (o && !had.offers.includes(o)) had.offers.push(o); continue; }
          const pr = String(x.PriceRange || '').split('-').map((v) => parseFloat(v)), at = x.PostProcessedData && x.PostProcessedData.LocalEventDate;
          if (!at || !x.EventId) continue;
          out.set(x.EventId, { id: x.EventId, name: dec(x.EventName || x.ShortEventName), artists: (x.AttractionName || []).map(dec).filter(Boolean).slice(0, 6), genre: dec((x.MinorGenre || [])[0] || (x.Genre || [])[0]), major: dec((x.MajorGenre || [])[0]), venue: dec(x.VenueName), city: dec(x.VenueCity), state: x.VenueState || '', at, lo: pr[0] > 0 ? pr[0] : null, hi: pr[1] > 0 ? pr[1] : pr[0] > 0 ? pr[0] : null, offers: o ? [o] : [], onsale: /^\d{4}-/.test(x.OnsaleOn || '') ? x.OnsaleOn : null });
        }
      }
      return { bad, rows: [...out.values()] };
    } });
    const r = (res && res.result) || { bad: 'the page did not load', rows: [] };
    if ([401, 403, 429].includes(r.bad)) await chrome.storage.local.set({ tmdPause: Date.now() + 24 * 3600000 });
    // a half-read list would make live deals look finished, so only a full read is saved
    await rpc('tmd_save_with_key', { p_rows: r.bad ? null : r.rows, p_error: r.bad ? 'Ticketmaster answered: ' + r.bad : null });
  } catch (e) {} finally { if (tab) chrome.tabs.remove(tab.id).catch(() => {}); tmdBusy = false; }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') tmDeals(); });
handlers.tmdNow = async () => { await tmDeals(true); return {}; };

/* ---------- self-update ----------
   This extension lives in Documents\BusinessHub-Extension. When Claude saves new files there, the extension notices
   (its manifest on disk shows a newer version than the one running), reloads itself and refreshes open Discord tabs. */
async function selfUpdateCheck() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
    const disk = await r.json();
    if (disk.version && disk.version !== chrome.runtime.getManifest().version) {
      const tabs = await chrome.tabs.query({ url: 'https://discord.com/channels/*' });
      await chrome.storage.local.set({ reloadTabsAfterUpdate: tabs.map((t) => t.id) });
      chrome.runtime.reload();
    }
  } catch (e) {}
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'selfupdate') selfUpdateCheck(); });
const scheduleSelf = () => chrome.alarms.create('selfupdate', { delayInMinutes: 1, periodInMinutes: 2 });
chrome.runtime.onInstalled.addListener(async (d) => {
  scheduleSelf();
  if (d.reason === 'update') {
    const { reloadTabsAfterUpdate = [] } = await chrome.storage.local.get('reloadTabsAfterUpdate');
    for (const id of reloadTabsAfterUpdate) chrome.tabs.reload(id).catch(() => {});
    await chrome.storage.local.remove('reloadTabsAfterUpdate');
  }
});
chrome.runtime.onStartup.addListener(scheduleSelf);

/* ---------- near-live drops: a hidden helper page pings every 5 seconds (Lion Checker's own page refreshes every 3) ---------- */
async function ensureTicker() {
  try {
    if (chrome.offscreen && !(await chrome.offscreen.hasDocument())) {
      await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Check the Lion Checker drop feed every few seconds' });
    }
  } catch (e) {}
}
handlers.lcTick = async () => { lcSync(); return {}; };
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') ensureTicker(); });
chrome.runtime.onInstalled.addListener(ensureTicker);
chrome.runtime.onStartup.addListener(ensureTicker);
ensureTicker();
