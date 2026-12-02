'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/common/cookies.js');

const ck = (extra) => Object.assign({
  name: 'sessao', value: 'abc', domain: 'site.com', hostOnly: true, path: '/', secure: true, httpOnly: true,
  sameSite: 'lax', session: true,
}, extra);

test('dominioBase', () => {
  assert.equal(K.dominioBase('www.site.com'), 'site.com');
  assert.equal(K.dominioBase('a.b.site.com.br'), 'site.com.br');
  assert.equal(K.dominioBase('loja.co.uk'), 'loja.co.uk');
  assert.equal(K.dominioBase('localhost'), 'localhost');
  assert.equal(K.dominioBase('127.0.0.1'), '127.0.0.1');
});

test('validar: erros comuns', () => {
  assert.equal(K.validar(ck()), null);
  assert.match(K.validar(ck({ name: '' })), /nome/);
  assert.match(K.validar(ck({ name: 'a b' })), /nome/);
  assert.match(K.validar(ck({ value: 'a;b' })), /valor/);
  assert.match(K.validar(ck({ domain: '' })), /domínio/);
  assert.match(K.validar(ck({ domain: 'https://site.com' })), /domínio/);
  assert.match(K.validar(ck({ path: 'x' })), /path/);
  assert.match(K.validar(ck({ sameSite: 'no_restriction', secure: false })), /SameSite=None/);
  assert.match(K.validar(ck({ name: '__Secure-a', secure: false })), /__Secure-/);
  assert.match(K.validar(ck({ name: '__Host-a', hostOnly: false })), /__Host-/);
  assert.equal(K.validar(ck({ name: '__Host-a' })), null);
  assert.match(K.validar(ck({ session: false })), /expiração/);
});

test('paraSet: host-only, domínio, sessão, sameSite e store', () => {
  assert.deepEqual(K.paraSet(ck()), {
    url: 'https://site.com/', name: 'sessao', value: 'abc', path: '/', secure: true, httpOnly: true, sameSite: 'lax',
  });
  const d = K.paraSet(ck({
    domain: '.site.com', hostOnly: false, secure: false, sameSite: 'unspecified', session: false, expirationDate: 1900000000.4,
    storeId: 'firefox-container-1', partitionKey: { topLevelSite: 'https://a.com' },
  }));
  assert.equal(d.url, 'http://site.com/');
  assert.equal(d.domain, 'site.com');
  assert.equal('sameSite' in d, false);
  assert.equal(d.expirationDate, 1900000000);
  assert.equal(d.storeId, 'firefox-container-1');
  assert.deepEqual(d.partitionKey, { topLevelSite: 'https://a.com' });
  assert.deepEqual(K.paraRemove(ck({ path: '/app' })), { url: 'https://site.com/app', name: 'sessao' });
});

test('valeParaUrl: domínio, path e Secure', () => {
  const dom = ck({ domain: '.site.com', hostOnly: false, path: '/app' });
  assert.ok(K.valeParaUrl(dom, 'https://api.site.com/app/x'));
  assert.ok(K.valeParaUrl(dom, 'https://site.com/app'));
  assert.equal(K.valeParaUrl(dom, 'https://site.com/apple'), false);
  assert.equal(K.valeParaUrl(dom, 'http://site.com/app'), false, 'Secure só em https');
  assert.equal(K.valeParaUrl(ck(), 'https://api.site.com/'), false, 'host-only não vale para subdomínio');
});

test('filtrar e ordenar', () => {
  const lista = [ck({ name: 'b', domain: 'z.com' }), ck({ name: 'a', domain: 'a.com', terceiro: true }), ck({ name: 'c', value: 'tok' })];
  assert.deepEqual(K.filtrar(lista, 'TOK').map((c) => c.name), ['c']);
  assert.deepEqual(K.ordenar(lista).map((c) => c.name), ['c', 'b', 'a'], 'terceiros por último');
});

