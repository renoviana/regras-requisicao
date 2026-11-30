'use strict';
/*
 * Gera as imagens da Chrome Web Store em store/ a partir da interface real:
 * - 5 capturas de tela 1280x800 (JPEG, sem transparência, como a loja pede);
 * - bloco promocional pequeno 440x280 (obrigatório) e marquise 1400x560 (opcional).
 * Uso: node scripts/store-assets.js
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'store');
const OPTIONS = 'file://' + path.join(ROOT, 'src/options/options.html');
const POPUP = 'file://' + path.join(ROOT, 'src/popup/popup.html');
const ICON = fs.readFileSync(path.join(ROOT, 'icons/icon.svg'), 'utf8');

const cond = (value, extra) => Object.assign({ scope: 'request', key: 'url', operator: 'contains', value }, extra);
const rule = (id, name, type, conditions, extra) => Object.assign({
  id, name, type, enabled: true, conditions, match: 'any', exclusions: [], filters: { resourceTypes: [], methods: [] },
}, extra);

const RULES = [
  rule('ads', 'Bloquear anúncios', 'cancel', [cond('/ads/'), cond('doubleclick.net', { key: 'host' })], {
    notify: true, exclusions: [cond('meusite.com.br', { scope: 'page', key: 'host' })],
  }),
  rule('api', 'API de produção → local', 'redirect', [cond('/^https:\\/\\/api\\.exemplo\\.com\\/(.*)$/', { operator: 'regex' })], {
    destination: 'http://localhost:3000/$1',
  }),
  rule('vip', 'Simular usuário VIP', 'response', [cond('/api/usuario')], {
    filters: { resourceTypes: ['xmlhttprequest'], methods: [] },
    mod: { mode: 'jsonMerge', value: '{\n  "plano": "vip",\n  "limites": { "projetos": 100 }\n}', contentType: 'application/json' },
  }),
  rule('cors', 'Liberar CORS no staging', 'headers', [cond('staging.exemplo.com', { key: 'host' })], {
    request: [{ action: 'set', name: 'Authorization', value: 'Bearer token-de-teste' }],
    response: [{ action: 'set', name: 'Access-Control-Allow-Origin', value: '*' }],
  }),
  rule('mobile', 'Navegar como iPhone', 'userAgent', [cond('*', { operator: 'wildcard' })], {
    preset: 'iPhone (Safari)', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    enabled: false,
  }),
  rule('lento', 'Simular rede lenta', 'delay', [cond('/api/')], { delayMs: 3000, enabled: false }),
  rule('css', 'Modo escuro no blog', 'insertScript', [cond('blog.exemplo.com', { key: 'host' })], {
    relaxCsp: true, scripts: [{ kind: 'css', source: 'code', runAt: 'start', value: 'body { background: #111; color: #eee; }' }],
  }),
];

const SHIM = (rules) => `
  window.browser = {
    storage: {
      local: {
        get: async (d) => Object.assign({}, d, { enabled: true, rules: ${JSON.stringify(rules)} }),
        set: async () => {},
      },
      onChanged: { addListener() {} },
    },
    runtime: { getURL: (p) => p, openOptionsPage() {}, sendMessage: async () => ({}) },
    tabs: { create() {} },
  };
`;

async function options(browser, file, prepare) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  await page.addInitScript(SHIM(RULES));
  await page.goto(OPTIONS);
  await prepare(page);
  await page.screenshot({ path: path.join(OUT, file), type: 'jpeg', quality: 92 });
  await page.close();
}

async function html(browser, file, width, height, content) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(SHIM(RULES));
  await page.setContent(content);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, file), type: 'jpeg', quality: 92 });
  await page.close();
}

const FONT = "font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;";

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  // 1. Editor com condições OU e a exceção por página.
  await options(browser, 'captura-1-regra-com-excecao.jpg', async (p) => {
    await p.click('#rules li:has-text("Bloquear anúncios")');
    await p.fill('#testerUrl', 'https://cdn.anuncios.net/ads/banner.js');
    await p.fill('#testerPage', 'https://meusite.com.br/');
    await p.evaluate(() => window.scrollTo(0, 0));
  });

  // 2. Menu "Nova regra".
  await options(browser, 'captura-2-tipos-de-regra.jpg', async (p) => {
    await p.click('#rules li:has-text("API de produção")');
    await p.click('#new');
  });

  // 3. Mock de resposta.
  await options(browser, 'captura-3-mock-de-resposta.jpg', async (p) => {
    await p.click('#rules li:has-text("Simular usuário VIP")');
  });

  // 4. Aviso de bloqueio numa página.
  const toast = fs.readFileSync(path.join(ROOT, 'src/content/toast.js'), 'utf8');
  await html(browser, 'captura-4-aviso-de-bloqueio.jpg', 1280, 800, `
    <html><body style="margin:0;${FONT}background:#f4f5f7;color:#1c1c1e">
      <div style="background:#fff;border-bottom:1px solid #ddd;padding:18px 48px;font-weight:700;font-size:20px">Portal de Notícias</div>
      <div style="display:flex;gap:32px;padding:40px 48px">
        <div style="flex:2">
          <div style="height:300px;border-radius:12px;background:linear-gradient(135deg,#94a3b8,#cbd5e1)"></div>
          <h1 style="font-size:32px;margin:24px 0 8px">Uma manchete qualquer para a demonstração</h1>
          <p style="color:#555;line-height:1.6;font-size:17px">Os anúncios e rastreadores desta página foram bloqueados pelas suas regras. O aviso no canto mostra o que foi barrado e por qual regra, e some sozinho em alguns segundos.</p>
        </div>
        <div style="flex:1"><div style="height:250px;border:2px dashed #cbd5e1;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#94a3b8">espaço do anúncio</div></div>
      </div>
      <script>
        window.__l = [];
        window.browser = { runtime: { onMessage: { addListener: (f) => window.__l.push(f) }, sendMessage: async () => ({}) } };
      </script>
      <script>${toast}</script>
      <script>
        setTimeout(() => window.__l[0]({ type: 'frr-blocked', items: [
          { url: 'https://cdn.anuncios.net/ads/banner-topo.js', rule: 'Bloquear anúncios' },
          { url: 'https://securepubads.doubleclick.net/gampad/ads?iu=/123', rule: 'Bloquear anúncios' },
          { url: 'https://cdn.anuncios.net/ads/lateral.js', rule: 'Bloquear anúncios' },
        ] }), 50);
      </script>
    </body></html>`);

  // 5. Popup ao lado de um resumo (o popup é capturado à parte: iframe não abre arquivo local).
  const pop = await browser.newPage({ viewport: { width: 340, height: 440 }, colorScheme: 'dark', deviceScaleFactor: 2 });
  await pop.addInitScript(SHIM(RULES));
  await pop.goto(POPUP);
  await pop.waitForTimeout(300);
  const popupPng = (await pop.screenshot()).toString('base64');
  await pop.close();
  await html(browser, 'captura-5-popup.jpg', 1280, 800, `
    <html><body style="margin:0;${FONT}background:linear-gradient(135deg,#0f172a,#1e3a8a);color:#fff;display:flex;align-items:center;justify-content:center;gap:80px;height:800px">
      <div style="max-width:520px">
        <div style="width:72px">${ICON}</div>
        <h1 style="font-size:44px;margin:20px 0 12px">Liga e desliga em um clique</h1>
        <p style="font-size:20px;line-height:1.5;color:#cbd5e1">Todas as regras na barra do navegador, com um interruptor geral para pausar tudo.</p>
      </div>
      <img src="data:image/png;base64,${popupPng}" style="width:340px;height:440px;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.5)">
    </body></html>`);

  // Bloco promocional pequeno (obrigatório) e marquise (opcional).
  const promo = (w, h, titulo, sub, icone) => `
    <html><body style="margin:0;${FONT}width:${w}px;height:${h}px;background:linear-gradient(135deg,#0f172a,#1e40af);color:#fff;display:flex;align-items:center;gap:${Math.round(h / 10)}px;padding:0 ${Math.round(h / 7)}px;box-sizing:border-box">
      <div style="width:${icone}px;flex:none">${ICON}</div>
      <div><div style="font-size:${titulo}px;font-weight:800;line-height:1.1">Regras de Requisição</div>
      <div style="font-size:${sub}px;color:#bfdbfe;margin-top:${Math.round(sub / 2)}px;line-height:1.3">Bloqueie, redirecione e simule APIs</div></div>
    </body></html>`;
  await html(browser, 'promo-pequeno-440x280.jpg', 440, 280, promo(440, 280, 30, 17, 84));
  await html(browser, 'promo-marquise-1400x560.jpg', 1400, 560, promo(1400, 560, 76, 36, 200));

  await browser.close();
  console.log('Imagens em store/');
})();
