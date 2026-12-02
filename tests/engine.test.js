'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/common/core.js');
const E = require('../src/common/engine.js');

const src = (operator, value, extra) => Object.assign({ key: 'url', operator, value }, extra);
const rule = (type, source, extra) => Object.assign({ id: type, type, enabled: true, source }, extra);

test('matchSource: operadores e campos', () => {
  const url = 'https://api.exemplo.com/v1/users?id=3';
  assert.ok(C.matchSource(src('contains', 'exemplo'), url));
  assert.ok(C.matchSource(src('equals', url), url));
  assert.equal(C.matchSource(src('equals', 'https://api.exemplo.com'), url), null);
  assert.ok(C.matchSource({ key: 'host', operator: 'equals', value: 'api.exemplo.com' }, url));
  assert.ok(C.matchSource({ key: 'path', operator: 'equals', value: '/v1/users' }, url));
  assert.deepEqual(C.matchSource(src('regex', '/\\/v(\\d)\\/(\\w+)/'), url).groups, ['1', 'users']);
  assert.deepEqual(C.matchSource(src('wildcard', 'https://*.exemplo.com/*'), url).groups, ['api', 'v1/users?id=3']);
  assert.equal(C.matchSource(src('contains', ''), url), null, 'valor vazio não casa');
  assert.equal(C.matchSource(src('regex', '('), url), null, 'regex inválida não casa');
});

test('matchSource: filtros de tipo e método', () => {
  const s = src('contains', 'x', { resourceTypes: ['xmlhttprequest'], methods: ['POST'] });
  assert.ok(C.matchSource(s, 'https://x/', { type: 'xmlhttprequest', method: 'post' }));
  assert.equal(C.matchSource(s, 'https://x/', { type: 'image', method: 'POST' }), null);
  assert.equal(C.matchSource(s, 'https://x/', { type: 'xmlhttprequest', method: 'GET' }), null);
  assert.ok(C.matchSource(s, 'https://x/', {}), 'sem details não filtra');
});

test('redirect com grupos', () => {
  const r = rule('redirect', src('regex', '^https://prod\\.site\\.com/(.*)$'), { destination: 'http://localhost:3000/$1' });
  assert.equal(E.evaluateRequest([r], { url: 'https://prod.site.com/a/b?c=1' }).redirectUrl, 'http://localhost:3000/a/b?c=1');
});

test('replace e query param em sequência', () => {
  const rules = [
    rule('replace', src('contains', 'site.com'), { from: 'site.com', to: 'staging.site.com' }),
    rule('queryParam', src('contains', 'staging'), { actions: [{ action: 'add', name: 'debug', value: '1' }, { action: 'remove', name: 'utm' }] }),
  ];
  const r = E.evaluateRequest(rules, { url: 'https://site.com/p?utm=x' });
  assert.equal(r.redirectUrl, 'https://staging.site.com/p?debug=1');
});

test('query param sem mudança não redireciona (evita laço)', () => {
  const r = rule('queryParam', src('contains', 'x'), { actions: [{ action: 'add', name: 'a', value: '1' }] });
  assert.equal(E.evaluateRequest([r], { url: 'https://x.com/?a=1' }).redirectUrl, null);
  const all = rule('queryParam', src('contains', 'x'), { actions: [{ action: 'removeAll' }] });
  assert.equal(E.evaluateRequest([all], { url: 'https://x.com/p?a=1&b=2' }).redirectUrl, 'https://x.com/p');
});

test('cancel vence tudo; regra desligada é ignorada', () => {
  const rules = [rule('redirect', src('contains', 'ads'), { destination: 'https://a/' }), rule('cancel', src('contains', 'ads'))];
  const blocked = E.evaluateRequest(rules, { url: 'https://ads.com/' });
  assert.equal(blocked.cancel, true);
  assert.equal(blocked.blockedBy, rules[1]);
  rules[1].enabled = false;
  assert.equal(E.evaluateRequest(rules, { url: 'https://ads.com/' }).redirectUrl, 'https://a/');
});

test('delay: maior atraso, limitado', () => {
  const rules = [rule('delay', src('contains', 'x'), { delayMs: 500 }), rule('delay', src('contains', 'x'), { delayMs: 999999 })];
  assert.equal(E.evaluateRequest(rules, { url: 'https://x/' }).delay, E.MAX_DELAY_MS);
});

test('response só quando não há redirecionamento e respeita o tipo', () => {
  const resp = rule('response', src('contains', '/api', { resourceTypes: ['xmlhttprequest'] }), { mod: { mode: 'replace', value: '{}' } });
  assert.equal(E.evaluateRequest([resp], { url: 'https://s/api', type: 'xmlhttprequest' }).response, resp);
  assert.equal(E.evaluateRequest([resp], { url: 'https://s/api', type: 'script' }).response, null);
  const redir = rule('redirect', src('contains', '/api'), { destination: 'https://t/api' });
  assert.equal(E.evaluateRequest([redir, resp], { url: 'https://s/api', type: 'xmlhttprequest' }).response, null);
});

