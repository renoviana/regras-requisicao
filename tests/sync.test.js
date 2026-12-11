'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/common/syncmerge.js');
const { createSync, MAX_CONFLITOS } = require('../src/background/sync.js');

const r = (id, extra) => Object.assign({ id, name: id, type: 'cancel' }, extra);

// ---------- junção ----------
test('merge: une regras, vence a alteração mais nova, mantém a ordem local', () => {
  const a = { rules: [r('x', { name: 'x-velho' }), r('a')], meta: { x: 100, a: 50 }, tombstones: {} };
  const b = { rules: [r('b'), r('x', { name: 'x-novo' })], meta: { x: 200, b: 70 }, tombstones: {} };
  const m = M.merge(a, b, 1000);
  assert.deepEqual(m.rules.map((x) => x.name), ['x-novo', 'a', 'b']);
  assert.deepEqual(m.meta, { x: 200, a: 50, b: 70 });
});

test('merge: exclusão mais nova remove; alteração mais nova que a exclusão ressuscita', () => {
  const a = { rules: [r('x')], meta: { x: 100 }, tombstones: {} };
  const b = { rules: [], meta: {}, tombstones: { x: 150 } };
  assert.deepEqual(M.merge(a, b, 1000).rules, []);
  assert.equal(M.merge(a, b, 1000).tombstones.x, 150);
  const editada = { rules: [r('x')], meta: { x: 300 }, tombstones: {} };
  const m = M.merge(editada, b, 1000);
  assert.equal(m.rules.length, 1);
  assert.equal(m.tombstones.x, undefined);
});

test('merge: regra sem data perde para a com data; exclusões velhas são descartadas', () => {
  const m = M.merge({ rules: [r('x', { name: 'sem-data' })] }, { rules: [r('x', { name: 'com-data' })], meta: { x: 5 } }, 10);
  assert.equal(m.rules[0].name, 'com-data');
  const velha = M.merge({ rules: [], tombstones: { y: 1 } }, {}, 1 + M.TOMBSTONE_TTL_MS + 1);
  assert.deepEqual(velha.tombstones, {});
});

test('stamp: nova, alterada, igual e removida', () => {
  const old = [r('a'), r('b'), r('c')];
  const neu = [r('a'), r('b', { name: 'mudou' }), r('d')];
  const s = M.stamp(old, neu, { a: 1, b: 1, c: 1 }, {}, 500);
  assert.deepEqual(s.meta, { a: 1, b: 500, d: 500 });
  assert.deepEqual(s.tombstones, { c: 500 });
});

// ---------- dois computadores com uma assistant_api falsa ----------
const SERVIDOR = 'https://renoviana.com.br';
const CLIENT_ID = 'garimpo.apps.googleusercontent.com';

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

/** API falsa (contrato v1): configuracao-autenticacao, sessoes e regras-requisicao, com a regra de versão do servidor. */
function fakeApi() {
  const st = {
    docs: new Map(), // telegram_id -> {regras, datas, exclusoes, versao}
    sessoes: new Map(), // sessao -> telegram_id
    usuarios: { 'pessoa@gmail.com': 42 },
    calls: [],
    googleLigado: true,
    emailDoLogin: 'pessoa@gmail.com',
    antesDoPut: null, // gancho para simular outro computador gravando no meio
    contador: 0,
  };
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  st.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const u = new URL(url);
    st.calls.push(`${method} ${u.pathname}`);
    assert.equal(u.origin, SERVIDOR);
    if (u.pathname === '/api/v1/configuracao-autenticacao') return st.googleLigado ? json(200, { google_client_id: CLIENT_ID }) : json(404, {});
    if (u.pathname === '/api/v1/sessoes' && method === 'POST') {
      const corpo = JSON.parse(opts.body);
      assert.equal(corpo.provedor, 'GOOGLE');
      assert.equal(corpo.destino, 'EXTENSAO');
      const dados = JSON.parse(Buffer.from(corpo.credential.split('.')[1], 'base64url').toString());
      assert.equal(dados.aud, CLIENT_ID);
      const tid = st.usuarios[dados.email];
      if (!tid) return json(403, { detail: 'Esta conta do Google não tem acesso' });
      const sessao = 'sessao-' + ++st.contador;
      st.sessoes.set(sessao, tid);
      return json(201, { sessao, email: dados.email, telegram_id: tid });
    }
    if (u.pathname === '/api/v1/regras-requisicao') {
      const tid = st.sessoes.get(((opts.headers || {}).Authorization || '').replace('Bearer ', ''));
      if (!tid) return json(401, { detail: 'Não autorizado' });
      const doc = st.docs.get(tid) || { regras: [], datas: {}, exclusoes: {}, versao: 0 };
      if (method === 'GET') return json(200, JSON.parse(JSON.stringify(doc)));
      if (method === 'PUT') {
        if (st.antesDoPut) {
          const gancho = st.antesDoPut;
          st.antesDoPut = null;
          gancho(tid);
        }
        const corpo = JSON.parse(opts.body);
        const atual = st.docs.get(tid) || { versao: 0 };
        if (corpo.versao !== atual.versao) return json(409, { code: 'VERSAO_DESATUALIZADA', versao: atual.versao });
        st.docs.set(tid, { regras: corpo.regras, datas: corpo.datas, exclusoes: corpo.exclusoes, versao: atual.versao + 1 });
        return json(200, { versao: atual.versao + 1 });
      }
    }
    return json(404, {});
  };
  return st;
}

