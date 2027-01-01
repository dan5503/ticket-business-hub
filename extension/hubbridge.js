// Lets your hub's Inventory page see that this extension is installed and ask it to sync the sheet now.
document.documentElement.dataset.hubExtension = '1.2';
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || !e.data || e.data.type !== 'hub-sheet-sync') return;
  chrome.runtime.sendMessage({ type: 'sheetSync' }, (res) => {
    window.postMessage({ type: 'hub-sheet-sync-result', res: res || { ok: false, error: chrome.runtime.lastError?.message || 'No answer' } }, location.origin);
  });
});
// "Check market" was pressed in the hub: look for it right away instead of at the next minute
window.addEventListener('message', (e) => { if (e.source === window && e.origin === location.origin && e.data && (e.data.type === 'hub-market-go' || e.data.type === 'hub-shows-go')) chrome.runtime.sendMessage({ type: e.data.type === 'hub-shows-go' ? 'dpNow' : 'marketNow' }).catch(() => {}); });
window.addEventListener('message', (e) => { if (e.source === window && e.origin === location.origin && e.data && e.data.type === 'hub-tmd-go') chrome.runtime.sendMessage({ type: 'tmdNow' }).catch(() => {}); });
window.addEventListener('message', (e) => { if (e.source === window && e.origin === location.origin && e.data && e.data.type === 'hub-vivid-go') chrome.runtime.sendMessage({ type: 'vividNow' }).catch(() => {}); });
window.addEventListener('message', (e) => { if (e.source === window && e.origin === location.origin && e.data && e.data.type === 'hub-site-check') chrome.runtime.sendMessage({ type: 'siteCheck' }).catch(() => {}); });
// live Lion Checker items, handed to the open hub page the moment the extension sees them
chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'lcfRows') window.postMessage({ type: 'lcf-rows', rows: m.rows }, location.origin); });
