// Runs in the Pricing Portal page: when the page loads your inventory or reports, hand a copy of the answer to the extension.
// It never makes a request of its own, never reads the sign-in page and never touches your password.
(() => {
  const WANT = /^\/api\/(?!.*(auth|login|token|session|user|password))[\w\/-]*(inventor|listing|report|sales|purchase)/i;
  const hand = (url, method, body) => { try { const u = new URL(url, location.href); if (method === 'GET' && u.origin === location.origin && WANT.test(u.pathname) && body && typeof body === 'object') window.postMessage({ type: 'pr-seen', path: u.pathname, params: Object.fromEntries(u.searchParams), body }, location.origin); } catch (e) {} };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.addEventListener('load', () => { try { if (this.status === 200 && WANT.test(new URL(url, location.href).pathname)) hand(url, String(method).toUpperCase(), this.responseType === 'json' ? this.response : JSON.parse(this.responseText)); } catch (e) {} });
    return open.apply(this, arguments);
  };
  const f = window.fetch;
  window.fetch = async function (input, init) {
    const r = await f.apply(this, arguments);
    try { const url = typeof input === 'string' ? input : input.url || String(input), method = String((init && init.method) || input.method || 'GET').toUpperCase(); if (r.ok && method === 'GET' && WANT.test(new URL(url, location.href).pathname)) r.clone().json().then((b) => hand(url, method, b)).catch(() => {}); } catch (e) {}
    return r;
  };
})();