function device(server, clock, opcoes = {}) {
  if (!opcoes.semConsentimento) opcoes.semConsentimento = () => false;
  const data = { rules: [] };
  const listeners = [];
  const timers = [];
  const browser = {
    storage: {
      local: {
        async get(defaults) {
          const out = {};
          for (const [k, v] of Object.entries(defaults)) out[k] = k in data ? JSON.parse(JSON.stringify(data[k])) : v;
          return out;
        },
        async set(obj) {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: data[k], newValue: JSON.parse(JSON.stringify(v)) };
            data[k] = JSON.parse(JSON.stringify(v));
          }
          for (const l of listeners) await l(changes, 'local');
        },
      },
      onChanged: { addListener: (l) => listeners.push(l) },
    },
    permissions: {
      async contains(p) {
        assert.deepEqual(p, { data_collection: ['authenticationInfo', 'personallyIdentifyingInfo'] });
        return !opcoes.semConsentimento();
      },
    },
    identity: {
      getRedirectURL: () => 'https://hash.extensions.allizom.org/',
      async launchWebAuthFlow({ url, interactive }) {
        assert.equal(interactive, true);
        const p = new URL(url).searchParams;
        assert.equal(p.get('client_id'), CLIENT_ID);
        assert.equal(p.get('response_type'), 'id_token');
        assert.equal(p.get('redirect_uri'), 'https://hash.extensions.allizom.org/');
        const nonce = opcoes.nonceErrado ? 'outro' : p.get('nonce');
        const token = `${b64url({ alg: 'RS256' })}.${b64url({ aud: CLIENT_ID, email: server.emailDoLogin, nonce })}.assinatura`;
        return `https://hash.extensions.allizom.org/#id_token=${token}&authuser=0`;
      },
    },
  };
  const sync = createSync({
    browser,
    fetch: (...args) => server.fetch(...args),
    now: () => clock.t,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
  });
  // Como no background: toda alteração passa pelo onLocalChange.
  listeners.push((changes) => sync.onLocalChange(changes));
  const flush = async () => {
    while (timers.length) await timers.shift()();
    await sync.syncNow().catch(() => {});
  };
  // A interface grava só `rules`, como a página de opções.
  const save = (rules) => browser.storage.local.set({ rules });
  return { data, sync, save, flush, timers };
}

test('dois computadores: login, ida e volta, edições ao mesmo tempo e exclusão', async () => {
  const server = fakeApi();
  const clock = { t: 1_000_000 };
  const A = device(server, clock);
  const B = device(server, clock);

  // A já tinha regras antes de ligar a sincronização.
  await A.save([r('ads'), r('cors')]);
  clock.t += 1000;
  await A.sync.login(SERVIDOR + '/');
  assert.equal(A.data.syncConfig.server, SERVIDOR, 'barra final some');
  assert.equal(A.data.syncConfig.email, 'pessoa@gmail.com');
  assert.equal(A.data.syncStatus.state, 'ok');
  assert.equal(server.docs.get(42).versao, 1);

  // B entra e recebe as regras.
  await B.sync.login(SERVIDOR);
  assert.deepEqual(B.data.rules.map((x) => x.id), ['ads', 'cors']);

  // Ao mesmo tempo: A edita "ads", B cria "ua" e exclui "cors".
  clock.t += 1000;
  await A.save([r('ads', { name: 'ads-editada' }), r('cors')]);
  clock.t += 1000;
  await B.save([r('ads'), r('ua')]);
  await A.flush();
  await B.flush();
  await A.flush();

  const esperado = [['ads', 'ads-editada'], ['ua', 'ua']];
  assert.deepEqual(A.data.rules.map((x) => [x.id, x.name]), esperado);
  assert.deepEqual(B.data.rules.map((x) => [x.id, x.name]), esperado);
  assert.ok(server.docs.get(42).exclusoes.cors, 'a exclusão fica registrada no servidor');

  // Sem mudanças: não grava de novo.
  const puts = server.calls.filter((c) => c.startsWith('PUT')).length;
  await A.sync.syncNow();
  assert.equal(server.calls.filter((c) => c.startsWith('PUT')).length, puts);
});