test('exportar e importar JSON e cookies.txt (ida e volta)', () => {
  const lista = [
    ck(),
    ck({ name: 'pref', value: 'x y', domain: '.site.com', hostOnly: false, httpOnly: false, secure: false, sameSite: 'unspecified', session: false, expirationDate: 1900000000 }),
  ];
  const json = K.importar(K.exportarJson(lista)).cookies;
  assert.deepEqual(json, lista);
  const txt = K.exportarNetscape(lista);
  assert.ok(txt.startsWith('# Netscape HTTP Cookie File'));
  assert.ok(txt.includes('#HttpOnly_site.com\tFALSE\t/\tTRUE\t0\tsessao\tabc'));
  assert.ok(txt.includes('.site.com\tTRUE\t/\tFALSE\t1900000000\tpref\tx y'));
  const volta = K.importar(txt).cookies;
  assert.deepEqual(volta.map((c) => [c.name, c.value, c.domain, c.hostOnly, c.httpOnly, c.secure, c.session]), [
    ['sessao', 'abc', 'site.com', true, true, true, true],
    ['pref', 'x y', '.site.com', false, false, false, false],
  ]);
  assert.equal(K.exportarHeader(lista), 'sessao=abc; pref=x y');
});

test('importar: EditThisCookie, header e erros', () => {
  const etc = K.importar('[{"domain":".x.com","name":"a","value":"1","path":"/","sameSite":"no_restriction","secure":true,"expirationDate":1900000000,"id":1}]').cookies[0];
  assert.equal(etc.sameSite, 'no_restriction');
  assert.equal(etc.hostOnly, false);
  assert.equal(etc.session, false);
  const h = K.importar('Cookie: a=1; b=2=3', { domain: 'site.com', secure: true }).cookies;
  assert.deepEqual(h.map((c) => [c.name, c.value, c.domain, c.secure]), [['a', '1', 'site.com', true], ['b', '2=3', 'site.com', true]]);
  assert.match(K.importar('[oops').erro, /JSON inválido/);
  assert.match(K.importar('a=1').erro, /Formato/);
  assert.match(K.importar('  ').erro, /Cole/);
});

test('lerSetCookie e lerHeaderCookie', () => {
  const c = K.lerSetCookie('id=a=b; Domain=.site.com; Path=/; Max-Age=60; Secure; HttpOnly; SameSite=None; Partitioned');
  assert.equal(c.name, 'id');
  assert.equal(c.value, 'a=b');
  assert.equal(c.domain, '.site.com');
  assert.equal(c.maxAge, 60);
  assert.ok(c.secure && c.httpOnly && c.partitioned);
  assert.equal(c.sameSite, 'no_restriction');
  assert.equal(c.atributos, 'Domain=.site.com; Path=/; Max-Age=60; Secure; HttpOnly; SameSite=None; Partitioned');
  assert.equal(K.lerSetCookie('semigual'), null);
  assert.deepEqual(K.lerHeaderCookie('a=1;  b = 2 ;c'), [{ name: 'a', value: '1' }, { name: 'b', value: '2' }, { name: 'c', value: '' }]);
});

test('legivel: URL, JSON e JWT', () => {
  assert.equal(K.legivel('a%20b'), 'a b');
  assert.equal(K.legivel('%7B%22a%22%3A1%7D'), '{\n  "a": 1\n}');
  const jwt = Buffer.from('{"alg":"HS256"}').toString('base64url') + '.' + Buffer.from('{"sub":"1"}').toString('base64url') + '.sig';
  assert.equal(K.legivel(jwt), 'JWT\n{\n  "alg": "HS256"\n}\n{\n  "sub": "1"\n}');
  assert.equal(K.legivel('simples'), null);
});

// API de cookies falsa: guarda por (nome, domínio, path, store), como o navegador.
function apiFalsa(plataforma) {
  const jar = [];
  const chamadas = [];
  const id = (c) => [c.name, c.domain, c.path, c.storeId].join('|');
  const cookies = {
    async getAll(o) {
      chamadas.push(['getAll', o]);
      if (plataforma === 'chrome' && o.partitionKey) return [];
      return jar.filter((c) => (c.domain.replace(/^\./, '') === o.domain || c.domain.endsWith('.' + o.domain)) && c.storeId === o.storeId);
    },
    async set(d) {
      chamadas.push(['set', d]);
      if (d.name === 'recusado') return null;
      const host = new URL(d.url).hostname;
      const c = {
        name: d.name, value: d.value, domain: d.domain ? '.' + d.domain : host, hostOnly: !d.domain, path: d.path, secure: d.secure,
        httpOnly: d.httpOnly, sameSite: d.sameSite || 'unspecified', session: !d.expirationDate, expirationDate: d.expirationDate,
        storeId: d.storeId,
      };
      const i = jar.findIndex((x) => id(x) === id(c));
      if (i >= 0) jar[i] = c;
      else jar.push(c);
      return c;
    },
    async remove(d) {
      chamadas.push(['remove', d]);
      const u = new URL(d.url);
      const i = jar.findIndex((c) => c.name === d.name && c.storeId === d.storeId && c.domain.replace(/^\./, '') === u.hostname && c.path === u.pathname);
      if (i >= 0) jar.splice(i, 1);
      return {};
    },
    async getAllCookieStores() {
      return [{ id: '0', tabIds: [1] }, { id: '1', tabIds: [2] }];
    },
  };
  const tabs = {
    async get(tabId) {
      if (tabId === 9) return { id: 9, url: 'about:blank' };
      return plataforma === 'firefox'
        ? { id: tabId, url: 'https://www.site.com/app', cookieStoreId: 'firefox-container-2' }
        : { id: tabId, url: 'https://www.site.com/app' };
    },
  };
  return { jar, chamadas, tratar: K.criarServico({ cookies, tabs, plataforma }) };
}

