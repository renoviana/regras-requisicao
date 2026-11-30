'use strict';

// Roda core.js + hook.js num contexto vm com fetch e XMLHttpRequest falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function page(rules) {
  const sent = [];
  class FakeXHR {
    open(method, url) { this.m = method; this.u = url; }
    send(body) { sent.push({ via: 'xhr', method: this.m, url: this.u, body }); }
  }
  const ctx = {
    URL, Request, console, Promise, JSON,
    location: { href: 'https://app.site.com/page' },
    XMLHttpRequest: FakeXHR,
    fetch: async (input, init) => {
      const body = init && 'body' in init ? init.body : input instanceof Request ? await input.text() : undefined;
      sent.push({ via: 'fetch', url: input instanceof Request ? input.url : String(input), body });
      return 'ok';
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src/common/core.js'), ctx);
  vm.runInContext(read('src/page/hook.js'), ctx);
  ctx.__frrCfg = { rules }; // como o content script entrega (depois do hook, leitura preguiçosa)
  return { ctx, sent };
}

const bodyRule = (mod, extra) => Object.assign({
  type: 'requestBody', name: 't', source: { key: 'url', operator: 'contains', value: '/api', methods: ['POST'] }, mod,
}, extra);

test('fetch com corpo string é transformado; global do core some da página', async () => {
  const { ctx, sent } = page([bodyRule({ mode: 'jsonMerge', value: '{"vip":true}' })]);
  assert.equal(ctx.FRRCore, undefined);
  await ctx.fetch('/api/x', { method: 'POST', body: '{"a":1}' });
  assert.deepEqual(sent[0], { via: 'fetch', url: '/api/x', body: '{"a":1,"vip":true}' });
  assert.equal(ctx.__frrCfg, undefined, 'config é recolhida da página');
});

test('fetch GET e URL fora da regra passam intactos', async () => {
  const { ctx, sent } = page([bodyRule({ mode: 'replace', value: 'X' })]);
  await ctx.fetch('/api/x');
  await ctx.fetch('/outra', { method: 'POST', body: 'b' });
  assert.equal(sent[0].body, undefined);
  assert.equal(sent[1].body, 'b');
});

test('fetch com Request', async () => {
  const { ctx, sent } = page([bodyRule({ mode: 'findReplace', find: 'a', replace: 'b' })]);
  await ctx.fetch(new Request('https://app.site.com/api/r', { method: 'POST', body: 'aaa' }));
  assert.equal(sent[0].body, 'bbb');
});

test('XHR: string transformada, corpo vazio só com replace', () => {
  const { ctx, sent } = page([bodyRule({ mode: 'replace', value: 'novo' })]);
  let x = new ctx.XMLHttpRequest();
  x.open('POST', '/api/1');
  x.send('velho');
  x = new ctx.XMLHttpRequest();
  x.open('post', '/api/2');
  x.send();
  assert.deepEqual(sent.map((s) => s.body), ['novo', 'novo']);

  const p2 = page([bodyRule({ mode: 'findReplace', find: 'a', replace: 'b' })]);
  x = new p2.ctx.XMLHttpRequest();
  x.open('POST', '/api/3');
  x.send();
  assert.equal(p2.sent[0].body, undefined);
});

test('JSON inválido mantém o corpo original', async () => {
  const { ctx, sent } = page([bodyRule({ mode: 'jsonMerge', value: '{"a":1}' })]);
  const warn = console.warn;
  console.warn = () => {};
  try {
    await ctx.fetch('/api', { method: 'POST', body: 'nao-json' });
  } finally {
    console.warn = warn;
  }
  assert.equal(sent[0].body, 'nao-json');
});
