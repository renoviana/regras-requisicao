'use strict';
// Teste de interface da página de opções no Chromium do sistema, com a API browser.* falsa.
// Uso: node tests/ui/options.ui.js
const path = require('node:path');
const { chromium } = require('playwright');

const SHIM = `
  window.__store = { enabled: true, rules: [] };
  window.browser = {
    storage: {
      local: {
        get: async (d) => Object.assign({}, d, JSON.parse(JSON.stringify(window.__store))),
        set: async (o) => { Object.assign(window.__store, JSON.parse(JSON.stringify(o))); },
      },
      onChanged: { addListener() {} },
    },
    runtime: { getURL: (p) => p, openOptionsPage() {} },
    tabs: { create() {} },
  };
`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(SHIM);
  await page.goto('file://' + path.join(__dirname, '../../src/options/options.html'));

  const types = await page.$$eval('.type-opt b', (els) => els.map((e) => e.textContent));
  let falhas = 0;
  for (const label of types) {
    await page.click('#new');
    await page.click(`.type-opt:has-text("${label}")`);
    const txt = await page.textContent('#editor');
    // Texto solto direto no editor é um nó que deveria ser elemento (ex.: "null", "[object …]").
    const soltos = await page.$$eval('#editor', ([e]) => [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent));
    const ok = !txt.includes('[object') && !soltos.length && (await page.$('#editor section input, #editor section select'));
    if (!ok) { falhas++; console.log('FALHOU:', label); }
    // preenche a condição, salva e confere que entrou na lista
    await page.fill('#editor section:first-of-type input[type=text]', 'exemplo.com');
    const extra = { 'Redirecionar requisição': 'https://destino/', 'User-Agent': 'UA' }[label];
    if (extra) await page.locator('#editor section').nth(2).locator('input[type=text]').last().fill(extra);
    await page.click('button.primary:has-text("Salvar")');
  }
  const salvas = await page.evaluate(() => window.__store.rules.length);
  await page.fill('#testerUrl', 'https://exemplo.com/x');
  const teste = await page.textContent('#testerOut');

  // Caso do "ads" com exceção para o site xpto, mais uma segunda condição (OU).
  await page.click('#new');
  await page.click('.type-opt:has-text("Cancelar requisição")');
  const cond = page.locator('#editor section').nth(0);
  await cond.locator('input[type=text]').first().fill('ads');
  await cond.locator('button:has-text("+ Condição")').click();
  await cond.locator('input[type=text]').nth(1).fill('tracker');
  const temOuE = await cond.locator('select').first().inputValue();
  const exc = page.locator('#editor section').nth(1);
  await exc.locator('button:has-text("+ Exceção")').click();
  const escopoPadrao = await exc.locator('select').first().inputValue();
  await exc.locator('input[type=text]').fill('xpto');
  await page.fill('#testerUrl', 'https://cdn.com/ads/banner.js');
  await page.fill('#testerPage', 'https://xpto.com.br/home');
  const noXpto = await page.textContent('#testerOut');
  await page.fill('#testerPage', 'https://outro.com/');
  const fora = await page.textContent('#testerOut');
  await page.fill('#testerUrl', 'https://cdn.com/tracker.js');
  const segunda = await page.textContent('#testerOut');
  await page.click('button.primary:has-text("Salvar")');
  const ultima = await page.evaluate(() => window.__store.rules[window.__store.rules.length - 1]);
  const casoOk = temOuE === 'any' && escopoPadrao === 'page' && noXpto.startsWith('Não vale aqui')
    && fora.startsWith('Casa') && segunda.startsWith('Casa') && ultima.conditions.length === 2
    && ultima.exclusions[0].scope === 'page' && ultima.exclusions[0].value === 'xpto' && ultima.notify === true;
  console.log(`caso xpto: ${casoOk ? 'ok' : 'FALHOU'} | ${noXpto} | ${fora} | ${segunda}`);

  // Predefinições próprias de user-agent (também aparecem no seletor do popup).
  await page.click('#rules li:has-text("User-Agent")');
  const uaSec = page.locator('#editor section:has(h3:text-is("Predefinições próprias"))');
  await uaSec.locator('input[type=text]').fill('Meu UA');
  await uaSec.locator('button:has-text("Salvar o valor como predefinição")').click();
  await page.waitForTimeout(100);
  const presets = await page.evaluate(() => window.__store.uaPresets);
  const naLista = await page.$$eval('#editor select option', (os) => os.map((o) => o.textContent));
  await page.locator('#editor section:has(h3:text-is("Predefinições próprias"))').locator('button:has-text("Salvar o valor")').click();
  await page.waitForTimeout(100);
  const repetida = await page.locator('#editor section:has(h3:text-is("Predefinições próprias")) .muted').last().textContent();
  await page.locator('#editor section:has(h3:text-is("Predefinições próprias")) button[aria-label="Excluir Meu UA"]').click();
  await page.waitForTimeout(100);
  const depois = await page.evaluate(() => window.__store.uaPresets);
  const uaOk = presets && presets.length === 1 && presets[0].label === 'Meu UA' && presets[0].userAgent === 'UA'
    && naLista.includes('Meu UA') && repetida.includes('já está') && depois.length === 0;
  console.log(`predefinições próprias de user-agent: ${uaOk ? 'ok' : 'FALHOU'} | ${JSON.stringify(presets)} | ${repetida}`);
  if (!uaOk) falhas++;
  if (!casoOk) falhas++;

  // Userscript (Tampermonkey) colado na janela Nova regra: vira uma regra de Inserir scripts no editor, sem salvar.
  const userscript = require('node:fs').readFileSync(path.join(__dirname, '../fixtures/aliexpress-skip-bundle.user.js'), 'utf8');
  const antesUs = await page.evaluate(() => window.__store.rules.length);
  await page.click('#new');
  await page.fill('#usTexto', 'alert(1)');
  await page.click('#usImportar');
  const usErro = (await page.isVisible('#usErro')) && (await page.textContent('#usErro')).includes('UserScript');
  await page.fill('#usTexto', userscript);
  await page.click('#usImportar');
  const usNome = await page.inputValue('#editor .title-row input[type=text]');
  const usCodigo = await page.$$eval('#editor textarea', (ts) => ts.some((t) => t.value.includes('productIds')));
  await page.click('button.primary:has-text("Salvar")');
  const usRegra = await page.evaluate(() => window.__store.rules[window.__store.rules.length - 1]);
  const usOk = usErro && usNome === 'Aliexpress Skip Bundle Deals' && usCodigo && usRegra.type === 'insertScript'
    && usRegra.conditions[0].operator === 'regex' && (await page.evaluate(() => window.__store.rules.length)) === antesUs + 1;
  console.log(`userscript colado: ${usOk ? 'ok' : 'FALHOU'} | ${usNome} | ${usErro}`);
  if (!usOk) falhas++;

  // Bloqueador (listas de filtros, só Firefox): ligar, adicionar lista, meus filtros e sites liberados.
  const bp = await browser.newPage();
  bp.on('pageerror', (e) => errors.push('bloqueador: ' + e.message));
  await bp.addInitScript(SHIM + `
    window.__msgs = [];
    window.__store.bloqueadorEstado = { total: 1500, compiladoEm: 1, listas: { easylist: { usados: 1200, ignorados: 30, motivos: { '$popup': 30 }, atualizadaEm: 1 } } };
    window.browser.runtime.sendMessage = async (m) => { window.__msgs.push(m); return { ok: true }; };
    window.browser.storage.local.remove = async (k) => { delete window.__store[k]; };
  `);
  await bp.goto('file://' + path.join(__dirname, '../../src/options/options.html'));
  await bp.click('#bloqOpen');
  const listasIniciais = await bp.$$eval('#bloqListas li', (ls) => ls.map((l) => l.textContent));
  await bp.check('#bloqLigado');
  await bp.waitForTimeout(100);
  await bp.fill('#bloqNovaUrl', 'ftp://x');
  await bp.click('#bloqAdicionar');
  const erroUrl = await bp.isVisible('#bloqNovaErro');
  await bp.fill('#bloqNovaUrl', 'https://exemplo.com/minha-lista.txt');
  await bp.press('#bloqNovaUrl', 'Enter');
  await bp.waitForTimeout(100);
  await bp.fill('#bloqMeus', '||ads.com^');
  await bp.fill('#bloqSites', 'https://www.Site.com/pagina\n*.outro.com.br, site.com:8080');
  await bp.click('#bloqSalvar');
  await bp.waitForTimeout(100);
  await bp.click('#bloqListas li:has-text("EasyList") button:has-text("Atualizar")');
  await bp.waitForTimeout(100);
  const b = await bp.evaluate(() => ({ cfg: window.__store.bloqueador, msgs: window.__msgs, linha: document.getElementById('bloqLine').textContent }));
  await bp.click('#bloqListas li:has-text("minha-lista.txt") button[aria-label^="Excluir"]');
  await bp.waitForTimeout(100);
  const depoisExcluir = await bp.evaluate(() => window.__store.bloqueador.listas.length);
  const bOk = listasIniciais.length === 6 && listasIniciais[0].includes('1,2 mil filtros') && erroUrl
    && b.cfg.ligado === true && b.cfg.listas.length === 7 && b.cfg.listas[6].url === 'https://exemplo.com/minha-lista.txt' && b.cfg.listas[6].propria
    && b.cfg.meusFiltros === '||ads.com^' && JSON.stringify(b.cfg.sitesLiberados) === '["www.site.com","outro.com.br","site.com"]'
    && b.msgs.some((m) => m.type === 'frr-bloqueador' && m.acao === 'atualizar' && m.id === 'easylist')
    && b.linha.includes('filtros') && depoisExcluir === 6;
  console.log(`bloqueador: ${bOk ? 'ok' : 'FALHOU'} | ${JSON.stringify(b.cfg && b.cfg.sitesLiberados)} | ${listasIniciais[0]}`);
  if (!bOk) falhas++;
  await bp.close();

  // Aviso de bloqueio (toast.js) numa página comum.
  const site = await browser.newPage();
  await site.setContent('<html><body><h1>site</h1></body></html>');
  await site.evaluate(`
    window.__listeners = [];
    window.browser = { runtime: {
      onMessage: { addListener: (f) => window.__listeners.push(f) },
      sendMessage: async () => ({ items: [{ url: 'https://cdn.com/ads/a.js', rule: 'Bloquear ads' }] }),
    } };
  `);
  await site.addScriptTag({ path: path.join(__dirname, '../../src/content/toast.js') });
  await site.waitForTimeout(100);
  await site.evaluate(() => window.__listeners[0]({ type: 'frr-blocked', items: [{ url: 'https://ads.x.com/p?id=1', rule: 'Bloquear ads' }] }));
  await site.waitForTimeout(300);
  const toastVisivel = await site.evaluate(() => {
    const host = [...document.documentElement.querySelectorAll('div')].find((d) => d.style.position === 'fixed');
    return !!host && getComputedStyle(host).position === 'fixed';
  });
  if (process.env.SHOT) await site.screenshot({ path: process.env.SHOT });
  await site.waitForTimeout(5500);
  const toastSumiu = await site.evaluate(() => ![...document.querySelectorAll('div')].some((d) => d.style.position === 'fixed'));
  console.log(`toast: visível=${toastVisivel} sumiu=${toastSumiu}`);
  if (!toastVisivel || !toastSumiu) falhas++;
  // Sincronização: com browser.identity (Firefox) aparece o botão; login manda o Client ID ao background.
  const sp = await browser.newPage();
  sp.on('pageerror', (e) => errors.push('sync: ' + e.message));
  sp.on('dialog', (d) => d.accept());
  await sp.addInitScript(`
    window.__store = { enabled: true, rules: [], syncConfig: {}, syncStatus: {} };
    window.__msgs = [];
    const listeners = [];
    window.browser = {
      storage: {
        local: {
          get: async (d) => Object.assign({}, d, JSON.parse(JSON.stringify(window.__store))),
          set: async (o) => {
            const changes = {};
            for (const k of Object.keys(o)) changes[k] = { newValue: o[k] };
            Object.assign(window.__store, JSON.parse(JSON.stringify(o)));
            listeners.forEach((l) => l(changes, 'local'));
          },
        },
        onChanged: { addListener: (l) => listeners.push(l) },
      },
      identity: { getRedirectURL: () => 'https://abc123.extensions.allizom.org/' },
      runtime: {
        getURL: (p) => p,
        sendMessage: async (m) => {
          window.__msgs.push(m);
          if (m.type === 'sync-login') {
            await window.browser.storage.local.set({
              syncConfig: { server: m.server, active: true, email: 'pessoa@gmail.com', sessao: 's' },
              syncStatus: { state: 'ok', lastSync: Date.now() },
            });
          }
          return { ok: true };
        },
      },
      tabs: { create() {} },
    };
  `);
  await sp.goto('file://' + path.join(__dirname, '../../src/options/options.html'));
  const botaoVisivel = await sp.isVisible('#syncOpen');
  const linhaAntes = await sp.textContent('#syncLine');
  await sp.click('#syncOpen');
  const redirect = await sp.inputValue('#syncRedirect');
  const sairEscondido = await sp.isHidden('#syncLogout');
  const servidorPadrao = await sp.inputValue('#syncServer');
  await sp.fill('#syncServer', 'https://meu.servidor.com');
  await sp.click('#syncLogin');
  await sp.waitForTimeout(200);
  const msgs = await sp.evaluate(() => window.__msgs);
  const linhaDepois = await sp.textContent('#syncLine');
  const estado = await sp.textContent('#syncState');
  const sairVisivel = await sp.isVisible('#syncLogout');
  if (process.env.SHOT) await sp.screenshot({ path: process.env.SHOT.replace(/\.png$/, '-sync.png') });
  const syncOk = botaoVisivel && linhaAntes === 'Desligada' && redirect === 'https://abc123.extensions.allizom.org/'
    && sairEscondido && servidorPadrao === 'https://renoviana.com.br'
    && msgs.length === 1 && msgs[0].type === 'sync-login' && msgs[0].server === 'https://meu.servidor.com'
    && linhaDepois === 'pessoa@gmail.com' && estado.includes('Conectado como pessoa@gmail.com') && sairVisivel;
  console.log(`sincronização: ${syncOk ? 'ok' : 'FALHOU'} | ${linhaAntes} → ${linhaDepois} | ${estado}`);
  if (!syncOk) falhas++;

  // Sem browser.identity (página da versão do Chrome), o botão não aparece.
  const semSync = !(await page.isVisible('#syncOpen'));
  console.log(`sem identity, sem botão: ${semSync ? 'ok' : 'FALHOU'}`);
  if (!semSync) falhas++;

  await browser.close();

  console.log(`tipos: ${types.length}, salvas: ${salvas}, testador: ${JSON.stringify(teste)}, erros JS: ${errors.length}`);
  errors.forEach((e) => console.log('  ', e));
  if (falhas || salvas !== types.length || errors.length || !teste.startsWith('Casa')) process.exit(1);
  console.log('OK');
})();
