/*
 * Ponte (mundo isolado, document_start): lê as regras do storage e entrega ao hook do mundo da
 * página por evento DOM. O Chrome não tem cloneInto/wrappedJSObject, e a leitura do storage é
 * assíncrona; o hook segura fetch/XHR até a configuração chegar (com limite de tempo).
 */
'use strict';

(function () {
  const HOOK_TYPES = ['requestBody', 'response', 'delay', 'userAgent'];
  let payload = null;

  function send() {
    if (payload) document.dispatchEvent(new CustomEvent('frr:cfg', { detail: payload }));
  }

  async function load() {
    const { enabled, rules } = await chrome.storage.local.get({ enabled: true, rules: [] });
    const list = enabled
      ? rules.filter((r) => r && r.enabled !== false && HOOK_TYPES.includes(r.type)).map(globalThis.FRRCore.normalizeRule)
      : [];
    payload = JSON.stringify({ rules: list });
    send();
  }

  document.addEventListener('frr:need', send);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.rules || changes.enabled)) load();
  });
  load();
})();
