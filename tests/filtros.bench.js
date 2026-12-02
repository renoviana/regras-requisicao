'use strict';
// Desempenho do bloqueador com as listas reais (fora do `npm test`: precisa de rede).
// Uso: node tests/filtros.bench.js   (as listas ficam em cache em os.tmpdir()/frr-listas)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../src/common/filtros.js');
const { LISTAS_PADRAO } = require('../src/common/listas.js');

const CACHE = path.join(os.tmpdir(), 'frr-listas');

async function baixar(l) {
  fs.mkdirSync(CACHE, { recursive: true });
  const arq = path.join(CACHE, l.id + '.txt');
  if (fs.existsSync(arq)) return fs.readFileSync(arq, 'utf8');
  const r = await fetch(l.url);
  if (!r.ok) throw new Error(`${l.id}: HTTP ${r.status}`);
  const t = await r.text();
  fs.writeFileSync(arq, t);
  return t;
}

(async () => {
  const listas = [];
  for (const l of LISTAS_PADRAO) listas.push({ id: l.id, texto: await baixar(l) });
  const t0 = performance.now();
  const motor = F.compilar(listas);
  const tc = performance.now() - t0;
  console.log(`compilar: ${tc.toFixed(0)} ms, ${motor.total} filtros usados`);
  for (const [id, e] of Object.entries(motor.listas)) {
    const top = Object.entries(e.motivos).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([m, n]) => `${m}: ${n}`).join('; ');
    console.log(`  ${id}: ${e.usados} usados, ${e.ignorados} ignorados (${top})`);
  }
  console.log(`  índice de hosts: ${motor.rede.bloq.hosts.size}, tokens: ${motor.rede.bloq.tokens.size}, sem token: ${motor.rede.bloq.semToken.length}`);
  console.log(`  cosméticos: ${motor.cos.especificos.size} hosts, ${motor.cos.genericosChave.size} chaves genéricas, ${motor.cos.genericosOutros.length} genéricos sem chave`);

  // URLs sintéticas típicas de uma página de notícia.
  const hosts = ['www.g1.globo.com', 'static.cdn.com', 'www.googletagmanager.com', 'securepubads.g.doubleclick.net', 'fonts.gstatic.com',
    'connect.facebook.net', 'cdn.jsdelivr.net', 'api.site.com.br', 'img.site.com.br', 'pagead2.googlesyndication.com'];
  const caminhos = ['/js/app.min.js', '/gtm.js?id=GTM-ABC', '/tag/js/gpt.js', '/s/roboto/v30/a.woff2', '/en_US/fbevents.js',
    '/npm/lib@1/dist/x.js', '/v1/noticias?page=2', '/fotos/2026/12/a.jpg', '/pagead/js/adsbygoogle.js', '/banner/300x250/ad.gif'];
  const tipos = ['script', 'script', 'script', 'script', 'font', 'script', 'script', 'xmlhttprequest', 'image', 'image'];
  const reqs = [];
  for (let i = 0; i < 20000; i++) {
    const k = i % 10;
    reqs.push({ url: `https://${hosts[(i * 7) % 10]}${caminhos[k]}&r=${i}`, type: tipos[k], documentUrl: 'https://www.site.com.br/noticia' });
  }
  let bloqueadas = 0;
  const t1 = performance.now();
  for (const r of reqs) if (F.bloqueio(motor, r)) bloqueadas++;
  const tq = (performance.now() - t1) / reqs.length;
  console.log(`consulta: ${(tq * 1000).toFixed(1)} µs por requisição, ${bloqueadas}/${reqs.length} bloqueadas`);
  const t2 = performance.now();
  const cos = F.cosmeticoDoSite(motor, 'https://www.site.com.br/noticia');
  const gen = F.cosmeticoGenerico(motor, 'https://www.site.com.br/noticia', ['.ad', '.banner', '#header', '.advertisement', '.sidebar', '.post']);
  console.log(`cosmético do site: ${cos.seletores.length} seletores + ${gen.length} genéricos em ${(performance.now() - t2).toFixed(1)} ms`);
  const ok = tc < 1500 && tq < 0.05;
  console.log(ok ? 'OK' : 'ACIMA DA META (compilar < 1,5 s, consulta < 50 µs)');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