test('409: outro computador gravou no meio; baixa de novo, junta e grava as duas', async () => {
  const server = fakeApi();
  const clock = { t: 2_000_000 };
  const A = device(server, clock);
  await A.sync.login(SERVIDOR);
  // Entre o GET e o PUT de A, outro computador grava a regra "x".
  server.antesDoPut = (tid) => {
    const doc = server.docs.get(tid);
    server.docs.set(tid, { regras: [r('x')], datas: { x: clock.t }, exclusoes: {}, versao: (doc ? doc.versao : 0) + 1 });
  };
  clock.t += 10;
  await A.save([r('minha')]);
  A.timers.length = 0;
  // Uma única sincronização precisa resolver o conflito sozinha.
  await A.sync.syncNow();

  assert.deepEqual(A.data.rules.map((x) => x.id).sort(), ['minha', 'x']);
  assert.deepEqual(server.docs.get(42).regras.map((x) => x.id).sort(), ['minha', 'x']);
  assert.ok(server.calls.filter((c) => c === 'PUT /api/v1/regras-requisicao').length >= 2);
});

test('conflito sem fim desiste com erro, sem travar', async () => {
  const server = fakeApi();
  const clock = { t: 1 };
  const A = device(server, clock);
  await A.sync.login(SERVIDOR);
  const original = server.fetch;
  server.fetch = async (url, opts = {}) => {
    if ((opts.method || 'GET') === 'PUT') return { ok: false, status: 409, json: async () => ({ versao: 99 }) };
    return original(url, opts);
  };
  clock.t += 5;
  await A.save([r('ads'), r('nova')]);
  await A.flush();
  assert.equal(A.data.syncStatus.state, 'error');
  assert.match(A.data.syncStatus.error, /ao mesmo tempo/);
  assert.equal(server.calls.filter((c) => c === 'GET /api/v1/regras-requisicao').length >= MAX_CONFLITOS + 1, true);
});

test('login: nonce que não confere, e-mail sem acesso e Google desligado no servidor', async () => {
  const server = fakeApi();
  const clock = { t: 1 };
  await assert.rejects(device(server, clock, { nonceErrado: true }).sync.login(SERVIDOR), /nonce/);

  server.emailDoLogin = 'estranho@gmail.com';
  const B = device(server, clock);
  await assert.rejects(B.sync.login(SERVIDOR), /não tem acesso/);
  assert.equal(B.data.syncConfig, undefined, 'nada é guardado');

  server.googleLigado = false;
  await assert.rejects(device(server, clock).sync.login(SERVIDOR), /desligado/);
  await assert.rejects(device(server, clock).sync.login('http://inseguro.com'), /https/);
});

test('sessão recusada (401) pede login de novo e para de chamar o servidor', async () => {
  const server = fakeApi();
  const clock = { t: 1 };
  const A = device(server, clock);
  await A.sync.login(SERVIDOR);
  server.sessoes.clear(); // token da API trocado: a sessão morreu

  await assert.rejects(A.sync.syncNow(), /Entre de novo/);
  assert.equal(A.data.syncStatus.state, 'login');
  assert.equal(A.data.syncConfig.sessao, '');

  const antes = server.calls.length;
  await assert.rejects(A.sync.syncNow());
  assert.equal(server.calls.length, antes, 'sem sessão, não chama o servidor');
});

test('desconectada não fala com o servidor, mas registra as datas', async () => {
  const server = fakeApi();
  const clock = { t: 1 };
  const A = device(server, clock);
  await A.sync.login(SERVIDOR);
  await A.sync.logout();
  assert.equal(A.data.syncConfig.active, false);
  assert.equal(A.data.syncConfig.sessao, '');

  const antes = server.calls.length;
  await A.save([r('ads'), r('nova')]);
  await A.flush();
  assert.equal(server.calls.length, antes);
  assert.ok(A.data.ruleMeta.nova);
});

test('edição durante a sincronização não é sobrescrita', async () => {
  const server = fakeApi();
  const clock = { t: 1000 };
  const A = device(server, clock);
  await A.sync.login(SERVIDOR);
  const original = server.fetch;
  // Enquanto o servidor responde ao GET, o usuário salva uma regra.
  server.fetch = async (url, opts = {}) => {
    if ((opts.method || 'GET') === 'GET' && url.endsWith('/api/v1/regras-requisicao')) {
      server.fetch = original;
      clock.t += 10;
      await A.save([r('durante')]);
    }
    return original(url, opts);
  };
  clock.t += 100;
  await A.save([r('antes')]);
  await A.flush();
  assert.deepEqual(A.data.rules.map((x) => x.id), ['durante']);
  assert.deepEqual(server.docs.get(42).regras.map((x) => x.id), ['durante']);
});

test('sem o consentimento de envio dos dados não entra nem sincroniza', async () => {
  const server = fakeApi();
  const clock = { t: 1_000_000 };
  let negado = true;
  const A = device(server, clock, { semConsentimento: () => negado });
  await assert.rejects(A.sync.login(SERVIDOR), /permissão/);
  assert.equal(A.data.syncConfig, undefined);

  negado = false;
  await A.save([r('ads')]);
  await A.sync.login(SERVIDOR);
  assert.equal(A.data.syncStatus.state, 'ok');

  // Permissão retirada depois (em about:addons): para de falar com o servidor e pede login.
  negado = true;
  const versao = server.docs.get(42).versao;
  await A.save([r('ads'), r('nova')]);
  await A.flush();
  assert.equal(server.docs.get(42).versao, versao);
  assert.equal(A.data.syncStatus.state, 'login');
});
