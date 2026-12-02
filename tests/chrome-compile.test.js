'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/common/core.js');
const P = require('../src/chrome/compile.js');

const cond = (value, extra) => Object.assign({ scope: 'request', key: 'url', operator: 'contains', value }, extra);
const rule = (type, conditions, extra) => C.normalizeRule(Object.assign({ id: type, name: type, type, enabled: true, conditions }, extra));

// Simula o regexSubstitution do Chrome com o RegExp do JS (\N → $N).
function substitute(dnr, url) {
  const re = new RegExp(dnr.condition.regexFilter, dnr.condition.isUrlFilterCaseSensitive ? '' : 'i');
  const tpl = dnr.action.redirect.regexSubstitution.replace(/\\(\d)/g, '$$$1').replace(/\\\\/g, '\\');
  return url.replace(re, tpl);
}

const casa = (c, url) => {
  const r = P.conditionRegex(c);
  return new RegExp(r.regex, r.caseSensitive ? '' : 'i').test(url);
};

test('conditionRegex reproduz o casamento do Firefox (URL inteira)', () => {
  const urls = [
    'https://api.exemplo.com/v1/users?id=3',
    'https://cdn.com/ads/banner.js',
    'http://localhost:8080/path/to?x=1#f',
    'https://sub.api.exemplo.com/',
  ];
  const conds = [
    cond('ads'), cond('exemplo'), cond('https://cdn.com/ads/banner.js', { operator: 'equals' }),
    cond('https://*.exemplo.com/*', { operator: 'wildcard' }), cond('/\\/v(\\d)\\//', { operator: 'regex' }),
    cond('/^https:\\/\\/CDN/i', { operator: 'regex' }),
    cond('api.exemplo.com', { key: 'host', operator: 'equals' }), cond('exemplo', { key: 'host' }),
    cond('*.exemplo.com', { key: 'host', operator: 'wildcard' }), cond('localhost:8080', { key: 'host', operator: 'equals' }),
    cond('/v1/users', { key: 'path', operator: 'equals' }), cond('ads', { key: 'path' }),
    cond('/path/*', { key: 'path', operator: 'wildcard' }), cond('/^\\/v1/', { key: 'path', operator: 'regex' }),
    cond('ads', { key: 'host' }),
  ];
  for (const c of conds) {
    for (const url of urls) {
      const esperado = !!C.matchCondition(c, { url });
      assert.equal(casa(c, url), esperado, `${JSON.stringify(c)} × ${url}`);
    }
  }
});

test('cancel com exceção de página vira excludedTabIds', () => {
  const r = rule('cancel', [cond('ads')], { exclusions: [cond('xpto', { scope: 'page', key: 'host' })] });
  const tabs = new Map([[1, 'https://xpto.com.br/'], [2, 'https://outro.com/']]);
  const [dnr] = P.compileRule(r, tabs);
  assert.deepEqual(dnr.action, { type: 'block' });
  assert.deepEqual(dnr.condition.excludedTabIds, [1]);
  assert.ok(new RegExp(dnr.condition.regexFilter).test('https://cdn.com/ads/x.js'));
  assert.ok(dnr.condition.resourceTypes.includes('main_frame'), 'sem filtro de tipo inclui tudo (o padrão do Chrome tira o main_frame)');
});

test('condições OU viram uma regra por condição; página vira tabIds', () => {
  const r = rule('cancel', [cond('ads'), cond('tracker'), cond('x.com', { scope: 'page', key: 'host' })]);
  const tabs = new Map([[5, 'https://x.com/'], [6, 'https://y.com/']]);
  const out = P.compileRule(r, tabs);
  assert.equal(out.length, 3);
  assert.deepEqual(out[2].condition.tabIds, [5]);
  assert.equal(out[2].condition.regexFilter, undefined);
  assert.equal(P.compileRule(r, new Map([[6, 'https://y.com/']])).length, 2, 'sem aba casando, a condição de página não gera regra');
});

test('condições E: uma de requisição + páginas (interseção); duas de requisição não compilam', () => {
  const r = rule('cancel', [cond('ads'), cond('x.com', { scope: 'page', key: 'host' }), cond('/loja', { scope: 'page', key: 'path' })], { match: 'all' });
  const tabs = new Map([[1, 'https://x.com/loja'], [2, 'https://x.com/'], [3, 'https://y.com/loja']]);
  const out = P.compileRule(r, tabs);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].condition.tabIds, [1]);
  assert.deepEqual(P.compileRule(rule('cancel', [cond('a'), cond('b')], { match: 'all' }), tabs), []);
  assert.match(P.notes(rule('cancel', [cond('a'), cond('b')], { match: 'all' })).join(' '), /não combina/);
});

