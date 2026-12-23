// Hidden helper page: keeps the Lion Checker loop alive, and slims seat maps (needs a real page to read SVG).
setInterval(() => { chrome.runtime.sendMessage({ type: 'lcTick' }).catch(() => {}); }, 5000);

function slim(t) {
  const d = new DOMParser().parseFromString(t, 'image/svg+xml'), r = d.documentElement;
  const vb = (r.getAttribute('viewBox') || '0 0 10240 7680').split(/[\s,]+/).map(Number), sg = r.hasAttribute('data-sg-map');
  const rnd = (s) => (/\.\d+\.\d/.test(s) ? s : s.replace(/-?\d+\.\d+/g, (n) => String(Math.round(+n))));
  const tf = (e) => { const o = []; while (e && e !== r && e.getAttribute) { const x = e.getAttribute('transform'); if (x) o.unshift(x); e = e.parentNode; } return o.join(' '); };
  const sh = [], tx = [];
  d.querySelectorAll('path').forEach((e) => {
    const id = e.id || '', cls = e.getAttribute('class') || '', p = e.getAttribute('d');
    if (!p || (!sg && !id && !/outline|stage/i.test(cls))) return;
    const fill = (e.getAttribute('fill') || '').toLowerCase(), sec = sg ? !!e.closest('#sections-container') : fill === '#ffffff';
    // x = stage, s = section, f = playing field, o = outer shape, g = everything else
    const k = /stage|ring$/i.test(id + ' ' + cls) ? 'x' : sec && !/inactive/i.test(id) ? 's' : sg && fill === '#ffffff' ? 'o' : sg && !cls && !sec && /^#/.test(fill) ? 'f' : 'g';
    const a = [id, k, rnd(p)], m = tf(e); if (m) a.push(m); sh.push(a);
  });
  const grp = sg ? d.querySelector('g.sg-lz') || d.querySelector('#labels-container') || d : d;
  grp.querySelectorAll('text').forEach((e) => {
    const s = e.textContent.trim(); if (!s || s.length > 24 || tx.length > 400) return;
    const ts = e.querySelector('tspan'), g = (n) => +(e.getAttribute(n) || (ts && ts.getAttribute(n)) || 0);
    const a = [Math.round(g('x')), Math.round(g('y')), Math.round(+(e.getAttribute('font-size') || 120)), s], m = tf(e); if (m) a.push(m); tx.push(a);
  });
  return { vb, sg, sh, tx };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type !== 'slimMap') return;
  try { reply({ body: slim(msg.svg) }); } catch (e) { reply({ err: String(e) }); }
});
