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
  if (!casoOk) falhas++;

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
  await browser.close();

  console.log(`tipos: ${types.length}, salvas: ${salvas}, testador: ${JSON.stringify(teste)}, erros JS: ${errors.length}`);
  errors.forEach((e) => console.log('  ', e));
  if (falhas || salvas !== types.length || errors.length || !teste.startsWith('Casa')) process.exit(1);
  console.log('OK');
})();
