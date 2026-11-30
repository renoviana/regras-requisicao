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
    const ok = !txt.includes('[object') && (await page.$('#editor section input, #editor section select'));
    if (!ok) { falhas++; console.log('FALHOU:', label); }
    // preenche a condição, salva e confere que entrou na lista
    await page.fill('#editor section:first-of-type input[type=text]', 'exemplo.com');
    const extra = { 'Redirecionar requisição': 'https://destino/', 'User-Agent': 'UA' }[label];
    if (extra) await page.locator('#editor section').nth(1).locator('input[type=text]').last().fill(extra);
    await page.click('button.primary:has-text("Salvar")');
  }
  const salvas = await page.evaluate(() => window.__store.rules.length);
  await page.fill('#testerUrl', 'https://exemplo.com/x');
  const teste = await page.textContent('#testerOut');
  await browser.close();

  console.log(`tipos: ${types.length}, salvas: ${salvas}, testador: ${JSON.stringify(teste)}, erros JS: ${errors.length}`);
  errors.forEach((e) => console.log('  ', e));
  if (falhas || salvas !== types.length || errors.length || !teste.startsWith('Casa')) process.exit(1);
  console.log('OK');
})();
