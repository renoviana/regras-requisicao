/*
 * Service worker do Chrome (MV3).
 * - Instala as regras como regras de sessão do declarativeNetRequest (compile.js).
 * - Acompanha a URL de cada aba e recompila quando uma regra depende da página.
 * - Registra os userScripts (inserir scripts e navigator.userAgent) quando a opção está ligada.
 * - Detecta bloqueios (net::ERR_BLOCKED_BY_CLIENT) e manda o aviso para a aba.
 * - Atende o painel "Regras" do DevTools: regras que agiram em cada requisição e rascunhos para o editor.
 */
'use strict';

importScripts('/src/common/core.js', '/src/common/engine.js', '/src/common/cookies.js', '/src/common/useragent.js', '/src/chrome/compile.js');

const C = self.FRRCore;
const E = self.FRREngine;
const P = self.FRRChrome;
const DNR = chrome.declarativeNetRequest;

const tabUrls = new Map();
let state = { enabled: true, rules: [] };
let chain = Promise.resolve();
let lastDnrKey = null;

function schedule(fn) {
  chain = chain.then(fn).catch((e) => console.error('[regras]', e));
  return chain;
}

function activeRules() {
  return state.enabled ? state.rules.filter((r) => r.enabled !== false) : [];
}

async function loadState() {
  const d = await chrome.storage.local.get({ enabled: true, rules: [] });
  state = { enabled: d.enabled, rules: d.rules.map(C.normalizeRule) };
}

async function setStatus(patch) {
  const { chromeStatus } = await chrome.storage.local.get({ chromeStatus: {} });
  const next = Object.assign({}, chromeStatus, patch);
  if (JSON.stringify(next) !== JSON.stringify(chromeStatus)) await chrome.storage.local.set({ chromeStatus: next });
}

// ---------- declarativeNetRequest ----------
async function installDnr(force) {
  const groups = P.compileAll(activeRules(), tabUrls);
  const key = JSON.stringify(groups);
  if (!force && key === lastDnrKey) return;
  lastDnrKey = key;
  await chrome.storage.session.set({ lastDnrKey: key });

  const existing = (await DNR.getSessionRules()).map((r) => r.id);
  const all = groups.flatMap((g) => g.dnr);
  const errors = {};
  try {
    await DNR.updateSessionRules({ removeRuleIds: existing, addRules: all });
  } catch (e) {
    // Uma regra inválida derruba o lote inteiro: instala uma por uma para achar a culpada.
    await DNR.updateSessionRules({ removeRuleIds: existing });
    for (const g of groups) {
      if (!g.dnr.length) continue;
      try {
        await DNR.updateSessionRules({ addRules: g.dnr });
      } catch (err) {
        errors[g.ruleId] = String((err && err.message) || err);
      }
    }
  }
  await setStatus({ errors });
}

// ---------- userScripts ----------
let coreSource = null;

// O núcleo vai embutido no código: o Chrome injeta cada arquivo uma vez por frame, e o core.js
// da ponte (content script) faria o do userScript ser pulado.
async function getCoreSource() {
  if (!coreSource) coreSource = await (await fetch(chrome.runtime.getURL('src/common/core.js'))).text();
  return coreSource;
}

async function syncUserScripts() {
  let available = false;
  try {
    await chrome.userScripts.getScripts();
    available = true;
  } catch (e) {
    /* API desligada: falta "Permitir scripts do usuário" */
  }
  if (available) {
    const core = await getCoreSource();
    await chrome.userScripts.unregister();
    const uas = activeRules().filter((r) => r.type === 'userAgent' && r.userAgent);
    const list = activeRules()
      .filter((r) => (r.type === 'insertScript' && (r.scripts || []).some((s) => s && s.value)) || (r.type === 'userAgent' && r.userAgent))
      .map((r) => ({
        id: 'frr-' + r.id,
        matches: ['<all_urls>'],
        allFrames: true,
        runAt: 'document_start',
        world: 'MAIN',
        js: [{ code: core + '\n' + P.userScriptCode(r, uas.slice(0, uas.indexOf(r))) }],
      }));
    if (list.length) await chrome.userScripts.register(list);
  }
  await setStatus({ userScripts: available });
}

function updateBadge() {
  const n = activeRules().length;
  chrome.action.setBadgeBackgroundColor({ color: state.enabled ? '#1f6feb' : '#6e7681' });
  chrome.action.setBadgeText({ text: state.enabled ? (n ? String(n) : '') : 'OFF' });
  badgeUATodas().catch(() => {});
}

