// Keeps the Lion Checker drop feed close to live: asks the background to check for new drops every 5 seconds.
setInterval(() => { chrome.runtime.sendMessage({ type: 'lcTick' }).catch(() => {}); }, 5000);
