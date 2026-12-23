// Runs in the DataPLT page: when the page loads one of its own lists, hand a copy of the answer to the extension.
// It never makes a request of its own and never touches your sign-in.
(() => {
  const WANT = /\/api\/(events|sales-chart|exchanges|ticketmetric\/events|shows-on-sale(\/live)?|presale-sheet)(\?|$)/;
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      const u = new URL(url, location.href);
      if (String(method).toUpperCase() === 'GET' && u.origin === location.origin && WANT.test(u.pathname + u.search)) this.addEventListener('load', () => {
        try { if (this.status === 200) window.postMessage({ type: 'dp-seen', url: u.pathname + u.search, body: this.responseType === 'json' ? this.response : JSON.parse(this.responseText) }, location.origin); } catch (e) {}
      });
    } catch (e) {}
    return open.apply(this, arguments);
  };
})();