// ---------- badge "UA" por aba ----------
// Onde uma regra de user-agent vale para a página da aba, o ícone mostra "UA" (no lugar do número de regras) e o
// título diz qual. Recalculado ao navegar e quando as regras mudam.
function badgeUA(tabId, url) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  const r = globalThis.FRRUserAgent.efetiva(activeRules(), url);
  const acao = chrome.action;
  try {
    Promise.resolve(acao.setBadgeText({ tabId, text: r ? 'UA' : null })).catch(() => {});
    Promise.resolve(acao.setTitle({ tabId, title: r ? `Regras de Requisição · User-Agent: ${r.preset || r.name}` : 'Regras de Requisição' })).catch(() => {});
  } catch (e) {
    /* aba fechada no meio */
  }
}

async function badgeUATodas() {
  for (const t of await chrome.tabs.query({})) badgeUA(t.id, t.url);
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status) badgeUA(tabId, tab.url);
});

async function rebuildAll() {
  await loadState();
  await installDnr(true);
  await syncUserScripts();
  updateBadge();
}

// ---------- URL das abas ----------
function pageDependent() {
  return activeRules().some(P.dependsOnPage);
}

function setTabUrl(tabId, url) {
  if (tabId < 0 || tabUrls.get(tabId) === url) return;
  tabUrls.set(tabId, url);
  if (pageDependent()) schedule(() => installDnr(false));
}

const ready = (async () => {
  await loadState();
  const { lastDnrKey: saved } = await chrome.storage.session.get({ lastDnrKey: null });
  lastDnrKey = saved;
  for (const t of await chrome.tabs.query({})) if (t.url) tabUrls.set(t.id, t.url);
  // O service worker acorda várias vezes: só reinstala se algo mudou desde a última vez.
  await schedule(() => installDnr(false));
  updateBadge();
})();

chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId !== 0) return;
  ready.then(() => setTabUrl(d.tabId, d.url));
  pendingBlocks.delete(d.tabId);
  navigating.set(d.tabId, d.timeStamp);
  const nav = d.timeStamp;
  setTimeout(() => {
    if (navigating.get(d.tabId) === nav) {
      navigating.delete(d.tabId);
      flushBlocks(d.tabId);
    }
  }, NAVIGATION_TIMEOUT_MS);
});
for (const ev of ['onCommitted', 'onHistoryStateUpdated', 'onReferenceFragmentUpdated']) {
  chrome.webNavigation[ev].addListener((d) => {
    if (d.frameId === 0) ready.then(() => setTabUrl(d.tabId, d.url));
  });
}
chrome.webNavigation.onTabReplaced.addListener(({ replacedTabId, tabId }) => {
  tabUrls.delete(replacedTabId);
  chrome.tabs.get(tabId).then((t) => t.url && setTabUrl(tabId, t.url)).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  tabUrls.delete(tabId);
  pendingBlocks.delete(tabId);
  navigating.delete(tabId);
});

// ---------- aviso de bloqueio ----------
const NOTIFY_DEBOUNCE_MS = 200;
const NAVIGATION_TIMEOUT_MS = 10000;
const pendingBlocks = new Map();
const navigating = new Map();
const notifyTimers = new Map();

function queueBlock(tabId, url, rule) {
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
  chrome.tabs.sendMessage(tabId, { type: 'frr-blocked', items }, { frameId: 0 }).catch(() => {
    pendingBlocks.set(tabId, items.concat(pendingBlocks.get(tabId) || []).slice(-50));
  });
}

chrome.webRequest.onErrorOccurred.addListener((d) => {
  if (d.error !== 'net::ERR_BLOCKED_BY_CLIENT' || d.tabId < 0) return;
  ready.then(() => {
    // O erro também aparece para bloqueios de outras extensões: só avisa se foi uma regra nossa.
    const r = E.evaluateRequest(activeRules(), detalhes(d));
    if (!r.cancel) return;
    avisarDevtools(d, 'requisicao', r.aplicadas, { bloqueada: true });
    if (d.type !== 'main_frame' && r.blockedBy.notify !== false) queueBlock(d.tabId, d.url, r.blockedBy);
  });
}, { urls: ['<all_urls>'] });

