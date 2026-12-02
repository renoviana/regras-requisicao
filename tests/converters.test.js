'use strict';

// Conversores de requisição em código (vindos do request2code) e o tipo de recurso do filtro do painel.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/devtools/converters.js');

const entrada = (extra) => ({
  request: Object.assign({
    method: 'POST',
    url: 'https://api.site.com/v1/itens?x=1',
    headers: [
      { name: ':authority', value: 'api.site.com' },
      { name: 'Content-Type', value: 'application/json' },
      { name: 'Content-Length', value: '13' },
      { name: 'Authorization', value: 'Bearer abc' },
      { name: 'Cookie', value: 'sessao=123; tema=escuro' },
    ],
    postData: { text: '{"nome":"a","ok":true,"n":null}' },
  }, extra),
  response: { status: 200, content: { mimeType: 'application/json' } },
});

test('headers do HTTP/2 e Content-Length ficam fora do código', () => {
  assert.deepEqual(C.headersUteis(entrada().request).map((h) => h.name), ['Content-Type', 'Authorization', 'Cookie']);
  for (const conv of Object.values(C.converters)) {
    const codigo = conv.convert(entrada());
    assert.ok(!codigo.includes(':authority'), conv.label);
    assert.ok(!/Content-Length/i.test(codigo), conv.label);
  }
});

test('Python: JSON vira dict, cookies à parte, método do requests', () => {
  const py = C.harToPython(entrada());
  assert.match(py, /^import requests/);
  assert.match(py, /json_data = \{\n {4}'nome': 'a',\n {4}'ok': True,\n {4}'n': None,\n\}/);
  assert.match(py, /cookies = \{\n {4}'sessao': '123',\n {4}'tema': 'escuro',\n\}/);
  assert.ok(!/'Cookie'/.test(py), 'o Cookie não vai nos headers');
  assert.match(py, /response = requests\.post\(\n {4}'https:\/\/api\.site\.com\/v1\/itens\?x=1',\n {4}headers=headers,\n {4}cookies=cookies,\n {4}json=json_data,\n\)/);
  assert.match(C.harToPython(entrada({ method: 'PROPFIND' })), /requests\.request\('PROPFIND',/);
});

test('Python: form-urlencoded, multipart e texto', () => {
  const form = entrada({ headers: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }], postData: { text: 'a=1&b=x+y' } });
  assert.match(C.harToPython(form), /data = \{\n {4}'a': '1',\n {4}'b': 'x y',\n\}/);
  const multi = entrada({ headers: [{ name: 'Content-Type', value: 'multipart/form-data; boundary=x' }], postData: { text: '', params: [{ name: 'arquivo', value: 'a.txt' }] } });
  assert.match(C.harToPython(multi), /# multipart\/form-data: ajuste 'files'[\s\S]*files = \{\n {4}'arquivo': 'a\.txt',/);
  const texto = entrada({ headers: [], postData: { text: "linha'1\nlinha2" } });
  assert.match(C.harToPython(texto), /data = 'linha\\'1\\nlinha2'/);
});

test('fetch: lê como texto e tenta JSON; sem Cookie; GET sem opções', () => {
  const js = C.harToFetch(entrada());
  assert.match(js, /method: "POST"/);
  assert.match(js, /const body = JSON\.stringify\(\{\n {2}"nome": "a",/);
  assert.match(js, /const text = await response\.text\(\);\nlet data = text;\ntry \{ data = JSON\.parse\(text\); \}/);
  assert.ok(!/response\.json\(\)/.test(js));
  assert.ok(!/Cookie/.test(js));
  const get = C.harToFetch({ request: { method: 'GET', url: 'https://a.com/', headers: [] } });
  assert.match(get, /const response = await fetch\("https:\/\/a\.com\/"\);/);
});

test('cURL: escapa aspas, $ e crase; cookie em -b', () => {
  const curl = C.harToCurl(entrada({ postData: { text: '{"v":"$HOME `x`"}' } }));
  assert.match(curl, /^curl -X POST \\\n {2}-H "Content-Type: application\/json"/);
  assert.match(curl, / -b "sessao=123; tema=escuro"/);
  assert.match(curl, /--data-raw "\{\\"v\\":\\"\\\$HOME \\`x\\`\\"\}"/);
  assert.match(curl, / {2}"https:\/\/api\.site\.com\/v1\/itens\?x=1"$/);
});

test('PHP e Go', () => {
  const php = C.harToPhp(entrada());
  assert.match(php, /^<\?php/);
  assert.match(php, /CURLOPT_CUSTOMREQUEST, 'POST'/);
  assert.match(php, /CURLOPT_COOKIE, 'sessao=123; tema=escuro'/);
  assert.match(php, /CURLOPT_POSTFIELDS, '\{"nome":"a","ok":true,"n":null\}'/);
  const go = C.harToGo(entrada());
  assert.match(go, /"strings"/);
  assert.match(go, /http\.NewRequest\("POST", "https:\/\/api\.site\.com\/v1\/itens\?x=1", body\)/);
  assert.match(go, /req\.Header\.Set\("Cookie", "sessao=123; tema=escuro"\)/);
  const goGet = C.harToGo({ request: { method: 'GET', url: 'https://a.com', headers: [] } });
  assert.ok(!goGet.includes('"strings"'));
  assert.match(goGet, /, nil\)/);
});

test('realce escapa HTML e marca strings, palavras e comentários', () => {
  const html = C.highlightJS('const x = "<script>"; // comentário <b>');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /<span class="str">"&lt;script&gt;"<\/span>/);
  assert.match(html, /<span class="cm">\/\/ comentário &lt;b&gt;<\/span>/);
  assert.match(html, /<span class="kw">const<\/span> <span class="var">x<\/span>/);
  const py = C.highlightPython("x = 'a # não é comentário'  # é comentário");
  assert.match(py, /<span class="str">'a # não é comentário'<\/span>/);
  assert.match(py, /<span class="cm"># é comentário<\/span>/);
  // Todo conversor gera código que o próprio realce aceita sem lançar.
  for (const conv of Object.values(C.converters)) assert.ok(conv.highlight(conv.convert(entrada())).length > 0);
});

test('tipo de recurso', () => {
  const com = (mime, rt) => ({ _resourceType: rt, response: { content: { mimeType: mime } } });
  assert.equal(C.getResourceType(com('', 'fetch')), 'xhr');
  assert.equal(C.getResourceType(com('', 'document')), 'doc');
  assert.equal(C.getResourceType(com('application/json')), 'xhr');
  assert.equal(C.getResourceType(com('text/javascript')), 'js');
  assert.equal(C.getResourceType(com('text/css; charset=utf-8')), 'css');
  assert.equal(C.getResourceType(com('image/png')), 'img');
  assert.equal(C.getResourceType(com('text/html')), 'doc');
  assert.equal(C.getResourceType(com('font/woff2')), 'other');
  assert.equal(C.getResourceType(null, 'xmlhttprequest'), 'xhr');
  assert.equal(C.getResourceType(null, 'sub_frame'), 'doc');
  assert.equal(C.getResourceType(null, 'font'), 'other');
});
