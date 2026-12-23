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
   Uses your own Lion Checker login in this Chrome (read-only). Every minute: read the restock feed, send new drops to the hub,
   then check Vivid Seats for the few the hub flags as possible buys (a drop is only a buy if Vivid isn't already cheaper). */
const LC = 'https://lionchecker.primelioninc.com';
let lcMetaMem = null, lcMetaAt = 0, lcBusy = false, lcLastMem = 0;
const vividCache = new Map(); // productionId -> { at, tickets }

async function lcJson(path) {
  const r = await fetch(LC + path, { credentials: 'include', cache: 'no-store', redirect: 'manual' });
  if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403 || r.status === 302) throw new Error('signin');
  if (!r.ok) throw new Error('Lion Checker http ' + r.status);
  return r.json();
}
async function lcMeta() {
  if (lcMetaMem && Date.now() - lcMetaAt < 6 * 3600e3) return lcMetaMem;
  const st = await lcJson('/api/state?include=meta');
  const c = st.cols || [], ix = (n) => c.indexOf(n), m = {};
  for (const ev of st.events || []) {
    m[ev[ix('event_id')]] = { label: ev[ix('label')], artist: ev[ix('artist')], venue: ev[ix('venue')], city: ev[ix('city')], state: ev[ix('state')],
      date: ev[ix('event_date')], time: ev[ix('event_time')], vivid: ev[ix('vivid_url')], stubhub: ev[ix('stubhub_url')], seatgeek: ev[ix('seatgeek_url')], segment: ev[ix('segment')] };
  }
  lcMetaMem = m; lcMetaAt = Date.now();
  return m;
}
const lcSource = (id) => (/^SG/i.test(id) ? 'seatgeek' : /^AX/i.test(id) ? 'axs' : 'ticketmaster');
function lcRow(x, meta) {
  const ev = meta[x.event_id] || {};
  const seats = Array.isArray(x.seats) ? x.seats : [];
  const prices = Object.values(x.seat_prices || {}).map(Number).filter((n) => n > 0);
  const [section, row] = (seats[0] || '').split(':');
  const src = lcSource(x.event_id);
  return {
    event_id: x.event_id, revision: x.revision, ts: x.ts, label: x.label || ev.label, artist: ev.artist || null,
    venue: ev.venue || null, city: ev.city || null, state: ev.state || null, event_date: ev.date || null, event_time: ev.time || null,
    source: src, section: section || null, row_name: row || null, seats, qty: x.released || seats.length || null,
    price: prices.length ? Math.min(...prices) / 100 : null, available: x.available ?? null,
    vivid_url: ev.vivid || null, stubhub_url: ev.stubhub || null, seatgeek_url: ev.seatgeek || null,
    offer_type: Object.values(x.seat_types || {})[0] || null, segment: ev.segment || null,
    buy_link: src === 'ticketmaster' ? 'https://www.ticketmaster.com/event/' + x.event_id : src === 'seatgeek' ? (ev.seatgeek || null) : null
  };
}
// "310" -> level 3, "Section 214"/"C214" -> level 2, "Floor A"/"GA" -> F
const secNum = (s) => { const m = String(s || '').match(/(\d{1,4})/); return m ? Number(m[1]) : null; };
const secLevel = (s) => { const n = secNum(s); return n == null || n < 100 ? 'F' : String(Math.floor(n / 100)); };
// Vivid only answers its own pages, so the check runs inside a Vivid tab (a quiet background tab is opened once if none is open).
let vividTabId = null;
async function vividTab() {
  if (vividTabId != null) { try { const t = await chrome.tabs.get(vividTabId); if (t && /vividseats\.com/.test(t.url || '')) return vividTabId; } catch (e) {} }
  const open = await chrome.tabs.query({ url: 'https://www.vividseats.com/*' });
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
async function lcSync() {
  if (lcBusy) return;
  lcBusy = true;
  try {
    const { lcLastTs = 0 } = await chrome.storage.local.get('lcLastTs');
    const since = Math.max(lcLastMem, lcLastTs || Date.now() / 1000 - 15 * 60); // first run: last 15 minutes
    const meta = await lcMeta();
    let items = [], url = '/api/restocks?limit=50';
    for (let page = 0; page < 4; page++) {
      const d = await lcJson(url);
      const rs = d.restocks || [];
      items.push(...rs.filter((x) => x.ts > since));
      if (!rs.length || rs[rs.length - 1].ts <= since || !d.next) break;
      url = '/api/restocks?limit=50&before_ts=' + d.next.ts;
    }
    const rows = items.filter((x) => (x.type || 'restock') === 'restock' && (x.seats || []).length).map((x) => lcRow(x, meta)).filter((r) => r.price);
    if (items.length) { lcLastMem = Math.max(lcLastMem, ...items.map((x) => x.ts)); await chrome.storage.local.set({ lcLastTs: lcLastMem }); }
    await chrome.storage.local.set({ lcStatus: { ok: true, at: Date.now(), seen: items.length } });
    if (!rows.length) return;
    const res = await rpc('ingest_lc_with_key', { p_rows: rows });
    const checks = (res && res.check) || [];
    if (!checks.length) return;
    const out = [];
    for (const c of checks) out.push(await vividCheck(c)); // one at a time, to be gentle with Vivid
    await rpc('lc_vivid_with_key', { p_rows: out });
  } catch (e) {
    await chrome.storage.local.set({ lcStatus: { ok: false, at: Date.now(), error: e.message } });
  } finally { lcBusy = false; }
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lc') lcSync(); });
const scheduleLc = () => chrome.alarms.create('lc', { delayInMinutes: 0.5, periodInMinutes: 1 });
chrome.runtime.onInstalled.addListener(scheduleLc);
chrome.runtime.onStartup.addListener(scheduleLc);
handlers.lcSync = async () => { await lcSync(); const { lcStatus } = await chrome.storage.local.get('lcStatus'); return { result: lcStatus }; };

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
