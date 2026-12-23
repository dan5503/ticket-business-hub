// Passes the copies from prcapture.js on to the extension's background.
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || !e.data || e.data.type !== 'pr-seen') return;
  try { chrome.runtime.sendMessage({ type: 'prSeen', path: e.data.path, params: e.data.params, body: e.data.body }).catch(() => {}); } catch (err) {}
});