// ---------- painel "Regras" do DevTools (src/devtools/panel.js) ----------
// Como no Firefox, cada painel aberto conecta uma porta com a aba que inspeciona. O DNR não conta ao JS qual regra
// agiu: os bloqueios são confirmados pelo erro acima; as demais regras o motor prevê com os mesmos dados e vão
// marcadas como "prevista". Os listeners abaixo só observam (não bloqueiam) e só trabalham com painel aberto.
const devtoolsPorts = new Map(); // tabId -> Set(port)

function detalhes(d) {
  return { url: d.url, type: d.type, method: d.method, documentUrl: tabUrls.get(d.tabId), requestHeaders: d.requestHeaders, responseHeaders: d.responseHeaders };
}

chrome.runtime.onConnect.addListener((port) => {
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
  const ev = chrome.cookies.onChanged;
  const ligado = ev.hasListener(cookiesMudaram);
  if (devtoolsPorts.size && !ligado) ev.addListener(cookiesMudaram);
  else if (!devtoolsPorts.size && ligado) ev.removeListener(cookiesMudaram);
}

const tratarCookies = self.FRRCookies.criarServico({ cookies: chrome.cookies, tabs: chrome.tabs, plataforma: 'chrome' });

function avisarDevtools(d, fase, aplicadas, extra) {
  const set = devtoolsPorts.get(d.tabId);
  if (!set || !aplicadas || !aplicadas.length) return;
  const regras = extra && extra.bloqueada ? aplicadas : aplicadas.map((r) => Object.assign({}, r, { prevista: true }));
  const msg = Object.assign({
    type: 'regra-agiu', fase, url: d.url, method: d.method, tipo: d.type, quando: Date.now(), regras,
  }, extra);
  for (const port of set) {
    try {
      port.postMessage(msg);
    } catch (e) {
      /* painel fechou no meio */
    }
  }
}

function observar(evento, fase, avaliar, extraInfo) {
  chrome.webRequest[evento].addListener((d) => {
    if (!devtoolsPorts.has(d.tabId)) return;
    ready.then(() => {
      const rules = activeRules();
      if (rules.length) avisarDevtools(d, fase, avaliar(rules, detalhes(d)));
    });
  }, { urls: ['<all_urls>'] }, extraInfo);
}

observar('onBeforeRequest', 'requisicao', (rules, det) => {
  const r = E.evaluateRequest(rules, det);
  return r.cancel ? null : r.aplicadas; // bloqueio vem confirmado pelo onErrorOccurred
});
observar('onSendHeaders', 'headers-requisicao', (rules, det) => {
  const aplicadas = [];
  E.evaluateRequestHeaders(rules, det, aplicadas);
  return aplicadas;
}, ['requestHeaders']);
observar('onResponseStarted', 'headers-resposta', (rules, det) => {
  const aplicadas = [];
  E.evaluateResponseHeaders(rules, det, aplicadas);
  return aplicadas;
}, ['responseHeaders']);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return undefined;
  if (msg.type === 'frr-ready' && sender.tab && sender.frameId === 0) {
    const tabId = sender.tab.id;
    navigating.delete(tabId);
    const items = pendingBlocks.get(tabId) || [];
    pendingBlocks.delete(tabId);
    sendResponse({ items });
    return undefined;
  }
  // Pedidos do painel: criar a regra direto (bloquear) ou abrir um rascunho no editor das opções.
  if (msg.type === 'frr-criar-regra' && msg.rule && msg.rule.type) {
    chrome.storage.local.get({ rules: [] })
      .then(({ rules }) => chrome.storage.local.set({ rules: rules.concat([msg.rule]) }))
      .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'frr-abrir-rascunho' && msg.rule && msg.rule.type) {
    chrome.storage.local.set({ ruleDraft: msg.rule })
      .then(() => chrome.runtime.openOptionsPage())
      .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'frr-cookies') {
    tratarCookies(msg).then(sendResponse);
    return true;
  }
  if (msg.type === 'frr-resync') {
    // A página de opções pede ao abrir: a opção "Permitir scripts do usuário" não gera evento.
    schedule(rebuildAll).then(() => sendResponse({ ok: true }));
    return true;
  }
  return undefined;
});

// ---------- mudanças e ciclo de vida ----------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.rules || changes.enabled)) schedule(rebuildAll);
});
chrome.runtime.onInstalled.addListener(() => schedule(rebuildAll));
chrome.runtime.onStartup.addListener(() => schedule(rebuildAll));
