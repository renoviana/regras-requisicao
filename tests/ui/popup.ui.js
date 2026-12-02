'use strict';
// Teste de interface do popup (seletor de user-agent) no Chromium, com a API browser.* falsa.
// Uso: node tests/ui/popup.ui.js
const path = require('node:path');
const { chromium } = require('playwright');

const POPUP = 'file://' + path.join(__dirname, '../../src/popup/popup.html');

const shim = (url, extra) => `
  window.__store = Object.assign({ enabled: true, rules: [], uaPresets: [] }, ${JSON.stringify(extra || {})});
  window.__recarregadas = [];
  window.browser = {
    storage: { local: {
      get: async (d) => Object.assign({}, d, JSON.parse(JSON.stringify(window.__store))),
      set: async (o) => { Object.assign(window.__store, JSON.parse(JSON.stringify(o))); },
    } },
    tabs: {
      query: async () => [{ id: 3, url: ${JSON.stringify(url)} }],
      reload: async (id) => { window.__recarregadas.push(id); },
      create() {},
    },
    runtime: { getURL: (p) => p, openOptionsPage() {} },
  };
`;

(async () => {
  const browser = await chromium.launch();
  const erros = [];
  const resultados = [];
  const confere = (nome, ok, detalhe) => {
    resultados.push(ok);
    console.log(`${ok ? 'ok  ' : 'FALHOU'} ${nome}${detalhe ? ' — ' + detalhe : ''}`);
  };
  const abrir = async (url, extra, depois) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => erros.push(e.message));
    await p.addInitScript(shim(url, extra) + (depois || ''));
    await p.goto(POPUP);
    await p.waitForTimeout(150);
    return p;
  };
  const store = (p) => p.evaluate(() => window.__store);
  const escolher = async (p, rotulo) => {
    await p.selectOption('#uaPreset', { label: rotulo });
    await p.waitForTimeout(150);
  };

  const p = await abrir('https://www.site.com/app', { uaPresets: [{ id: 'm', label: 'Meu UA', userAgent: 'MeuUA/1.0' }] });
  const opcoes = await p.$$eval('#uaPreset option', (os) => os.map((o) => o.textContent));
  confere('abre em "só este site", padrão', (await p.getAttribute('#uaSite', 'class')).includes('ativo') && (await p.textContent('#uaAtual')) === 'padrão'
    && opcoes[0] === 'Como em todos os sites' && opcoes.includes('iPhone (Safari)') && opcoes.includes('Meu UA'), JSON.stringify(opcoes.slice(0, 3)));
  const grupos = await p.$$eval('#uaPreset optgroup', (gs) => gs.map((g) => `${g.label}:${g.children.length}`));
  confere('predefinições em grupos', grupos.length === 5 && grupos[0].startsWith('Desktop:') && grupos[4] === 'Próprias:1', JSON.stringify(grupos));

  await escolher(p, 'iPhone (Safari)');
  let s = await store(p);
  confere('escolher cria a regra do site', s.rules.length === 1 && s.rules[0].origem === 'seletor' && s.rules[0].uaHost === 'www.site.com'
    && s.rules[0].userAgent.includes('iPhone'));
  confere('mostra o que vale e o botão de recarregar', (await p.textContent('#uaAtual')) === 'iPhone (Safari)' && await p.isVisible('#uaRecarregar')
    && (await p.textContent('#list')).includes('User-Agent: iPhone (Safari) (www.site.com)'));

  await p.click('.ua-alcance button[data-alcance="todos"]');
  confere('alcance geral começa no padrão', (await p.inputValue('#uaPreset')) === ''
    && (await p.$eval('#uaPreset option', (o) => o.textContent)) === 'Padrão do navegador');
  await escolher(p, 'Windows (Chrome)');
  s = await store(p);
  confere('geral entra depois da do site', s.rules.map((r) => r.uaAlcance).join() === 'site,todos');
  confere('o site vence a geral', (await p.textContent('#uaAtual')) === 'iPhone (Safari)');

  await p.click('#uaSite');
  confere('volta a mostrar a escolha do site', (await p.inputValue('#uaPreset')).includes('iPhone'));
  await p.selectOption('#uaPreset', '');
  await p.waitForTimeout(150);
  s = await store(p);
  confere('"como em todos os sites" apaga a do site', s.rules.length === 1 && s.rules[0].uaAlcance === 'todos'
    && (await p.textContent('#uaAtual')) === 'Windows (Chrome)');

  await escolher(p, 'Meu UA');
  s = await store(p);
  confere('predefinição própria', s.rules[0].userAgent === 'MeuUA/1.0' && s.rules[0].preset === 'Meu UA');

  await p.click('#uaRecarregar');
  confere('recarregar a aba', JSON.stringify(await p.evaluate(() => window.__recarregadas)) === '[3]');
  await p.close();

  // Página que não é web: só o alcance geral. Regra manual aparece como tal; aviso do Chrome sem userScripts.
  const manual = {
    id: 'm1', type: 'userAgent', name: 'Minha regra', enabled: true, userAgent: 'X/1', match: 'any', exclusions: [],
    conditions: [{ scope: 'request', key: 'url', operator: 'contains', value: 'site' }], filters: { resourceTypes: [], methods: [] },
  };
  const q = await abrir('about:blank', { chromeStatus: { userScripts: false } });
  confere('página não-web: só todos os sites', await q.isDisabled('#uaSite')
    && (await q.getAttribute('.ua-alcance button[data-alcance="todos"]', 'class')).includes('ativo'));
  confere('aviso sem "Permitir scripts do usuário"', (await q.textContent('#uaAviso')).includes('Permitir scripts do usuário'));
  await q.close();
  const r = await abrir('https://site.com/', { rules: [manual] });
  confere('regra manual aparece como regra', (await r.textContent('#uaAtual')) === 'regra "Minha regra"');
  await r.close();

  // Bloqueador (só Firefox: manifest_version 2): contador da aba e liberar o site.
  const bq = await abrir('https://www.loja.com.br/x', { bloqueador: Object.assign(require('../../src/common/listas.js').configInicial(), { ligado: true }) }, `
    window.browser.runtime.getManifest = () => ({ manifest_version: 2 });
    window.browser.runtime.sendMessage = async () => ({ ok: true, ligado: true, bloqueados: 7 });
  `);
  confere('bloqueador: contador e botão do site', (await bq.textContent('#bloqNum')) === '7' && (await bq.textContent('#bloqSite')) === 'Liberar www.loja.com.br');
  await bq.click('#bloqSite');
  await bq.waitForTimeout(150);
  let sb = await store(bq);
  confere('liberar o site', JSON.stringify(sb.bloqueador.sitesLiberados) === '["www.loja.com.br"]' && await bq.isVisible('#bloqRecarregar')
    && (await bq.textContent('#bloqAviso')).includes('liberado'));
  await bq.click('#bloqSite');
  await bq.waitForTimeout(150);
  sb = await store(bq);
  confere('voltar a bloquear', sb.bloqueador.sitesLiberados.length === 0);
  await bq.uncheck('#bloqLigado');
  await bq.waitForTimeout(150);
  sb = await store(bq);
  confere('desligar pelo popup', sb.bloqueador.ligado === false && !(await bq.isVisible('#bloqConta')) && (await bq.textContent('#bloqAviso')).includes('Desligado'));
  await bq.close();
  const semBloq = await abrir('https://a.com/');
  confere('sem manifest v2 (Chrome), sem seção', !(await semBloq.isVisible('#bloq')));
  await semBloq.close();

  await browser.close();
  if (erros.length) console.log('erros:', erros);
  const falhas = resultados.filter((x) => !x).length;
  console.log(falhas || erros.length ? `${falhas} falha(s)` : 'OK');
  process.exit(falhas || erros.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
