'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../src/common/useragent.js');
const E = require('../src/common/engine.js');

const IPHONE = { label: 'iPhone (Safari)', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' };
const WIN = { label: 'Windows (Chrome)', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' };
const manual = {
  id: 'manual', type: 'userAgent', name: 'Manual', enabled: true, userAgent: 'Manual/1.0', match: 'any', exclusions: [],
  conditions: [{ scope: 'request', key: 'url', operator: 'contains', value: 'site.com' }], filters: { resourceTypes: [], methods: [] },
};
const outra = { id: 'outra', type: 'cancel', name: 'x', enabled: true, conditions: [], match: 'any', exclusions: [], filters: {} };

const ua = (rules, url) => (U.efetiva(rules, url) || {}).userAgent;

test('aplicar: geral, por site, ordem e o site vencendo a geral', () => {
  let rules = [outra, manual];
  rules = U.aplicar(rules, { alcance: 'todos', preset: WIN });
  assert.deepEqual(rules.map((r) => r.id).slice(1), ['outra', 'manual']);
  assert.equal(ua(rules, 'https://site.com/'), WIN.userAgent, 'o seletor vence a regra manual abaixo');
  assert.equal(rules[0].name, 'User-Agent: Windows (Chrome) (todos os sites)');

  rules = U.aplicar(rules, { alcance: 'site', host: 'm.site.com', preset: IPHONE });
  assert.equal(rules[0].uaHost, 'm.site.com');
  assert.equal(rules[1].uaAlcance, 'todos');
  assert.equal(ua(rules, 'https://m.site.com/x'), IPHONE.userAgent, 'o site vence a geral');
  assert.equal(ua(rules, 'https://outro.com/'), WIN.userAgent);

  // Uma geral nova continua depois das de site.
  const semGeral = U.aplicar(rules, { alcance: 'todos', preset: null });
  const outraVez = U.aplicar(semGeral, { alcance: 'todos', preset: IPHONE });
  assert.deepEqual(outraVez.map((r) => r.uaAlcance || r.id), ['site', 'todos', 'outra', 'manual']);
});

test('aplicar: trocar mantém o id; padrão apaga só aquele alcance', () => {
  let rules = U.aplicar([manual], { alcance: 'site', host: 'a.com', preset: WIN });
  const id = rules[0].id;
  rules = U.aplicar(rules, { alcance: 'site', host: 'a.com', preset: IPHONE });
  assert.equal(rules.filter((r) => U.doSeletor(r)).length, 1, 'não duplica');
  assert.equal(rules[0].id, id);
  assert.equal(rules[0].preset, 'iPhone (Safari)');
  rules = U.aplicar(rules, { alcance: 'site', host: 'b.com', preset: WIN });
  rules = U.aplicar(rules, { alcance: 'site', host: 'a.com', preset: null });
  assert.deepEqual(rules.map((r) => r.uaHost || r.id), ['b.com', 'manual']);
  assert.equal(U.regraDoAlcance(rules, 'site', 'a.com'), null);
  assert.throws(() => U.aplicar(rules, { alcance: 'site', preset: WIN }));
});

test('a regra do seletor funciona no motor (header e Client Hints)', () => {
  const rules = U.aplicar([], { alcance: 'site', host: 'site.com', preset: WIN });
  const h = E.evaluateRequestHeaders(rules, { url: 'https://cdn.com/a.js', type: 'script', documentUrl: 'https://site.com/', requestHeaders: [] });
  assert.ok(h.some((x) => x.name === 'User-Agent' && x.value === WIN.userAgent), 'condição de página: vale para os recursos do site');
  assert.ok(h.some((x) => x.name === 'Sec-CH-UA-Platform' && x.value === '"Windows"'));
});

test('predefinições: ids, rótulos e valores únicos, grupos e perfil coerente', () => {
  const C = require('../src/common/core.js');
  require('../src/common/types.js');
  const lista = globalThis.FRRTypes.UA_PRESETS;
  assert.ok(lista.length >= 30);
  for (const k of ['id', 'label', 'userAgent']) assert.equal(new Set(lista.map((p) => p[k])).size, lista.length, `${k} repetido`);
  assert.deepEqual([...new Set(lista.map((p) => p.grupo))], ['Desktop', 'Celular e tablet', 'Robôs e ferramentas', 'Outros']);
  const marca = (id) => {
    const ch = C.perfilDoUA(lista.find((p) => p.id === id).userAgent).clientHints;
    return ch ? `${ch.brands[0].brand}${ch.mobile ? ' mobile' : ''}` : null;
  };
  assert.equal(marca('android-samsung'), 'Samsung Internet mobile');
  assert.equal(marca('android-edge'), 'Microsoft Edge mobile');
  assert.equal(marca('windows-opera'), 'Opera');
  assert.equal(marca('android-tablet'), 'Google Chrome');
  for (const id of ['iphone-chrome', 'macos-safari', 'linux-firefox', 'googlebot-smartphone', 'curl', 'ie11']) assert.equal(marca(id), null, id);
});

test('efetiva: página não-web, regra desligada; predefinições sem repetir', () => {
  const rules = U.aplicar([], { alcance: 'todos', preset: WIN });
  assert.equal(U.efetiva(rules, 'about:blank'), null);
  rules[0].enabled = false;
  assert.equal(U.efetiva(rules, 'https://a.com/'), null);
  const lista = U.predefinicoes([WIN, IPHONE], [{ id: 'p', label: 'Meu', userAgent: 'Meu/1' }, { id: 'q', label: 'Repetido', userAgent: WIN.userAgent }]);
  assert.deepEqual(lista.map((p) => [p.label, !!p.propria]), [['Windows (Chrome)', false], ['iPhone (Safari)', false], ['Meu', true]]);
});
