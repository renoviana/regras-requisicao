/*
 * Background: liga o motor aos eventos do webRequest e registra os scripts de página.
 *
 * - URL, cancelamento e atraso: onBeforeRequest (blocking; o atraso devolve uma Promise).
 * - Corpo da resposta: filterResponseData (exclusivo do Firefox), anexado no onBeforeRequest.
 * - Headers e user-agent: onBeforeSendHeaders / onHeadersReceived.
 * - Corpo da requisição: hook de fetch/XHR no mundo da página (o webRequest não altera corpo).
 * - Inserir scripts e navigator.userAgent: content script registrado com a configuração embutida.
 * - Bloqueador por listas de filtros: bloqueador.js, consultado no onBeforeRequest antes das regras.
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

// ---------- aviso de bloqueio na página ----------
// O toast (src/content/toast.js) roda no frame principal de toda página. Bloqueios do mesmo
// tab são agrupados por NOTIFY_DEBOUNCE_MS. Enquanto a aba navega (do main_frame até o toast
// avisar que está pronto), ou se o envio falhar, os bloqueios esperam em `pendingBlocks`.
const NOTIFY_DEBOUNCE_MS = 200;
const NAVIGATION_TIMEOUT_MS = 10000;
const pendingBlocks = new Map(); // tabId -> [{url, rule}]
const navigating = new Map(); // tabId -> requestId do main_frame em andamento
const notifyTimers = new Map(); // tabId -> timeout

function queueBlock(tabId, url, rule) {
  if (tabId < 0) return;
  const list = pendingBlocks.get(tabId) || [];
  list.push({ url, rule: rule.name });
  pendingBlocks.set(tabId, list.slice(-50));
  if (navigating.has(tabId) || notifyTimers.has(tabId)) return;
  notifyTimers.set(tabId, setTimeout(() => flushBlocks(tabId), NOTIFY_DEBOUNCE_MS));
}

function flushBlocks(tabId) {
  notifyTimers.delete(tabId);
  if (navigating.has(tabId)) return;
  const items = pendingBlocks.get(tabId);
  if (!items || !items.length) return;
  pendingBlocks.delete(tabId);
  browser.tabs.sendMessage(tabId, { type: 'frr-blocked', items }, { frameId: 0 }).catch(() => {
    // Página sem o toast ainda (ou que não aceita content script): guarda para o "pronto".
    const again = (pendingBlocks.get(tabId) || []);
    pendingBlocks.set(tabId, items.concat(again).slice(-50));
  });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'frr-ready' || !sender.tab || sender.frameId !== 0) return undefined;
  const tabId = sender.tab.id;
  navigating.delete(tabId);
  const items = pendingBlocks.get(tabId) || [];
  pendingBlocks.delete(tabId);
  return Promise.resolve({ items });
});

browser.tabs.onRemoved.addListener((tabId) => {
  pendingBlocks.delete(tabId);
  navigating.delete(tabId);
  clearTimeout(notifyTimers.get(tabId));
  notifyTimers.delete(tabId);
});

function activeRules() {
  return state.enabled ? state.rules.filter((r) => r.enabled !== false) : [];
}

function isWeb(url) {
  return /^(https?|wss?):/i.test(url);
}

async function load() {
  const data = await browser.storage.local.get({ enabled: true, rules: [] });
  state = { enabled: data.enabled, rules: data.rules.map(C.normalizeRule) };
  updateBadge();
  syncChain = syncChain.then(syncPageScripts).catch((e) => console.error('[regras] scripts de página:', e));
  return syncChain;
}

function updateBadge() {
  const n = activeRules().length;
  browser.browserAction.setBadgeBackgroundColor({ color: state.enabled ? '#1f6feb' : '#6e7681' });
  browser.browserAction.setBadgeText({ text: state.enabled ? (n ? String(n) : '') : 'OFF' });
  badgeUATodas().catch(() => {});
}

// ---------- badge "UA" por aba ----------
// Onde uma regra de user-agent vale para a página da aba, o ícone mostra "UA" (no lugar do número de regras) e o
// título diz qual. Recalculado ao navegar e quando as regras mudam.
function badgeUA(tabId, url) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  const r = globalThis.FRRUserAgent.efetiva(activeRules(), url);
  const acao = browser.browserAction;
  try {
    Promise.resolve(acao.setBadgeText({ tabId, text: r ? 'UA' : null })).catch(() => {});
    Promise.resolve(acao.setTitle({ tabId, title: r ? `Regras de Requisição · User-Agent: ${r.preset || r.name}` : null })).catch(() => {});
  } catch (e) {
    /* aba fechada no meio */
  }
}