test('redirect com grupos usa a URL inteira', () => {
  const r = rule('redirect', [cond('/^https:\\/\\/prod\\.site\\.com\\/(.*)$/', { operator: 'regex' })], { destination: 'http://localhost:3000/$1' });
  const [dnr] = P.compileRule(r);
  assert.equal(substitute(dnr, 'https://prod.site.com/a/b?c=1'), 'http://localhost:3000/a/b?c=1');
  const w = rule('redirect', [cond('https://*.site.com/*', { operator: 'wildcard' })], { destination: 'https://$1.dev/$2' });
  assert.equal(substitute(P.compileRule(w)[0], 'https://api.site.com/x'), 'https://api.dev/x');
  const c = rule('redirect', [cond('velho.com')], { destination: 'https://novo.com/' });
  assert.equal(substitute(P.compileRule(c)[0], 'https://velho.com/qualquer?x'), 'https://novo.com/', 'contém: troca a URL toda');
  const p = rule('redirect', [cond('x.com', { scope: 'page', key: 'host' })], { destination: 'https://d/' });
  assert.deepEqual(P.compileRule(p, new Map([[1, 'https://x.com/']]))[0].action.redirect, { url: 'https://d/' });
});

test('replace: texto e regex com grupos', () => {
  const t = rule('replace', [cond('site.com')], { from: 'site.com', to: 'staging.site.com' });
  assert.equal(substitute(P.compileRule(t)[0], 'https://site.com/p?q=1'), 'https://staging.site.com/p?q=1');
  const r = rule('replace', [cond('x')], { from: 'v(\\d)', to: 'versao$1', fromIsRegex: true });
  assert.equal(substitute(P.compileRule(r)[0], 'https://a.com/v2/x'), 'https://a.com/versao2/x');
});

test('query param, headers, user-agent e CSP', () => {
  const q = P.compileRule(rule('queryParam', [cond('x')], { actions: [{ action: 'add', name: 'debug', value: '1' }, { action: 'remove', name: 'utm' }] }))[0];
  assert.deepEqual(q.action.redirect.transform.queryTransform, { addOrReplaceParams: [{ key: 'debug', value: '1' }], removeParams: ['utm'] });
  const all = P.compileRule(rule('queryParam', [cond('x')], { actions: [{ action: 'removeAll' }, { action: 'add', name: 'a', value: '1' }] }))[0];
  assert.deepEqual(all.action.redirect.transform, { query: '?a=1' });

  const h = P.compileRule(rule('headers', [cond('x')], { request: [{ action: 'set', name: 'Authorization', value: 't' }, { action: 'add', name: 'Accept', value: 'a' }], response: [{ action: 'remove', name: 'X-Frame-Options' }] }))[0];
  assert.deepEqual(h.action, {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'Authorization', operation: 'set', value: 't' }, { header: 'Accept', operation: 'append', value: 'a' }],
    responseHeaders: [{ header: 'X-Frame-Options', operation: 'remove' }],
  });
  // User-agent sem navegador conhecido: os Client Hints saem todos.
  const ua = P.compileRule(rule('userAgent', [cond('*', { operator: 'wildcard' })], { userAgent: 'UA' }))[0];
  assert.deepEqual(ua.action.requestHeaders[0], { header: 'user-agent', operation: 'set', value: 'UA' });
  assert.ok(['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-ch-ua-full-version-list']
    .every((n) => ua.action.requestHeaders.some((x) => x.header === n && x.operation === 'remove')));
  // Posando de Chrome: Client Hints coerentes.
  const chrome = P.compileRule(rule('userAgent', [cond('*', { operator: 'wildcard' })], { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' }))[0];
  const setados = Object.fromEntries(chrome.action.requestHeaders.filter((x) => x.operation === 'set').map((x) => [x.header, x.value]));
  assert.equal(setados['sec-ch-ua'], '"Google Chrome";v="143", "Chromium";v="143", "Not_A Brand";v="24"');
  assert.equal(setados['sec-ch-ua-mobile'], '?0');
  assert.equal(setados['sec-ch-ua-platform'], '"Windows"');
  const csp = P.compileRule(rule('insertScript', [cond('x')], { relaxCsp: true, scripts: [] }))[0];
  assert.deepEqual(csp.condition.resourceTypes, ['main_frame', 'sub_frame']);
  assert.equal(P.compileRule(rule('insertScript', [cond('x')], { relaxCsp: false, scripts: [] })).length, 0);
});

test('tipos do hook não geram DNR; filtros e exceção de requisição', () => {
  for (const t of ['requestBody', 'response', 'delay']) assert.deepEqual(P.compileRule(rule(t, [cond('x')], { mod: { mode: 'replace' } })), []);
  const r = rule('cancel', [cond('ads')], { filters: { resourceTypes: ['script'], methods: ['POST'] }, exclusions: [cond('/ads/ok', { key: 'path' })] });
  const out = P.compileRule(r);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].condition.resourceTypes, ['script']);
  assert.deepEqual(out[0].condition.requestMethods, ['post']);
  assert.equal(out[1].allow, true);
  assert.ok(new RegExp(out[1].condition.regexFilter).test('https://a.com/ads/ok'));
});