test('headers de requisição e user-agent', () => {
  const rules = [
    rule('headers', src('contains', 'x'), { request: [{ action: 'set', name: 'Authorization', value: 'Bearer t' }, { action: 'remove', name: 'cookie' }, { action: 'add', name: 'X-A', value: '1' }] }),
    rule('userAgent', src('wildcard', '*'), { userAgent: 'UA-teste' }),
  ];
  const out = E.evaluateRequestHeaders(rules, {
    url: 'https://x/',
    requestHeaders: [{ name: 'Cookie', value: 'a' }, { name: 'authorization', value: 'old' }, { name: 'User-Agent', value: 'ff' }],
  });
  assert.deepEqual(out, [
    { name: 'Authorization', value: 'Bearer t' },
    { name: 'X-A', value: '1' },
    { name: 'User-Agent', value: 'UA-teste' },
  ]);
  assert.equal(E.evaluateRequestHeaders(rules.slice(0, 1), { url: 'https://y/', requestHeaders: [] }), null);
});

test('headers de resposta, content-type e CSP', () => {
  const rules = [
    rule('headers', src('contains', 'x'), { response: [{ action: 'set', name: 'Access-Control-Allow-Origin', value: '*' }] }),
    rule('response', src('contains', '/api'), { mod: { mode: 'replace', value: '{}', contentType: 'application/json' } }),
    rule('insertScript', src('contains', 'x'), { scripts: [] }),
  ];
  const base = [{ name: 'Content-Security-Policy', value: "script-src 'self'" }, { name: 'Content-Type', value: 'text/html' }];
  const doc = E.evaluateResponseHeaders(rules, { url: 'https://x/', type: 'main_frame', responseHeaders: base });
  assert.deepEqual(doc, [{ name: 'Content-Type', value: 'text/html' }, { name: 'Access-Control-Allow-Origin', value: '*' }]);
  const api = E.evaluateResponseHeaders(rules, { url: 'https://x/api', type: 'xmlhttprequest', responseHeaders: base });
  assert.ok(api.some((h) => h.name === 'Content-Security-Policy'), 'CSP só sai de documento');
  assert.equal(api.find((h) => h.name.toLowerCase() === 'content-type').value, 'application/json');
  rules[2].relaxCsp = false;
  const kept = E.evaluateResponseHeaders([rules[2]], { url: 'https://x/', type: 'main_frame', responseHeaders: base });
  assert.equal(kept, null);
});

test('transformBody', () => {
  assert.equal(C.transformBody('abc', { mode: 'replace', value: 'x' }), 'x');
  assert.equal(C.transformBody('a-a-a', { mode: 'findReplace', find: 'a', replace: 'b' }), 'b-b-b');
  assert.equal(C.transformBody('id=12', { mode: 'findReplace', find: '(\\d+)', replace: '[$1]', findIsRegex: true }), 'id=[12]');
  assert.equal(
    C.transformBody('{"u":{"vip":false,"n":"a"},"x":1}', { mode: 'jsonMerge', value: '{"u":{"vip":true},"x":null}' }),
    '{"u":{"vip":true,"n":"a"}}',
  );
  assert.equal(C.transformBody('', { mode: 'jsonMerge', value: '{"a":1}' }), '{"a":1}');
  assert.throws(() => C.transformBody('não é json', { mode: 'jsonMerge', value: '{}' }));
});

// ---------- várias condições, exceções e URL da página ----------
const cond = (value, extra) => Object.assign({ scope: 'request', key: 'url', operator: 'contains', value }, extra);
const multi = (type, conditions, extra) => Object.assign({ id: type, type, enabled: true, conditions, match: 'any', exclusions: [], filters: {} }, extra);

test('cancelar "ads" em todo lugar, menos quando a página é o xpto', () => {
  const r = multi('cancel', [cond('ads')], { exclusions: [cond('xpto', { scope: 'page', key: 'host' })] });
  const noXpto = { url: 'https://cdn.com/ads/banner.js', type: 'script', documentUrl: 'https://xpto.com.br/home' };
  const fora = { url: 'https://cdn.com/ads/banner.js', type: 'script', documentUrl: 'https://outro.com/' };
  assert.equal(E.evaluateRequest([r], noXpto).cancel, false);
  assert.equal(E.evaluateRequest([r], fora).cancel, true);
  assert.equal(E.evaluateRequest([r], fora).blockedBy, r);
  // a página do xpto também conta quando vem de um iframe dentro dela
  const iframe = { url: 'https://cdn.com/ads/x.js', type: 'script', documentUrl: 'https://frame.com/', frameAncestors: [{ url: 'https://xpto.com.br/' }] };
  assert.equal(E.evaluateRequest([r], iframe).cancel, false);
});