async function badgeUATodas() {
  for (const t of await browser.tabs.query({})) badgeUA(t.id, t.url);
}

browser.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status) badgeUA(tabId, tab.url);
});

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

// ---------- painel "Regras" do DevTools (src/devtools/panel.js) ----------
// Cada painel aberto conecta uma porta com o id da aba que ele inspeciona. O background só avisa as regras que
// agiram numa aba com painel aberto, então sem DevTools não há custo nenhum. Requisição bloqueada não chega ao HAR do
// DevTools: é por aqui que o painel a mostra.
const devtoolsPorts = new Map(); // tabId -> Set(port)

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== 'frr-devtools') return;
  let tabId = null;
  port.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'inspecionar' || !Number.isInteger(msg.tabId)) return;
    tabId = msg.tabId;
    if (!devtoolsPorts.has(tabId)) devtoolsPorts.set(tabId, new Set());
    devtoolsPorts.get(tabId).add(port);
    acompanharCookies();
  });
  port.onDisconnect.addListener(() => {
    const set = devtoolsPorts.get(tabId);
    if (!set) return;
    set.delete(port);
    if (!set.size) devtoolsPorts.delete(tabId);
    acompanharCookies();
  });
});

// Visão Cookies do painel: o serviço fica em src/common/cookies.js. O aviso de mudança só fica ligado enquanto há
// painel aberto, e junta as mudanças por 300 ms.
let timerCookies = null;
function cookiesMudaram() {
  if (timerCookies) return;
  timerCookies = setTimeout(() => {
    timerCookies = null;
    for (const set of devtoolsPorts.values()) {
      for (const port of set) {
        try {
          port.postMessage({ type: 'cookies-mudaram' });
        } catch (e) {
          /* painel fechou no meio */
        }
      }
    }
  }, 300);
}
function acompanharCookies() {
  const ev = browser.cookies.onChanged;
  const ligado = ev.hasListener(cookiesMudaram);
  if (devtoolsPorts.size && !ligado) ev.addListener(cookiesMudaram);
  else if (!devtoolsPorts.size && ligado) ev.removeListener(cookiesMudaram);
}

const tratarCookies = globalThis.FRRCookies.criarServico({ cookies: browser.cookies, tabs: browser.tabs, plataforma: 'firefox' });
browser.runtime.onMessage.addListener((msg) => (msg && msg.type === 'frr-cookies' ? tratarCookies(msg) : undefined));

function avisarDevtools(details, fase, aplicadas, extra) {
  const set = devtoolsPorts.get(details.tabId);
  if (!set || !aplicadas || !aplicadas.length) return;
  const msg = Object.assign({
    type: 'regra-agiu', fase, url: details.url, method: details.method, tipo: details.type, quando: Date.now(), regras: aplicadas,
  }, extra);
  for (const port of set) {
    try {
      port.postMessage(msg);
    } catch (e) {
      /* painel fechou no meio */
    }
  }
}

// Pedidos do painel: criar a regra direto (bloquear) ou abrir um rascunho no editor das opções.
browser.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return undefined;
  if (msg.type === 'frr-criar-regra' && msg.rule && msg.rule.type) {
    return browser.storage.local.get({ rules: [] }).then(({ rules }) => {
      rules.push(msg.rule);
      return browser.storage.local.set({ rules }).then(() => ({ ok: true }));
    });
  }
  if (msg.type === 'frr-abrir-rascunho' && msg.rule && msg.rule.type) {
    return browser.storage.local.set({ ruleDraft: msg.rule })
      .then(() => browser.runtime.openOptionsPage())
      .then(() => ({ ok: true }));
  }
  return undefined;
});

browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.type === 'main_frame' && details.tabId >= 0) {
      // Nova página na aba: os avisos da anterior não valem mais.
      const tabId = details.tabId;
      pendingBlocks.delete(tabId);
      const nav = details.requestId;
      navigating.set(tabId, nav);
      // Navegação que vira download (ou página sem content script) nunca manda o "pronto".
      setTimeout(() => {
        if (navigating.get(tabId) === nav) {
          navigating.delete(tabId);
          flushBlocks(tabId);
        }
      }, NAVIGATION_TIMEOUT_MS);
    }
    // Bloqueador (listas de filtros): antes das regras; a requisição bloqueada não chega a elas.
    const filtrada = globalThis.FRRBloqueador && globalThis.FRRBloqueador.decidir(details);
    if (filtrada) {
      if (devtoolsPorts.size) {
        avisarDevtools(details, 'requisicao', [{
          id: 'filtro:' + filtrada.lista, name: `${filtrada.nomeLista}: ${filtrada.filtro}`, type: 'cancel', filtro: filtrada.filtro,
        }], { bloqueada: true });
      }
      return { cancel: true };
    }
    const rules = activeRules();
    if (!rules.length || !isWeb(details.url)) return undefined;
    const r = E.evaluateRequest(rules, details);
    if (devtoolsPorts.size) {
      avisarDevtools(details, 'requisicao', r.aplicadas, r.cancel ? { bloqueada: true } : { redirecionadaPara: r.redirectUrl || undefined });
    }
    if (r.cancel) {
      if (r.blockedBy.notify !== false && details.type !== 'main_frame') queueBlock(details.tabId, details.url, r.blockedBy);
      return { cancel: true };
    }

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
    const aplicadas = devtoolsPorts.has(details.tabId) ? [] : null;
    const headers = E.evaluateRequestHeaders(rules, details, aplicadas);
    if (aplicadas) avisarDevtools(details, 'headers-requisicao', aplicadas);
    return headers ? { requestHeaders: headers } : undefined;
  },
  { urls: ['<all_urls>'] },
  ['blocking', 'requestHeaders'],
);

browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    const rules = activeRules();
    if (!rules.length || !isWeb(details.url)) return undefined;
    const aplicadas = devtoolsPorts.has(details.tabId) ? [] : null;
    const headers = E.evaluateResponseHeaders(rules, details, aplicadas);
    if (aplicadas) avisarDevtools(details, 'headers-resposta', aplicadas);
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
  if (area === 'local') sync.onLocalChange(changes).catch((e) => console.warn('[regras] sincronização:', e));
});

// ---------- sincronização pela assistant_api, com login pelo Google (src/background/sync.js) ----------
const sync = globalThis.FRRSync.createSync({ browser, fetch: (...a) => fetch(...a) });

browser.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('sync-')) return undefined;
  const reply = (p) => p.then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message || String(e) }));
  if (msg.type === 'sync-login') return reply(sync.login(msg.server));
  if (msg.type === 'sync-now') return reply(sync.syncNow());
  if (msg.type === 'sync-logout') return reply(sync.logout());
  if (msg.type === 'sync-redirect-url') return Promise.resolve({ ok: true, url: browser.identity.getRedirectURL() });
  return undefined;
});

setInterval(() => sync.syncNow().catch(() => {}), globalThis.FRRSync.SYNC_INTERVAL_MS);

(async () => {
  // Registro de uma sessão anterior (recarga da extensão) não pode duplicar o hook.
  try {
    const old = await browser.scripting.getRegisteredContentScripts({ ids: [HOOK_ID] });
    if (old.length) await browser.scripting.unregisterContentScripts({ ids: [HOOK_ID] });
  } catch (e) {
    /* nada registrado */
  }
  await load();
  sync.syncNow().catch(() => {});
})();
