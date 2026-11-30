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
  const extId = new URL(sw.url()).host;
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
  confere('userScripts disponível depois do interruptor', status.chromeStatus.userScripts === true);
  confere('nenhuma regra recusada pelo Chrome', !Object.keys((status.chromeStatus || {}).errors || {}).length, JSON.stringify(status.chromeStatus));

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
