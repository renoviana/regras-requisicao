'use strict';
// Teste ponta a ponta da versão do Chrome: carrega dist/chrome no Chromium e confere as regras
// contra um servidor local. 127.0.0.1 faz o papel de "outro site" e localhost o de "xpto".
// Uso: node scripts/build-chrome.js && node tests/ui/chrome.e2e.js
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { chromium } = require('playwright');

const EXT = path.join(__dirname, '../../dist/chrome');

const PAGE = `<!doctype html><html><head><script src="/ads/banner.js"></script></head><body><h1>teste</h1></body></html>`;

function server() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/ssr/') || url.pathname.startsWith('/item/')) {
      return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>loja</h1>');
    }
    if (url.pathname === '/page') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    if (url.pathname === '/csp') {
      return res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "script-src 'self'; style-src 'self'" })
        .end('<!doctype html><h1>com csp</h1>');
    }
    if (url.pathname === '/ads/banner.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.__ads = 1;');
    if (url.pathname === '/api/data') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"a":1,"vip":false}');
    if (url.pathname === '/echo') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        url: req.url, body, headers: req.headers,
      })));
      return undefined;
    }
    return res.writeHead(404).end('nada');
  });
}

const cond = (value, extra) => Object.assign({ scope: 'request', key: 'url', operator: 'contains', value }, extra);
const rule = (id, type, conditions, extra) => Object.assign({
  id, name: id, type, enabled: true, conditions, match: 'any', exclusions: [], filters: { resourceTypes: [], methods: [] },
}, extra);