test('exceção pela URL da requisição', () => {
  const r = multi('cancel', [cond('ads')], { exclusions: [cond('/ads/permitido', { key: 'path' })] });
  assert.equal(E.evaluateRequest([r], { url: 'https://a.com/ads/permitido' }).cancel, false);
  assert.equal(E.evaluateRequest([r], { url: 'https://a.com/ads/outro' }).cancel, true);
});

test('várias condições: OU e E', () => {
  const ou = multi('cancel', [cond('ads'), cond('tracker'), cond('')]);
  assert.equal(E.evaluateRequest([ou], { url: 'https://x.com/tracker.js' }).cancel, true);
  assert.equal(E.evaluateRequest([ou], { url: 'https://x.com/app.js' }).cancel, false);
  const e = multi('cancel', [cond('ads'), cond('x.com', { scope: 'page', key: 'host', operator: 'equals' })], { match: 'all' });
  assert.equal(E.evaluateRequest([e], { url: 'https://cdn/ads', documentUrl: 'https://x.com/' }).cancel, true);
  assert.equal(E.evaluateRequest([e], { url: 'https://cdn/ads', documentUrl: 'https://y.com/' }).cancel, false);
  assert.equal(C.matchRule(multi('cancel', [cond('')]), { url: 'https://x' }), null, 'sem condição preenchida não casa');
});

test('grupos vêm da condição que casou', () => {
  const r = multi('redirect', [cond('nada'), cond('^https://a\\.com/(.*)$', { operator: 'regex' })], { destination: 'https://b.com/$1' });
  assert.equal(E.evaluateRequest([r], { url: 'https://a.com/x/y' }).redirectUrl, 'https://b.com/x/y');
});

test('normalizeRule migra o formato antigo', () => {
  const old = { type: 'cancel', source: { key: 'host', operator: 'equals', value: 'a.com', resourceTypes: ['script'], methods: ['GET'] } };
  const n = C.normalizeRule(old);
  assert.deepEqual(n.conditions, [{ scope: 'request', key: 'host', operator: 'equals', value: 'a.com' }]);
  assert.deepEqual(n.filters, { resourceTypes: ['script'], methods: ['GET'] });
  assert.equal(n.match, 'any');
  assert.deepEqual(n.exclusions, []);
  assert.equal(n.source, undefined);
  assert.deepEqual(C.normalizeRule(n), n, 'idempotente');
});

test('pageUrlOf', () => {
  assert.equal(E.pageUrlOf({ type: 'main_frame', url: 'https://a/' }), 'https://a/');
  assert.equal(E.pageUrlOf({ type: 'script', url: 'https://c/', documentUrl: 'https://d/', frameAncestors: [{ url: 'https://p/' }, { url: 'https://top/' }] }), 'https://top/');
  assert.equal(E.pageUrlOf({ type: 'script', url: 'https://c/', documentUrl: 'https://d/' }), 'https://d/');
});

test('aplicadas: quais regras agiram (painel do DevTools)', () => {
  const rules = [
    multi('redirect', [cond('a.com')], { id: 'r1', name: 'Redir', destination: 'https://b.com/' }),
    multi('delay', [cond('a.com')], { id: 'd1', name: 'Atraso', delayMs: 100 }),
    multi('queryParam', [cond('nada')], { id: 'q1', name: 'Query', actions: [{ action: 'add', name: 'x', value: '1' }] }),
  ];
  const r = E.evaluateRequest(rules, { url: 'https://a.com/x' });
  assert.deepEqual(r.aplicadas, [{ id: 'r1', name: 'Redir', type: 'redirect' }, { id: 'd1', name: 'Atraso', type: 'delay' }]);

  const bloq = E.evaluateRequest([multi('cancel', [cond('a.com')], { id: 'c1', name: 'Bloq' })], { url: 'https://a.com/' });
  assert.deepEqual(bloq.aplicadas, [{ id: 'c1', name: 'Bloq', type: 'cancel' }]);

  const resp = multi('response', [cond('/api')], { id: 'p1', name: 'Mock', mod: { mode: 'replace', value: '{}' } });
  assert.deepEqual(E.evaluateRequest([resp], { url: 'https://a.com/api' }).aplicadas, [{ id: 'p1', name: 'Mock', type: 'response' }]);

  const h = multi('headers', [cond('a.com')], { id: 'h1', name: 'Hdr', request: [{ action: 'set', name: 'X', value: '1' }] });
  const lista = [];
  E.evaluateRequestHeaders([h], { url: 'https://a.com/', requestHeaders: [] }, lista);
  assert.deepEqual(lista, [{ id: 'h1', name: 'Hdr', type: 'headers' }]);
  // Sem a lista, continua funcionando como antes.
  assert.ok(E.evaluateRequestHeaders([h], { url: 'https://a.com/', requestHeaders: [] }));
});
