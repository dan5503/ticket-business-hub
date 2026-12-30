// On Vivid Seats pages you open: reads the show prices the page already loaded and saves them to your hub. Asks Vivid for nothing.
try {
  const root = JSON.parse(document.getElementById('__NEXT_DATA__').textContent).props.pageProps, rows = new Map(), todo = [root]; let n = 0;
  while (todo.length && ++n < 60000) {
    const x = todo.pop(); if (!x || typeof x !== 'object') continue;
    if (!Array.isArray(x) && x.id && x.localDate && x.venue && x.venue.id && x.minPrice > 0) rows.set(x.id, { id: String(x.id), vid: x.venue.id, at: String(x.localDate).slice(0, 16), name: x.name, venue: x.venue.name, city: x.venue.city, state: x.venue.state, base: x.minPrice, aip: x.minAipPrice, med: x.medianPrice, tickets: x.ticketCount, listings: x.listingCount, path: x.webPath });
    else for (const k in x) if (x[k] && typeof x[k] === 'object') todo.push(x[k]);
  }
  if (rows.size) chrome.runtime.sendMessage({ type: 'vvSeen', rows: [...rows.values()] }).catch(() => {});
} catch (e) {}
