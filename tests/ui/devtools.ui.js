'use strict';
// Painel "Regras" do DevTools (src/devtools/panel.html) no Chromium, com a API de DevTools, a porta do background e
// o runtime.sendMessage simulados; e a página de opções abrindo o rascunho que o painel manda.
// Uso: node tests/ui/devtools.ui.js
const path = require('node:path');
const { chromium } = require('playwright');

const PAINEL = 'file://' + path.join(__dirname, '../../src/devtools/panel.html');
const OPCOES = 'file://' + path.join(__dirname, '../../src/options/options.html');

const SHIM_PAINEL = `
  window.__msgs = []; window.__postados = [];
  const reqs = [], navs = [], porta = [], quedas = [];
  window.browser = {
    devtools: {
      inspectedWindow: { tabId: 7 },
      panels: { themeName: 'dark', onThemeChanged: { addListener() {} } },
      network: { onRequestFinished: { addListener: (f) => reqs.push(f) }, onNavigated: { addListener: (f) => navs.push(f) } },
    },
    runtime: {
      connect: () => ({
        postMessage: (m) => window.__postados.push(m),
        onMessage: { addListener: (f) => porta.push(f) },
        onDisconnect: { addListener: (f) => quedas.push(f) },
      }),
      sendMessage: async (m) => { window.__msgs.push(m); return { ok: true }; },
    },
  };
  window.__req = (e) => reqs.forEach((f) => f(e));
  window.__nav = () => navs.forEach((f) => f('https://site.com/'));
  window.__aviso = (m) => porta.forEach((f) => f(m));
  window.__derrubar = () => quedas.splice(0).forEach((f) => f());
  window.__entrada = (method, url, status, mime, corpo, enviado) => ({
    request: {
      method, url, postData: enviado ? { text: enviado } : undefined,
      headers: enviado ? [{ name: ':authority', value: 'site.com' }, { name: 'Content-Type', value: 'application/json' }, { name: 'Cookie', value: 's=1' }] : [],
    },
    response: { status, content: { mimeType: mime, size: (corpo || '').length } },
    time: 42,
    getContent: async () => [corpo, mime],
  });
`;