test('compileAll: ids únicos e prioridade pela ordem da lista', () => {
  const rules = [
    rule('cancel', [cond('a')], { id: 'r1', exclusions: [cond('b')] }),
    rule('redirect', [cond('c')], { id: 'r2', destination: 'https://d/' }),
  ];
  const groups = P.compileAll(rules, new Map());
  const [g1, g2] = groups;
  assert.deepEqual(g1.dnr.map((d) => [d.id, d.priority, d.action.type]), [[1, 5, 'block'], [2, 6, 'allow']]);
  assert.deepEqual(g2.dnr.map((d) => [d.id, d.priority]), [[3, 3]]);
});

test('userScriptCode é JS válido e só roda onde a regra casa', () => {
  const r = rule('insertScript', [cond('meusite.com')], { scripts: [{ kind: 'js', source: 'code', runAt: 'start', value: 'window.__rodou = (window.__rodou || 0) + 1;' }] });
  const code = P.userScriptCode(r);
  const run = (href) => {
    const g = { location: { href }, document: { readyState: 'complete' }, console };
    g.window = g;
    g.globalThis = g;
    g.FRRCore = C;
    new Function('globalThis', 'window', 'location', 'document', code)(g, g, g.location, g.document);
    return g.__rodou;
  };
  assert.equal(run('https://meusite.com/x'), 1);
  assert.equal(run('https://outro.com/'), undefined);
});

test('userScriptCode do user-agent: navigator coerente e a primeira regra que casa vence', () => {
  const C = require('../src/common/core.js');
  const vm = require('node:vm');
  const roda = (r, antes) => {
    const navigator = { userAgent: 'real', platform: 'real', vendor: 'real' };
    const ctx = { navigator, location: { href: 'https://site.com/' }, window: {}, console, Promise };
    ctx.window.top = ctx.window;
    ctx.window.top.location = ctx.location;
    ctx.globalThis = ctx;
    ctx.FRRCore = C;
    vm.runInNewContext(P.userScriptCode(r, antes), ctx);
    return navigator;
  };
  const ch = rule('userAgent', [cond('site.com')], { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' });
  const n = roda(ch, []);
  assert.equal(n.userAgent, ch.userAgent);
  assert.equal(n.platform, 'Win32');
  assert.equal(n.vendor, 'Google Inc.');
  assert.equal(n.userAgentData.platform, 'Windows');
  assert.equal(n.userAgentData.brands[0].brand, 'Google Chrome');
  const safari = roda(rule('userAgent', [cond('site.com')], { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' }), []);
  assert.equal(safari.userAgentData, undefined);
  assert.equal(safari.vendor, 'Apple Computer, Inc.');
  const acima = rule('userAgent', [cond('site')], { userAgent: 'outro' });
  assert.equal(roda(ch, [acima]).userAgent, 'real', 'uma regra acima que casa vence');
});

test('countGroups e toSubstitution', () => {
  assert.equal(P.countGroups('a(b)(?:c)(?<n>d)[(]\\(e'), 2);
  assert.equal(P.toSubstitution('https://x/$1/\\a', 1), 'https://x/\\2/\\\\a');
});
