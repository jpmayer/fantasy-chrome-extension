'use strict';

if (!window.__espnFetchReady) {
  window.__espnFetchReady = true;
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action !== 'fetchEspn') return;
    const opts = { credentials: 'include' };
    if (request.headers) opts.headers = request.headers;
    fetch(request.url, opts)
    .then(res => res.text().then(text => ({ ok: res.ok, text })))
    .then(({ ok, text }) => sendResponse({ ok, text }))
    .catch(err => sendResponse({ ok: false, text: '', error: err.message }));
    return true;
  });
}