(async () => {
  const browser = await chromium.launch();
  const erros = [];
  const resultados = [];
  const confere = (nome, ok, detalhe) => {
    resultados.push(ok);
    console.log(`${ok ? 'ok  ' : 'FALHOU'} ${nome}${detalhe ? ' — ' + detalhe : ''}`);
  };

  const ctx = await browser.newContext({ viewport: { width: 1100, height: 500 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(e.message));
  await p.addInitScript(SHIM_PAINEL);
  await p.goto(PAINEL);

  confere('conecta a porta com a aba inspecionada', JSON.stringify(await p.evaluate(() => window.__postados)) === '[{"type":"inspecionar","tabId":7}]');
  confere('tema do DevTools aplicado', (await p.evaluate(() => document.documentElement.dataset.tema)) === 'dark');

  // Aviso de regra chega antes de a requisição terminar; a requisição bloqueada só existe pelo aviso.
  await p.evaluate(() => {
    window.__aviso({ type: 'regra-agiu', url: 'https://site.com/app.js?v=3', regras: [{ id: 'r1', name: 'Redirecionar app', type: 'redirect' }] });
    window.__req(window.__entrada('GET', 'https://site.com/app.js?v=3', 200, 'text/javascript', 'x()'));
    window.__aviso({ type: 'regra-agiu', bloqueada: true, url: 'https://ads.com/banner.js', method: 'GET', tipo: 'script', regras: [{ id: 'b1', name: 'Bloquear anúncios', type: 'cancel' }] });
    window.__req(window.__entrada('POST', 'https://site.com/api/usuario?id=1', 200, 'application/json', '{"nome":"a","vip":false}', '{"id":1}'));
  });
  await p.waitForTimeout(100);
  const linhas = await p.$$eval('#linhas tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
  confere('três linhas na ordem', linhas.length === 3, JSON.stringify(linhas.map((l) => l[3])));
  confere('regra que agiu aparece na linha', linhas[0][4] === 'Redirecionar app' && linhas[0][2] === 'js');
  confere('requisição bloqueada vira linha própria', linhas[1][1] === 'bloqueada' && linhas[1][4] === 'Bloquear anúncios');
  confere('json, tamanho e tempo', linhas[2][2] === 'json' && linhas[2][5] === '24 B' && linhas[2][6] === '42 ms');

  await p.fill('#filtro', 'api');
  await p.waitForTimeout(50);
  confere('filtro', (await p.$$('#linhas tr')).length === 1 && (await p.textContent('#conta')) === '1 de 3');
  await p.fill('#filtro', '');

  // Menu de contexto: bloquear a URL cria a regra na hora, casando a URL com qualquer query.
  await p.click('#linhas tr:nth-child(1) td.c-url', { button: 'right' });
  const itensGet = await p.$$eval('#menu button', (bs) => bs.map((b) => b.textContent));
  confere('GET não oferece editar corpo', !itensGet.includes('Editar corpo da requisição…') && itensGet.includes('Editar resposta…'));
  await p.click('#menu button:has-text("Bloquear esta URL")');
  await p.waitForTimeout(50);
  let msg = (await p.evaluate(() => window.__msgs)).pop();
  confere('bloquear esta URL cria a regra', msg.type === 'frr-criar-regra' && msg.rule.type === 'cancel'
    && JSON.stringify(msg.rule.conditions.map((c) => [c.operator, c.value])) === JSON.stringify([['equals', 'https://site.com/app.js'], ['wildcard', 'https://site.com/app.js?*']])
    && msg.rule.name === 'Bloquear site.com/app.js', JSON.stringify(msg.rule.conditions));
  confere('aviso de regra criada', (await p.textContent('#aviso')).includes('Regra criada'));
  confere('menu fecha depois da ação', await p.isHidden('#menu'));

  await p.click('#linhas tr:nth-child(1) td.c-url', { button: 'right' });
  await p.click('#menu button:has-text("Bloquear o domínio")');
  await p.waitForTimeout(50);
  msg = (await p.evaluate(() => window.__msgs)).pop();
  confere('bloquear o domínio', msg.rule.conditions.length === 1 && msg.rule.conditions[0].key === 'host' && msg.rule.conditions[0].value === 'site.com');

  // Editar resposta abre o editor com o corpo real, JSON formatado e o Content-Type.
  await p.click('#linhas tr:nth-child(3) td.c-url', { button: 'right' });
  const itensPost = await p.$$eval('#menu button', (bs) => bs.map((b) => b.textContent));
  await p.click('#menu button:has-text("Editar resposta…")');
  await p.waitForTimeout(50);
  msg = (await p.evaluate(() => window.__msgs)).pop();
  confere('editar resposta manda o rascunho com o corpo', msg.type === 'frr-abrir-rascunho' && msg.rule.type === 'response'
    && msg.rule.mod.value === '{\n  "nome": "a",\n  "vip": false\n}' && msg.rule.mod.contentType === 'application/json'
    && msg.rule.filters.resourceTypes.length === 0);

  confere('POST oferece editar corpo', itensPost.includes('Editar corpo da requisição…'));
  await p.click('#linhas tr:nth-child(3) td.c-url', { button: 'right' });
  await p.click('#menu button:has-text("Editar corpo da requisição…")');
  await p.waitForTimeout(50);
  msg = (await p.evaluate(() => window.__msgs)).pop();
  confere('editar corpo leva o que foi enviado e o método', msg.rule.type === 'requestBody' && msg.rule.mod.value === '{"id":1}'
    && JSON.stringify(msg.rule.filters.methods) === '["POST"]');

  // Detalhes (vindos do request2code): código, resposta, filtro por tipo e divisor.
  confere('sem clique, sem detalhes', await p.isHidden('#detalhes'));
  await p.click('#linhas tr:nth-child(3) td.c-url');
  confere('clique abre os detalhes', await p.isVisible('#detalhes') && (await p.textContent('#urlDetalhe')) === 'https://site.com/api/usuario?id=1');
  let codigo = await p.textContent('#codigo');
  confere('código em Python por padrão', codigo.startsWith('import requests') && codigo.includes('requests.post(') && codigo.includes('json_data = {')
    && codigo.includes('cookies = {') && !codigo.includes(':authority'), codigo.split('\n')[0]);
  confere('código com realce', (await p.$$('#codigo span.str')).length > 0);
  await p.click('#linguagens button:has-text("cURL")');
  codigo = await p.textContent('#codigo');
  confere('troca para cURL', codigo.startsWith('curl -X POST') && codigo.includes('-b "s=1"'));
  await p.click('#copiarCodigo');
  await p.waitForTimeout(100);
  const copiado = await p.evaluate(() => navigator.clipboard.readText());
  confere('copiar código', copiado === codigo && (await p.textContent('#copiarCodigo')).includes('Copiado'));
  confere('linguagem lembrada', (await p.evaluate(() => localStorage.getItem('frr.painel.linguagem'))) === 'curl');

  await p.click('.abas button:has-text("Resposta")');
  await p.waitForTimeout(100);
  confere('resposta formatada', (await p.textContent('#respostaTexto')) === '{\n  "nome": "a",\n  "vip": false\n}'
    && (await p.textContent('#statusResposta')).includes('200') && (await p.textContent('#statusResposta')).includes('application/json'));
  await p.click('#modos button:has-text("Árvore")');
  confere('árvore do JSON', await p.isVisible('#respostaArvore') && (await p.$$('#respostaArvore .jt-key')).length === 2);
  await p.click('#respostaArvore .jt-toggle');
  confere('árvore recolhe', (await p.textContent('#respostaArvore .jt-summary')) === '2 chaves' && await p.isVisible('#respostaArvore .jt-summary'));
  await p.click('#modos button:has-text("Raw")');
  confere('resposta raw', (await p.textContent('#respostaTexto')) === '{"nome":"a","vip":false}');

  await p.click('#linhas tr:nth-child(2) td.c-url');
  await p.waitForTimeout(50);
  confere('bloqueada explica que não houve resposta', (await p.textContent('#respostaTexto')).includes('bloqueada pela regra Bloquear anúncios'));
  await p.click('.abas button:has-text("Código")');
  confere('bloqueada também gera código', (await p.textContent('#codigo')).includes('https://ads.com/banner.js'));

  await p.click('#tipos button:has-text("JS")');
  await p.waitForTimeout(50);
  confere('filtro por tipo', (await p.$$('#linhas tr')).length === 2 && (await p.textContent('#conta')) === '2 de 3');
  await p.click('#tipos button:has-text("XHR/Fetch")');
  await p.waitForTimeout(50);
  confere('filtro XHR', (await p.$$('#linhas tr')).length === 1);
  await p.click('#tipos button:has-text("Tudo")');

  const antes = await p.evaluate(() => document.getElementById('lista').getBoundingClientRect().width);
  const caixa = await (await p.$('#divisor')).boundingBox();
  await p.mouse.move(caixa.x + 2, caixa.y + 100);
  await p.mouse.down();
  await p.mouse.move(caixa.x - 150, caixa.y + 100, { steps: 5 });
  await p.mouse.up();
  const depois = await p.evaluate(() => document.getElementById('lista').getBoundingClientRect().width);
  confere('divisor redimensiona', Math.abs(antes - 150 - depois) < 8 && Number(await p.evaluate(() => localStorage.getItem('frr.painel.largura'))) > 0, `${Math.round(antes)} -> ${Math.round(depois)}`);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-detalhes.png') });
  await p.click('#fecharDetalhes');
  confere('fechar detalhes', await p.isHidden('#detalhes'));

  // Esc fecha o menu; navegar limpa; com "Preservar", não.
  await p.click('#linhas tr:nth-child(1) td.c-url', { button: 'right' });
  await p.keyboard.press('Escape');
  confere('Esc fecha o menu', await p.isHidden('#menu'));
  await p.check('#preservar');
  await p.evaluate(() => window.__nav());
  await p.waitForTimeout(50);
  confere('preservar ao navegar', (await p.$$('#linhas tr')).length === 3);
  await p.uncheck('#preservar');
  await p.evaluate(() => window.__nav());
  await p.waitForTimeout(50);
  confere('navegar limpa a lista', (await p.$$('#linhas tr')).length === 0 && await p.isVisible('#vazio'));

  // Chrome: getContent só com callback, regra prevista (selo próprio) e porta que cai quando o service worker dorme.
  await p.evaluate(() => {
    window.__aviso({ type: 'regra-agiu', url: 'https://site.com/cr', regras: [{ id: 'h1', name: 'Header X', type: 'headers', prevista: true }] });
    const e = window.__entrada('GET', 'https://site.com/cr', 200, 'application/json', '');
    e.getContent = (cb) => { setTimeout(() => cb('{"cb":1}', ''), 0); };
    window.__req(e);
  });
  await p.waitForTimeout(50);
  const selo = await p.$('#linhas tr:nth-child(1) .selo.prevista');
  confere('regra prevista com selo próprio', !!selo && (await selo.getAttribute('title')).includes('Prevista'));
  await p.click('#linhas tr:nth-child(1) td.c-url');
  await p.click('.abas button:has-text("Resposta")');
  await p.click('#modos button:has-text("Raw")');
  await p.waitForTimeout(100);
  confere('getContent com callback (Chrome)', (await p.textContent('#respostaTexto')) === '{"cb":1}', await p.textContent('#respostaTexto'));
  await p.click('#fecharDetalhes');
  await p.evaluate(() => window.__derrubar());
  await p.waitForTimeout(700);
  const postados = await p.evaluate(() => window.__postados);
  confere('porta reconecta quando cai', postados.length === 2 && postados[1].tabId === 7);
  await p.evaluate(() => window.__nav());
  if (process.env.SHOT) {
    await p.evaluate(() => {
      window.__aviso({ type: 'regra-agiu', bloqueada: true, url: 'https://securepubads.doubleclick.net/gampad/ads?iu=/123', method: 'GET', tipo: 'script', regras: [{ id: 'b1', name: 'Bloquear anúncios', type: 'cancel' }] });
      window.__req(window.__entrada('GET', 'https://site.com/', 200, 'text/html', '<html></html>'));
      window.__aviso({ type: 'regra-agiu', url: 'https://api.site.com/v1/usuario', regras: [{ id: 'p1', name: 'Simular usuário VIP', type: 'response' }] });
      window.__req(window.__entrada('GET', 'https://api.site.com/v1/usuario', 200, 'application/json', '{"plano":"vip"}'));
      window.__req(window.__entrada('GET', 'https://site.com/app.css', 200, 'text/css', 'body{}'));
      window.__req(window.__entrada('POST', 'https://api.site.com/v1/eventos', 204, 'application/json', ''));
    });
    await p.waitForTimeout(100);
    await p.click('#linhas tr:nth-child(3) td.c-url', { button: 'right' });
    await p.screenshot({ path: process.env.SHOT });
  }
  await p.close();

  // Página de opções: o rascunho do painel abre no editor, não salvo, e sai do storage.
  const o = await browser.newPage();
  o.on('pageerror', (e) => erros.push('opções: ' + e.message));
  await o.addInitScript(`
    window.__store = { enabled: true, rules: [], ruleDraft: {
      type: 'response', name: 'Resposta de site.com/api', id: 'x',
      conditions: [{ scope: 'request', key: 'url', operator: 'equals', value: 'https://site.com/api' }],
      match: 'any', filters: { resourceTypes: [], methods: [] },
      mod: { mode: 'replace', value: '{"ok":true}', contentType: 'application/json' },
    } };
    window.browser = {
      storage: { local: {
        get: async (d) => Object.assign({}, d, JSON.parse(JSON.stringify(window.__store))),
        set: async (o) => Object.assign(window.__store, o),
        remove: async (k) => { delete window.__store[k]; },
      }, onChanged: { addListener() {} } },
      runtime: { getURL: (x) => x, sendMessage: async () => ({}) }, tabs: { create() {} },
    };
  `);
  await o.goto(OPCOES);
  await o.waitForTimeout(200);
  const nome = await o.inputValue('#editor .title-row input[type=text]');
  const corpo = await o.inputValue('#editor textarea');
  const sujo = (await o.textContent('#editor .dirty')).includes('não salvas');
  const saiu = await o.evaluate(() => !('ruleDraft' in window.__store));
  confere('opções abrem o rascunho no editor', nome === 'Resposta de site.com/api' && corpo === '{"ok":true}' && sujo && saiu, `${nome} | ${corpo} | ${sujo} | ${saiu}`);
  await o.click('button.primary:has-text("Salvar")');
  const salvas = await o.evaluate(() => window.__store.rules);
  confere('salvar grava a regra com id novo', salvas.length === 1 && salvas[0].id !== 'x' && salvas[0].type === 'response');

  await browser.close();
  if (erros.length) console.log('erros:', erros);
  const falhas = resultados.filter((x) => !x).length;
  console.log(falhas || erros.length ? `${falhas} falha(s)` : 'OK');
  process.exit(falhas || erros.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