(async () => {
  const srv = server();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const A = `http://127.0.0.1:${port}`; // "outro site"
  const B = `http://localhost:${port}`; // "xpto"

  const rules = [
    rule('bloquear-ads', 'cancel', [cond('/ads/')], { notify: true, exclusions: [cond('localhost', { scope: 'page', key: 'host' })] }),
    rule('redirecionar', 'redirect', [cond('/antigo/(.*)$', { operator: 'regex' })], { destination: `${A}/echo?de=$1` }),
    rule('query', 'queryParam', [cond('/echo?q')], { actions: [{ action: 'add', name: 'debug', value: '1' }] }),
    rule('headers', 'headers', [cond('/echo')], { request: [{ action: 'set', name: 'X-Teste', value: 'ok' }], response: [] }),
    rule('ua', 'userAgent', [cond('*', { operator: 'wildcard' })], { userAgent: 'AgenteTeste/1.0' }),
    rule('resposta', 'response', [cond('/api/data')], { mod: { mode: 'jsonMerge', value: '{"vip":true}' } }),
    rule('corpo', 'requestBody', [cond('/echo')], { filters: { resourceTypes: [], methods: ['POST'] }, mod: { mode: 'replace', value: 'trocado' } }),
    rule('atraso', 'delay', [cond('/api/data?lento')], { delayMs: 800 }),
  ];

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'frr-chrome-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const errors = [];
  sw.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await sw.evaluate((r) => chrome.storage.local.set({ enabled: true, rules: r }), rules);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));

  const resultados = [];
  const confere = (nome, ok, detalhe) => {
    resultados.push(ok);
    console.log(`${ok ? 'ok  ' : 'FALHOU'} ${nome}${detalhe ? ' — ' + detalhe : ''}`);
  };

  // Abre a aba primeiro no site "xpto" para as regras de página já conhecerem a aba.
  await page.goto(`${B}/page`);
  await page.waitForTimeout(800);
  await page.goto(`${B}/page`);
  confere('xpto (localhost): /ads/ liberado pela exceção de página', await page.evaluate(() => window.__ads) === 1);

  await page.goto(`${A}/page`);
  confere('outro site (127.0.0.1): /ads/ bloqueado', await page.evaluate(() => window.__ads) === undefined);
  await page.waitForTimeout(700);
  const toast = await page.evaluate(() => [...document.querySelectorAll('div')].some((d) => d.style.position === 'fixed'));
  confere('aviso de bloqueio aparece na página', toast);

  // Painel do DevTools: o manifest o registra, e o background responde à porta e aos pedidos do painel.
  const extId = new URL(sw.url()).host;
  const manifestDist = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  const devtoolsHtml = fs.readFileSync(path.join(EXT, 'src/devtools/devtools.html'), 'utf8');
  confere('manifest registra o painel, com o shim', manifestDist.devtools_page === 'src/devtools/devtools.html'
    && fs.existsSync(path.join(EXT, 'src/devtools/panel.js')) && devtoolsHtml.includes('../chrome/shim.js'));
  const painel = await ctx.newPage();
  painel.on('pageerror', (e) => errors.push('painel: ' + e.message));
  await painel.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  const tabIdPagina = await painel.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id, `${A}/page`);
  await painel.evaluate((tabId) => {
    window.__avisos = [];
    const porta = chrome.runtime.connect({ name: 'frr-devtools' });
    porta.onMessage.addListener((m) => window.__avisos.push(m));
    porta.postMessage({ type: 'inspecionar', tabId });
  }, tabIdPagina);
  await painel.waitForTimeout(200);
  await page.goto(`${A}/page`);
  await page.evaluate(() => fetch('/echo?q=1'));
  await page.waitForTimeout(500);
  const avisos = await painel.evaluate(() => window.__avisos);
  const bloqueio = avisos.find((m) => m.bloqueada && m.url.includes('/ads/'));
  confere('painel recebe o bloqueio confirmado', !!bloqueio && bloqueio.regras[0].id === 'bloquear-ads' && !bloqueio.regras[0].prevista);
  const previstas = avisos.filter((m) => m.url.includes('/echo?q=1')).flatMap((m) => m.regras.map((r) => r.id));
  confere('painel recebe as regras previstas', previstas.includes('query') && previstas.includes('headers')
    && avisos.filter((m) => !m.bloqueada).every((m) => m.regras.every((r) => r.prevista)), JSON.stringify(previstas));

  const criada = await painel.evaluate(async () => {
    const r = await chrome.runtime.sendMessage({ type: 'frr-criar-regra', rule: {
      id: 'do-painel', type: 'cancel', name: 'do painel', enabled: false, conditions: [], match: 'any', exclusions: [],
      filters: { resourceTypes: [], methods: [] },
    } });
    const { rules: atual } = await chrome.storage.local.get('rules');
    return r.ok && atual.some((x) => x.id === 'do-painel');
  });
  confere('painel cria regra', criada);
  const novaAba = ctx.waitForEvent('page');
  const resp = await painel.evaluate(() => chrome.runtime.sendMessage({
    type: 'frr-abrir-rascunho', rule: { type: 'redirect', name: 'Rascunho do painel', destination: 'https://x.com/' },
  }));
  const opcoesRascunho = await novaAba;
  await opcoesRascunho.waitForLoadState();
  await opcoesRascunho.waitForTimeout(400);
  const nomeRascunho = await opcoesRascunho.inputValue('#editor .title-row input[type=text]');
  confere('rascunho do painel abre nas opções', resp.ok && opcoesRascunho.url().includes('options.html') && nomeRascunho === 'Rascunho do painel', nomeRascunho);
  await opcoesRascunho.close();

  // Cookies pelo background (a mesma mensagem da visão Cookies do painel), com a API real do Chrome.
  const pedir = (m) => painel.evaluate((x) => chrome.runtime.sendMessage(Object.assign({ type: 'frr-cookies' }, x)), Object.assign({ tabId: tabIdPagina }, m));
  const novo = {
    name: 'editado', value: 'pelo-painel', domain: '127.0.0.1', hostOnly: true, path: '/', secure: false, httpOnly: true,
    sameSite: 'lax', session: true,
  };
  let rc = await pedir({ acao: 'gravar', cookie: novo });
  confere('cookies: gravar', rc.ok && rc.cookie.name === 'editado', JSON.stringify(rc));
  const comCookie = await page.evaluate(async () => (await fetch('/echo')).json());
  confere('cookies: o servidor recebe o cookie gravado', String(comCookie.headers.cookie).includes('editado=pelo-painel'), comCookie.headers.cookie);
  rc = await pedir({ acao: 'listar', hosts: [] });
  const listado = rc.ok && rc.cookies.find((c) => c.name === 'editado');
  confere('cookies: listar', !!listado && listado.httpOnly && listado.hostOnly && rc.host === '127.0.0.1', JSON.stringify(rc));
  rc = await pedir({ acao: 'gravar', cookie: Object.assign({}, listado, { name: 'renomeado' }), anterior: listado });
  rc = await pedir({ acao: 'listar', hosts: [] });
  confere('cookies: renomear tira o antigo', rc.cookies.some((c) => c.name === 'renomeado') && !rc.cookies.some((c) => c.name === 'editado'));
  rc = await pedir({ acao: 'importar', texto: 'imp=1; outro=2' });
  confere('cookies: importar header', rc.ok && rc.resultados.every((r) => r.ok), JSON.stringify(rc));
  rc = await pedir({ acao: 'listar', hosts: [] });
  rc = await pedir({ acao: 'excluir', cookies: rc.cookies });
  const semCookie = await page.evaluate(async () => (await fetch('/echo')).json());
  confere('cookies: excluir', rc.ok && rc.excluidos === 3 && !semCookie.headers.cookie, JSON.stringify([rc, semCookie.headers.cookie]));
  await painel.waitForTimeout(500);
  confere('cookies: o painel recebe o aviso de mudança', (await painel.evaluate(() => window.__avisos)).some((m) => m.type === 'cookies-mudaram'));
  await painel.close();

  const echo = await page.evaluate(async () => (await fetch('/echo?q=1')).json());
  confere('query param adicionado', echo.url.includes('debug=1'), echo.url);
  confere('header de requisição definido', echo.headers['x-teste'] === 'ok');
  confere('header User-Agent trocado', echo.headers['user-agent'] === 'AgenteTeste/1.0', echo.headers['user-agent']);
  confere('navigator.userAgent trocado', await page.evaluate(() => navigator.userAgent) === 'AgenteTeste/1.0');

  const red = await page.evaluate(async () => (await fetch('/antigo/abc')).json());
  confere('redirect com grupo $1', red.url === '/echo?de=abc', red.url);

  const data = await page.evaluate(async () => (await fetch('/api/data')).json());
  confere('resposta de fetch mesclada', data.vip === true && data.a === 1, JSON.stringify(data));
  const xhr = await page.evaluate(() => new Promise((res) => {
    const x = new XMLHttpRequest();
    x.open('GET', '/api/data');
    x.onload = () => res(x.responseText);
    x.send();
  }));
  confere('resposta de XHR mesclada', JSON.parse(xhr).vip === true, xhr);

  const post = await page.evaluate(async () => (await fetch('/echo', { method: 'POST', body: 'original' })).json());
  confere('corpo de POST trocado', post.body === 'trocado', post.body);

  const ms = await page.evaluate(async () => {
    const t = performance.now();
    await fetch('/api/data?lento');
    return performance.now() - t;
  });
  confere('atraso aplicado', ms >= 750, `${Math.round(ms)} ms`);

  // Regra desligada não age mais.
  await sw.evaluate(async () => {
    const { rules: r } = await chrome.storage.local.get('rules');
    r[0].enabled = false;
    await chrome.storage.local.set({ rules: r });
  });
  await page.waitForTimeout(800);
  await page.goto(`${A}/page`);
  confere('regra desligada deixa de bloquear', await page.evaluate(() => window.__ads) === 1);

  // Inserir scripts: precisa do interruptor "Permitir scripts do usuário" (ligado pela tela de extensões).
  const st0 = (await sw.evaluate(() => chrome.storage.local.get('chromeStatus'))).chromeStatus;
  confere('sem o interruptor, status userScripts=false', st0.userScripts === false);
  const ext = await ctx.newPage();
  await ext.goto(`chrome://extensions/?id=${extId}`);
  await ext.locator('#allow-user-scripts').click();
  await ext.close();
  sw = ctx.serviceWorkers()[0];
  await sw.evaluate(async (r) => {
    const { rules: atual } = await chrome.storage.local.get('rules');
    await chrome.storage.local.set({ rules: atual.concat([r]) });
  }, rule('inserir', 'insertScript', [cond('/csp')], {
    relaxCsp: true,
    scripts: [
      { kind: 'js', source: 'code', runAt: 'end', value: 'window.__inj = document.querySelector("h1").textContent;' },
      { kind: 'css', source: 'code', runAt: 'start', value: 'h1 { color: rgb(255, 0, 0); }' },
    ],
  }));
  await page.waitForTimeout(1500);
  await page.goto(`${A}/csp`);
  const inj = await page.evaluate(() => ({ js: window.__inj, cor: getComputedStyle(document.querySelector('h1')).color }));
  confere('JS e CSS inseridos em site com CSP', inj.js === 'com csp' && inj.cor === 'rgb(255, 0, 0)', JSON.stringify(inj));

  const status = await sw.evaluate(() => chrome.storage.local.get('chromeStatus'));
  // Userscript (Tampermonkey) importado: o do AliExpress, apontado para o servidor local (@match sem porta).
  const userscript = fs.readFileSync(path.join(__dirname, '../fixtures/aliexpress-skip-bundle.user.js'), 'utf8')
    .replace('https://www.aliexpress.com/*', 'http://localhost/*')
    .replace('`https://www.aliexpress.com/item/${productIds}.html`', '`/item/${productIds}.html`');
  const { regra: doUserscript } = require('../../src/common/userscript.js').paraRegra(userscript, { id: 'userscript', enabled: true });
  await sw.evaluate(async (r) => {
    const { rules: atual } = await chrome.storage.local.get('rules');
    await chrome.storage.local.set({ rules: atual.concat([r]) });
  }, doUserscript);
  await page.waitForTimeout(1500);
  await page.goto(`${B}/ssr/300000512/BundleDeals2?productIds=1005006:12000`);
  await page.waitForURL(/\/item\//, { timeout: 5000 }).catch(() => {});
  confere('userscript importado roda (redireciona para o item)', page.url() === `${B}/item/1005006.html`, page.url());
  await page.goto(`${A}/ssr/x?productIds=9`);
  await page.waitForTimeout(500);
  confere('userscript não roda fora do @match', page.url().startsWith(`${A}/ssr/`), page.url());

  confere('userScripts disponível depois do interruptor', status.chromeStatus.userScripts === true);
  // Seletor de user-agent (a mesma função do popup): Windows (Chrome) só para 127.0.0.1:porta, acima da regra "ua".
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  const seletor = (preset) => sw.evaluate(async (p) => {
    const { rules: atual } = await chrome.storage.local.get('rules');
    await chrome.storage.local.set({ rules: self.FRRUserAgent.aplicar(atual, { alcance: 'site', host: p.host, preset: p.preset }) });
  }, { host: new URL(A).host, preset });
  await seletor({ label: 'Windows (Chrome)', userAgent: WIN });
  await page.waitForTimeout(1500);
  await page.goto(`${A}/page`);
  const uaEcho = await page.evaluate(async () => (await fetch('/echo')).json());
  const nav = await page.evaluate(() => ({
    ua: navigator.userAgent, platform: navigator.platform, vendor: navigator.vendor,
    marcas: navigator.userAgentData && navigator.userAgentData.brands.map((b) => b.brand),
  }));
  confere('seletor: header User-Agent e Client Hints', uaEcho.headers['user-agent'] === WIN
    && uaEcho.headers['sec-ch-ua'] === '"Google Chrome";v="143", "Chromium";v="143", "Not_A Brand";v="24"'
    && uaEcho.headers['sec-ch-ua-platform'] === '"Windows"', JSON.stringify([uaEcho.headers['user-agent'], uaEcho.headers['sec-ch-ua'], uaEcho.headers['sec-ch-ua-platform']]));
  confere('seletor: navigator coerente', nav.ua === WIN && nav.platform === 'Win32' && nav.vendor === 'Google Inc.'
    && JSON.stringify(nav.marcas) === '["Google Chrome","Chromium","Not_A Brand"]', JSON.stringify(nav));
  const tabUA = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id, `${A}/page`);
  confere('seletor: badge UA na aba', (await sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabUA)) === 'UA');
  // Padrão do navegador no site: volta a valer a regra "ua" (sem navegador conhecido: sem Client Hints).
  await seletor(null);
  await page.waitForTimeout(1500);
  await page.goto(`${A}/page`);
  const semSeletor = await page.evaluate(async () => (await fetch('/echo')).json());
  const navDepois = await page.evaluate(() => ({ ua: navigator.userAgent, uad: navigator.userAgentData === undefined }));
  confere('seletor: padrão volta à regra manual, sem Client Hints', semSeletor.headers['user-agent'] === 'AgenteTeste/1.0'
    && !semSeletor.headers['sec-ch-ua'] && navDepois.ua === 'AgenteTeste/1.0' && navDepois.uad, JSON.stringify([semSeletor.headers, navDepois]));

  confere('nenhuma regra recusada pelo Chrome',!Object.keys((status.chromeStatus || {}).errors || {}).length, JSON.stringify(status.chromeStatus));

  // Página de opções do Chrome: abre sem erro e mostra os avisos da plataforma.
  const opt = await ctx.newPage();
  opt.on('pageerror', (e) => errors.push('opções: ' + e.message));
  await opt.goto(`chrome-extension://${extId}/src/options/options.html`);
  await opt.click('#rules li:has-text("resposta")');
  const aviso = await opt.textContent('#editor');
  confere('opções mostram aviso do Chrome', aviso.includes('No Chrome'));

  await ctx.close();
  srv.close();
  fs.rmSync(profile, { recursive: true, force: true });
  if (errors.length) console.log('erros:', errors);
  const falhas = resultados.filter((x) => !x).length;
  console.log(falhas || errors.length ? `${falhas} falha(s)` : 'OK');
  process.exit(falhas || errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
