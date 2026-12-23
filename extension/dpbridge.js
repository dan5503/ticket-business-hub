// Passes the copies from dpcapture.js on to the extension's background.
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || !e.data || e.data.type !== 'dp-seen') return;
  try { chrome.runtime.sendMessage({ type: 'dpSeen', url: e.data.url, body: e.data.body }).catch(() => {}); } catch (err) {}
});
