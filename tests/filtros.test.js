'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../src/common/filtros.js');

const TEXTO = fs.readFileSync(path.join(__dirname, 'fixtures/filtros-exemplo.txt'), 'utf8');
const HOSTS = '# comentário\n127.0.0.1 localhost\n127.0.0.1 doubleclick.example\n0.0.0.0 tracker.example # fim\n';
const motor = F.compilar([{ id: 'ex', texto: TEXTO }, { id: 'hosts', texto: HOSTS }]);

const req = (url, type, pagina, method) => ({ url, type: type || 'script', documentUrl: pagina || 'https://pagina.com/', method });
const bloq = (...a) => F.bloqueio(motor, req(...a));
const filtro = (...a) => (bloq(...a) || {}).filtro || null;

test('âncora de domínio, subdomínio e separador', () => {
  assert.equal(filtro('https://ads.exemplo.com/x.js'), '||ads.exemplo.com^');
  assert.equal(filtro('https://a.b.ads.exemplo.com/x.js'), '||ads.exemplo.com^');
  assert.equal(filtro('https://naoads.exemplo.com/x.js'), null);
  assert.equal(filtro('https://ads.exemplo.com.br/x.js'), null);
  assert.equal(bloq('https://ads.exemplo.com/x.js').lista, 'ex');
});

test('tipos, terceiros, domínio da página e método', () => {
  assert.ok(filtro('https://rastreio.net/p', 'image'));
  assert.equal(filtro('https://rastreio.net/p', 'image', 'https://www.rastreio.net/'), null, 'primeira parte');
  assert.ok(filtro('https://cdn.site.com/banner/1/a.gif', 'image'));
  assert.equal(filtro('https://cdn.site.com/banner/1/a.gif', 'script'), null);
  assert.ok(filtro('https://midia.com/a.js', 'script', 'https://midia.com/'));
  assert.equal(filtro('https://midia.com/a.js', 'script', 'https://outro.com/'), null, '~third-party');
  assert.ok(filtro('https://so-em.com/a.js', 'script', 'https://www.a.com/'));
  assert.equal(filtro('https://so-em.com/a.js', 'script', 'https://b.a.com/'), null);
  assert.equal(filtro('https://so-em.com/a.js', 'script', 'https://c.com/'), null);
  assert.ok(filtro('https://metodo.com/api', 'xmlhttprequest', null, 'POST'));
  assert.equal(filtro('https://metodo.com/api', 'xmlhttprequest', null, 'GET'), null);
});

test('padrões: curinga, âncoras de início e fim, regex', () => {
  assert.equal(filtro('https://qualquer.com/img/pixel.gif?id=1', 'image'), '/pixel.gif?id=');
  assert.ok(filtro('https://inicio.com/abcdef', 'xmlhttprequest'));
  assert.equal(filtro('https://www.inicio.com/abc'), null);
  assert.ok(filtro('https://a.com/b/flash.swf', 'object'));
  assert.equal(filtro('https://a.com/b/flash.swf?x', 'object'), null);
  assert.ok(filtro('https://abc.pop.com/x.js', 'script'));
  assert.equal(filtro('https://abc.pop.com/x.js', 'image'), null);
});

test('exceção, $important e $badfilter', () => {
  assert.equal(filtro('https://ads.exemplo.com/permitido.js'), null);
  assert.ok(filtro('https://ads.exemplo.com/outro.js'));
  assert.equal(filtro('https://forte.com/a.js'), '||forte.com^$important', 'important vence a exceção');
  assert.equal(filtro('https://anulado.com/a.js'), null);
});

test('hosts, opções não suportadas e contagem por lista', () => {
  assert.ok(filtro('https://doubleclick.example/x'));
  assert.ok(filtro('https://sub.tracker.example/x'));
  assert.equal(filtro('http://localhost/x'), null);
  assert.equal(filtro('https://x.com/a.js'), null, '$redirect descartado');
  assert.equal(filtro('https://y.com/a.js'), null);
  assert.equal(filtro('https://z.com/a.js'), null);
  const est = motor.listas.ex;
  assert.equal(est.motivos.$redirect, 1);
  assert.equal(est.motivos.$csp, 1);
  assert.equal(est.motivos['opção desconhecida $opcaoinventada'], 1);
  assert.equal(est.motivos['scriptlet ##+js'], 1);
  assert.equal(est.motivos['seletor procedural'], 1);
  assert.equal(est.motivos['#?# (filtro avançado)'], 1);
  assert.equal(motor.listas.hosts.usados, 2);
  assert.equal(F.bloqueio(motor, req('chrome-extension://x/a.js')), null);
});

test('cosméticos: específicos, genéricos, exceções, entidades e :has()', () => {
  const site = F.cosmeticoDoSite(motor, 'https://www.site.com/p');
  assert.ok(site.seletores.includes('.so-no-site'));
  assert.ok(site.seletores.includes('a[href*="clique.ads"]'), 'genérico sem classe/id vai junto');
  assert.ok(site.seletores.includes('.tem:has(> .ad)'));
  assert.ok(!site.seletores.includes('.caixa:has-text(Oferta)'));
  assert.ok(!site.seletores.includes('.anuncio'));
  assert.ok(site.generico);
  assert.deepEqual(F.cosmeticoGenerico(motor, 'https://www.site.com/', ['.anuncio', '#banner-topo', '.lateral']).sort(), ['#banner-topo', '.lateral > .ad']);
  assert.deepEqual(F.cosmeticoGenerico(motor, 'https://outro.com/', ['.anuncio']), ['.anuncio']);
  assert.equal(F.cosmeticoGenerico(motor, 'https://outro.com/', ['.publicidade']).length, 1);
  assert.equal(F.cosmeticoGenerico(motor, 'https://a.sem.com/', ['.publicidade']).length, 0);
  assert.ok(F.cosmeticoDoSite(motor, 'https://m.outro.com/').seletores.includes('.so-no-site'));
  assert.ok(F.cosmeticoDoSite(motor, 'https://www.exemplo.com.br/').seletores.includes('.entidade'));
  assert.ok(!F.cosmeticoDoSite(motor, 'https://exemplos.com/').seletores.includes('.entidade'));
});

test('cosméticos: $generichide e $elemhide', () => {
  const lib = F.cosmeticoDoSite(motor, 'https://liberado.com/');
  assert.equal(lib.generico, false);
  assert.ok(!lib.seletores.includes('a[href*="clique.ads"]'));
  assert.deepEqual(F.cosmeticoGenerico(motor, 'https://liberado.com/', ['.anuncio']), []);
  assert.deepEqual(F.cosmeticoDoSite(motor, 'https://tudo.com/').seletores, []);
});

test('auxiliares: token, chave do seletor, CSS e cabeçalho', () => {
  assert.equal(F.tokenDo('||ads.exemplo.com^'), 'exemplo');
  assert.equal(F.tokenDo('/banner*'), '');
  assert.equal(F.tokenDo('ads'), '', 'sem âncora nem delimitador não serve');
  assert.equal(F.chaveDoSeletor('.lateral > .ad'), '.lateral');
  assert.equal(F.chaveDoSeletor('#a\\:b'), '#a:b');
  assert.equal(F.chaveDoSeletor('div.ad'), '');
  assert.equal(F.chaveDoSeletor('.a, .b'), '');
  assert.equal(F.css(['.a', '#b']), '.a\n{display:none!important}\n#b\n{display:none!important}');
  assert.deepEqual(F.cabecalho(TEXTO), { titulo: 'Lista de exemplo', expiraHoras: 48 });
});
