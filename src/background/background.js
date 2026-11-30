/*
 * Background: liga o motor aos eventos do webRequest e registra os scripts de página.
 *
 * - URL, cancelamento e atraso: onBeforeRequest (blocking; o atraso devolve uma Promise).
 * - Corpo da resposta: filterResponseData (exclusivo do Firefox), anexado no onBeforeRequest.
 * - Headers e user-agent: onBeforeSendHeaders / onHeadersReceived.
 * - Corpo da requisição: hook de fetch/XHR no mundo da página (o webRequest não altera corpo).
 * - Inserir scripts e navigator.userAgent: content script registrado com a configuração embutida.
 */
'use strict';

const E = globalThis.FRREngine;
const C = globalThis.FRRCore;

const PAGE_TYPES = ['requestBody', 'userAgent', 'insertScript'];
const HOOK_ID = 'frr-hook';
const MAX_REDIRECTS = 10;

let state = { enabled: true, rules: [] };
let pageRegistration = null;
let hookRegistered = false;
let syncChain = Promise.resolve();
const redirectCounts = new Map();

function activeRules() {
  return state.enabled ? state.rules.filter((r) => r.enabled !== false) : [];
}

function isWeb(url) {
  return /^(https?|wss?):/i.test(url);
}

async function load() {
  state = await browser.storage.local.get({ enabled: true, rules: [] });
  updateBadge();
  syncChain = syncChain.then(syncPageScripts).catch((e) => console.error('[regras] scripts de página:', e));
  return syncChain;
}

function updateBadge() {
  const n = activeRules().length;
  browser.browserAction.setBadgeBackgroundColor({ color: state.enabled ? '#1f6feb' : '#6e7681' });
  browser.browserAction.setBadgeText({ text: state.enabled ? (n ? String(n) : '') : 'OFF' });
}

async function syncPageScripts() {
  const rules = activeRules().filter((r) => PAGE_TYPES.includes(r.type));

  if (pageRegistration) {
    try {
      await pageRegistration.unregister();
    } catch (e) {
      /* já removido */
    }
    pageRegistration = null;
  }
  if (rules.length) {
    pageRegistration = await browser.contentScripts.register({
      matches: ['<all_urls>'],
      js: [
        { file: '/src/common/core.js' },
        { file: '/src/content/boot.js' },
        { code: `frrBoot(${JSON.stringify({ rules })});` },
      ],
      runAt: 'document_start',
      allFrames: true,
      matchAboutBlank: true,
    });
  }

  const needHook = rules.some((r) => r.type === 'requestBody');
  if (needHook && !hookRegistered) {
    await browser.scripting.registerContentScripts([{
      id: HOOK_ID,
      matches: ['<all_urls>'],
      js: ['src/common/core.js', 'src/page/hook.js'],
      runAt: 'document_start',
      allFrames: true,
      world: 'MAIN',
      persistAcrossSessions: false,
    }]);
    hookRegistered = true;
  } else if (!needHook && hookRegistered) {
    await browser.scripting.unregisterContentScripts({ ids: [HOOK_ID] });
    hookRegistered = false;
  }
}

function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function attachResponseFilter(requestId, rule) {
  let filter;
  try {
    filter = browser.webRequest.filterResponseData(requestId);
  } catch (e) {
    console.warn('[regras] filterResponseData indisponível:', e);
    return;
  }
  const chunks = [];
  filter.ondata = (ev) => chunks.push(new Uint8Array(ev.data));
  filter.onstop = () => {
    const original = concat(chunks);
    let out = original;
    try {
      const text = rule.mod.mode === 'replace' ? '' : new TextDecoder('utf-8').decode(original);
      out = new TextEncoder().encode(C.transformBody(text, rule.mod));
    } catch (e) {
      console.warn(`[regras] "${rule.name}": resposta mantida, transformação falhou:`, e);
    }
    filter.write(out);
    filter.close();
  };
  filter.onerror = () => console.warn('[regras] filtro de resposta:', filter.error);
}

browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    const rules = activeRules();
    if (!rules.length || !isWeb(details.url)) return undefined;
    const r = E.evaluateRequest(rules, details);
    if (r.cancel) return { cancel: true };

    let result;
    if (r.redirectUrl) {
      const n = (redirectCounts.get(details.requestId) || 0) + 1;
      redirectCounts.set(details.requestId, n);
      if (n <= MAX_REDIRECTS) result = { redirectUrl: r.redirectUrl };
      else console.warn('[regras] laço de redirecionamento interrompido:', details.url);
    } else if (r.response) {
      attachResponseFilter(details.requestId, r.response);
    }

    if (r.delay > 0) return new Promise((resolve) => setTimeout(() => resolve(result || {}), r.delay));
    return result;
  },
  { urls: ['<all_urls>'] },
  ['blocking'],
);

browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    const rules = activeRules();
    if (!rules.length || !isWeb(details.url)) return undefined;
    const headers = E.evaluateRequestHeaders(rules, details);
    return headers ? { requestHeaders: headers } : undefined;
  },
  { urls: ['<all_urls>'] },
  ['blocking', 'requestHeaders'],
);

browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    const rules = activeRules();
    if (!rules.length || !isWeb(details.url)) return undefined;
    const headers = E.evaluateResponseHeaders(rules, details);
    return headers ? { responseHeaders: headers } : undefined;
  },
  { urls: ['<all_urls>'] },
  ['blocking', 'responseHeaders'],
);

const forget = (details) => redirectCounts.delete(details.requestId);
browser.webRequest.onCompleted.addListener(forget, { urls: ['<all_urls>'] });
browser.webRequest.onErrorOccurred.addListener(forget, { urls: ['<all_urls>'] });

browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.rules || changes.enabled)) load();
});

(async () => {
  // Registro de uma sessão anterior (recarga da extensão) não pode duplicar o hook.
  try {
    const old = await browser.scripting.getRegisteredContentScripts({ ids: [HOOK_ID] });
    if (old.length) await browser.scripting.unregisterContentScripts({ ids: [HOOK_ID] });
  } catch (e) {
    /* nada registrado */
  }
  await load();
})();
