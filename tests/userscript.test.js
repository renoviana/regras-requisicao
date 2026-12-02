'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/common/core.js');
const US = require('../src/common/userscript.js');

const ALI = fs.readFileSync(path.join(__dirname, 'fixtures/aliexpress-skip-bundle.user.js'), 'utf8');
const casa = (rule, url) => !!C.matchRule(C.normalizeRule(rule), { url, pageUrl: url });

test('match patterns viram regex da URL inteira', () => {
  const re = (p) => new RegExp(US.matchParaRegex(p));
  assert.ok(re('https://www.aliexpress.com/*').test('https://www.aliexpress.com/ssr/300000512/x?productIds=1:2'));
  assert.ok(!re('https://www.aliexpress.com/*').test('http://www.aliexpress.com/'));
  assert.ok(!re('https://www.aliexpress.com/*').test('https://www.aliexpress.com.evil.com/'));
  const sub = re('*://*.site.com/app/*');
  assert.ok(sub.test('http://site.com/app/x') && sub.test('https://a.b.site.com:8080/app/'));
  assert.ok(!sub.test('https://notsite.com/app/x') && !sub.test('https://site.com/other'));
  assert.ok(re('<all_urls>').test('file:///c:/x.html'));
  assert.equal(US.matchParaRegex('site.com/*'), null);
});

test('o userscript do AliExpress vira regra de Inserir scripts', () => {
  const { regra, avisos } = US.paraRegra(ALI, { id: 'x1', enabled: true });
  assert.deepEqual(avisos, []);
  assert.equal(regra.id, 'x1');
  assert.equal(regra.type, 'insertScript');
  assert.equal(regra.name, 'Aliexpress Skip Bundle Deals');
  assert.deepEqual(regra.scripts, [{ kind: 'js', source: 'code', runAt: 'end', value: ALI }]);
  assert.ok(casa(regra, 'https://www.aliexpress.com/ssr/300000512/BundleDeals2?productIds=1005006:12000'));
  assert.ok(!casa(regra, 'https://pt.aliexpress.com/item/1.html'));
});

test('@include, @exclude, @run-at, @require e @grant', () => {
  const texto = `// ==UserScript==
// @name t
// @include /^https:\/\/a\.com\/.*/
// @include https://b.com/*
// @exclude https://b.com/admin*
// @exclude-match https://a.com/privado/*
// @run-at document-start
// @require https://cdn.com/lib.js
// @grant GM_xmlhttpRequest
// @grant GM_getValue
// ==/UserScript==
x();`;
  const { regra, avisos } = US.paraRegra(texto);
  assert.ok(casa(regra, 'https://a.com/x') && casa(regra, 'https://b.com/y'));
  assert.ok(!casa(regra, 'https://b.com/admin/z') && !casa(regra, 'https://a.com/privado/1'));
  assert.deepEqual(regra.scripts.map((s) => [s.source, s.runAt]), [['url', 'start'], ['code', 'start']]);
  assert.equal(regra.scripts[0].value, 'https://cdn.com/lib.js');
  assert.ok(avisos.some((a) => a.includes('GM_xmlhttpRequest, GM_getValue')));
  assert.ok(avisos.some((a) => a.includes('@require')));
});

test('sem cabeçalho ou sem páginas: erro', () => {
  assert.equal(US.ler('alert(1)'), null);
  assert.throws(() => US.paraRegra('alert(1)'), /UserScript/);
  assert.throws(() => US.paraRegra('// ==UserScript==\n// @name x\n// ==/UserScript==\n'), /@match/);
});