test('serviço (Chrome): store da aba, gravar, renomear, excluir, importar e terceiros', async () => {
  const s = apiFalsa('chrome');
  let r = await s.tratar({ acao: 'gravar', tabId: 2, cookie: ck({ domain: 'www.site.com' }) });
  assert.ok(r.ok, r.erro);
  assert.equal(r.cookie.storeId, '1', 'store da aba anônima');
  await s.tratar({ acao: 'gravar', tabId: 2, cookie: ck({ name: 'ads', domain: 'ads.com', hostOnly: true }) });

  r = await s.tratar({ acao: 'listar', tabId: 2, hosts: [] });
  assert.deepEqual(r.cookies.map((c) => c.name), ['sessao']);
  assert.equal(r.host, 'www.site.com');
  r = await s.tratar({ acao: 'listar', tabId: 2, hosts: ['cdn.ads.com', 'www.site.com'] });
  assert.deepEqual(r.cookies.map((c) => [c.name, c.terceiro]), [['sessao', false], ['ads', true]]);

  const antigo = r.cookies[0];
  r = await s.tratar({ acao: 'gravar', tabId: 2, cookie: Object.assign({}, antigo, { name: 'sessao2' }), anterior: antigo });
  assert.ok(r.ok);
  assert.deepEqual(s.jar.map((c) => c.name).sort(), ['ads', 'sessao2'], 'renomear cria o novo e tira o antigo');

  r = await s.tratar({ acao: 'gravar', tabId: 2, cookie: ck({ name: 'a b' }) });
  assert.equal(r.ok, false);
  assert.match(r.erro, /nome/);
  r = await s.tratar({ acao: 'gravar', tabId: 2, cookie: ck({ name: 'recusado' }) });
  assert.match(r.erro, /recusou/);

  r = await s.tratar({ acao: 'importar', tabId: 2, texto: 'x=1; recusado=2' });
  assert.deepEqual(r.resultados.map((x) => [x.name, x.ok]), [['x', true], ['recusado', false]]);
  assert.equal(s.jar.find((c) => c.name === 'x').domain, 'www.site.com');

  r = await s.tratar({ acao: 'excluir', tabId: 2, cookies: s.jar.filter((c) => c.name !== 'ads') });
  assert.equal(r.excluidos, 2);
  assert.deepEqual(s.jar.map((c) => c.name), ['ads']);
});

test('serviço (Firefox): contêiner, FPI e partição; página não-web; pedido inválido', async () => {
  const s = apiFalsa('firefox');
  await s.tratar({ acao: 'gravar', tabId: 1, cookie: ck({ domain: 'site.com', hostOnly: false }) });
  assert.equal(s.jar[0].storeId, 'firefox-container-2');
  const r = await s.tratar({ acao: 'listar', tabId: 1 });
  assert.equal(r.cookies.length, 1);
  const getAll = s.chamadas.find((c) => c[0] === 'getAll')[1];
  assert.deepEqual(getAll, { firstPartyDomain: null, partitionKey: {}, domain: 'site.com', storeId: 'firefox-container-2' });
  const nw = await s.tratar({ acao: 'listar', tabId: 9 });
  assert.ok(nw.ok && !nw.cookies.length && /http/.test(nw.aviso));
  assert.equal((await s.tratar({ acao: 'xyz', tabId: 1 })).ok, false);
});
