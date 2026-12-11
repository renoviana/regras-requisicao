/*
 * Sincronização das regras pela assistant_api (`/api/v1/regras-requisicao`, contrato v1 desde 2026-12-11), com
 * login pelo Google.
 *
 * - Login: a extensão lê o client id em `<servidor>/api/v1/configuracao-autenticacao` (o mesmo do botão do Garimpo e do
 *   /login), pede um ID token ao Google por identity.launchWebAuthFlow (com nonce conferido na volta) e o troca em
 *   `POST /api/v1/sessoes` (`provedor: GOOGLE`, `destino: EXTENSAO`) pela sessão da extensão. Essa sessão só abre as
 *   regras e fica presa ao token da API que
 *   o usuário já tem; nenhum token novo é emitido.
 * - Ciclo: baixa o estado do servidor, junta com o local regra por regra (syncmerge.js), grava no local o que mudou e
 *   envia com a versão lida. Com 409 (outro computador gravou antes), repete até MAX_CONFLITOS vezes. Roda ao entrar,
 *   ao abrir o navegador, a cada SYNC_INTERVAL_MS e PUSH_DELAY_MS depois de uma alteração local.
 * - O interruptor geral (enabled) não sincroniza: pausar num computador não pausa nos outros.
 *
 * createSync recebe as dependências (browser, fetch, relógio) para os testes rodarem sem rede.
 */
(function (root) {
  'use strict';

  const M = root.FRRSyncMerge || (typeof require !== 'undefined' ? require('../common/syncmerge.js') : null);

  const SERVIDOR_PADRAO = 'https://renoviana.com.br';
  const SYNC_INTERVAL_MS = 5 * 60 * 1000;
  const PUSH_DELAY_MS = 2000;
  const MAX_CONFLITOS = 3;
  // Dados que a sincronização manda ao servidor (declarados como opcionais no manifest): o login do Google e o e-mail
  // que vem nele. A página de opções pede o consentimento ao clicar em "Entrar com Google".
  const DADOS_SYNC = ['authenticationInfo', 'personallyIdentifyingInfo'];

  class SyncError extends Error {
    constructor(message, code) {
      super(message);
      this.code = code;
    }
  }

  function base64urlJson(parte) {
    const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function nonceAleatorio() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function normalizarServidor(url) {
    const s = String(url || SERVIDOR_PADRAO).trim().replace(/\/+$/, '');
    let u;
    try {
      u = new URL(s);
    } catch (e) {
      throw new SyncError('Endereço do servidor inválido.', 'config');
    }
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      throw new SyncError('O servidor precisa usar https.', 'config');
    }
    return s;
  }

  function createSync(deps) {
    const api = deps.browser;
    const doFetch = deps.fetch;
    const now = deps.now || (() => Date.now());
    const schedule = deps.setTimeout || setTimeout;
    const unschedule = deps.clearTimeout || clearTimeout;
    const storage = api.storage.local;

    let chain = Promise.resolve();
    let pushTimer = null;

    async function getConfig() {
      const { syncConfig } = await storage.get({ syncConfig: {} });
      return Object.assign({ server: SERVIDOR_PADRAO, sessao: '', email: '', active: false }, syncConfig);
    }

    async function setConfig(patch) {
      const cfg = Object.assign(await getConfig(), patch);
      await storage.set({ syncConfig: cfg });
      return cfg;
    }

    async function setStatus(patch) {
      const { syncStatus } = await storage.get({ syncStatus: {} });
      await storage.set({ syncStatus: Object.assign({}, syncStatus, patch) });
    }

    async function lerJson(res) {
      try {
        return await res.json();
      } catch (e) {
        return {};
      }
    }

    // ---------- login ----------
    async function pedirIdToken(clientId) {
      const nonce = nonceAleatorio();
      const p = new URLSearchParams({
        client_id: clientId,
        response_type: 'id_token',
        redirect_uri: api.identity.getRedirectURL(),
        scope: 'openid email',
        nonce,
        prompt: 'select_account',
      });
      let volta;
      try {
        volta = await api.identity.launchWebAuthFlow({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + p, interactive: true });
      } catch (e) {
        throw new SyncError(`Login cancelado ou recusado: ${e.message || e}`, 'login');
      }
      const params = new URLSearchParams(String(volta).split('#')[1] || '');
      if (params.get('error')) throw new SyncError(`O Google recusou o login: ${params.get('error')}`, 'login');
      const idToken = params.get('id_token');
      if (!idToken) throw new SyncError('O Google não devolveu o login.', 'login');
      let dados;
      try {
        dados = base64urlJson(idToken.split('.')[1]);
      } catch (e) {
        throw new SyncError('Resposta do Google inválida.', 'login');
      }
      // O nonce prova que este login foi pedido agora, por esta extensão.
      if (dados.nonce !== nonce) throw new SyncError('Resposta do Google não confere (nonce).', 'login');
      return idToken;
    }

    // Firefox anterior ao 140 não conhece data_collection: aí não há consentimento a conferir.
    async function consentiu() {
      if (!api.permissions || !api.permissions.contains) return true;
      try {
        return await api.permissions.contains({ data_collection: DADOS_SYNC });
      } catch (e) {
        return true;
      }
    }

    async function login(server) {
      if (!(await consentiu())) throw new SyncError('Sem permissão para enviar o login ao servidor.', 'login');
      const base = normalizarServidor(server != null ? server : (await getConfig()).server);
      const conf = await doFetch(`${base}/api/v1/configuracao-autenticacao`);
      if (conf.status === 404) throw new SyncError('O login com Google está desligado nesse servidor.', 'config');
      if (!conf.ok) throw new SyncError(`O servidor respondeu ${conf.status}.`, 'http');
      const { google_client_id: clientId } = await lerJson(conf);
      if (!clientId) throw new SyncError('O servidor não informou o client id do Google.', 'config');

      const idToken = await pedirIdToken(clientId);
      const res = await doFetch(`${base}/api/v1/sessoes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provedor: 'GOOGLE', credential: idToken, destino: 'EXTENSAO' }),
      });
      const corpo = await lerJson(res);
      // Erros em Problem Details (RFC 9457): `detail` é a mensagem para a pessoa.
      if (res.status === 403) throw new SyncError(corpo.detail || 'Esta conta do Google não tem acesso.', 'login');
      if (!res.ok || !corpo.sessao) throw new SyncError(corpo.detail || `O servidor respondeu ${res.status}.`, 'login');

      await setConfig({ server: base, sessao: corpo.sessao, email: corpo.email || '', active: true });
      await setStatus({ state: 'ok', email: corpo.email || '', error: '' });
      return syncNow();
    }

    async function logout() {
      if (pushTimer) unschedule(pushTimer);
      pushTimer = null;
      await setConfig({ sessao: '', email: '', active: false });
      await setStatus({ state: 'off', error: '', email: '' });
    }

    // ---------- servidor ----------
    async function request(cfg, method, body) {
      if (!cfg.sessao) throw new SyncError('Entre de novo com o Google.', 'login');
      const res = await doFetch(`${cfg.server}/api/v1/regras-requisicao`, {
        method,
        headers: Object.assign({ Authorization: `Bearer ${cfg.sessao}` }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) {
        // Sessão vencida ou token da API trocado: não adianta insistir.
        await setConfig({ sessao: '' });
        throw new SyncError('A sessão expirou. Entre de novo com o Google.', 'login');
      }
      return res;
    }

    async function lerRemoto(cfg) {
      const res = await request(cfg, 'GET');
      if (!res.ok) throw new SyncError(`O servidor respondeu ${res.status}.`, 'http');
      const d = await lerJson(res);
      return { state: M.normalizeState({ rules: d.regras, meta: d.datas, tombstones: d.exclusoes }), versao: d.versao || 0 };
    }

    async function localState() {
      const d = await storage.get({ rules: [], ruleMeta: {}, tombstones: {} });
      return { rules: d.rules, meta: d.ruleMeta, tombstones: d.tombstones };
    }

    async function runSync() {
      const cfg = await getConfig();
      if (!cfg.active) return { skipped: true };
      if (!(await consentiu())) {
        await setStatus({ state: 'login', error: 'A permissão de envio dos dados foi retirada.' });
        return { skipped: true };
      }
      await setStatus({ state: 'syncing', error: '' });
      try {
        for (let tentativa = 0; tentativa <= MAX_CONFLITOS; tentativa++) {
          const remoto = await lerRemoto(cfg);
          // O local é lido só depois da ida ao servidor, e entre esta leitura e a gravação abaixo não há rede: uma
          // edição feita enquanto o servidor respondia já entra na junção.
          const local = await localState();
          const merged = M.merge(local, remoto.state, now());
          if (!M.same(merged, local)) {
            // Regras e datas juntas: onLocalChange reconhece a escrita da sincronização.
            await storage.set({ rules: merged.rules, ruleMeta: merged.meta, tombstones: merged.tombstones });
          }
          if (M.same(merged, remoto.state)) {
            await setStatus({ state: 'ok', lastSync: now(), error: '', rules: merged.rules.length });
            return { rules: merged.rules.length, versao: remoto.versao };
          }
          const res = await request(cfg, 'PUT', {
            regras: merged.rules, datas: merged.meta, exclusoes: merged.tombstones, versao: remoto.versao,
          });
          if (res.ok) {
            const { versao } = await lerJson(res);
            await setStatus({ state: 'ok', lastSync: now(), error: '', rules: merged.rules.length });
            return { rules: merged.rules.length, versao };
          }
          if (res.status !== 409) {
            const corpo = await lerJson(res);
            throw new SyncError(corpo.detail || `O servidor respondeu ${res.status}.`, 'http');
          }
          // 409: outro computador gravou no meio. Baixa de novo e junta.
        }
        throw new SyncError('Outro computador está gravando ao mesmo tempo; tento de novo em instantes.', 'conflito');
      } catch (e) {
        const err = e instanceof SyncError ? e : new SyncError(`Sem conexão com o servidor: ${e.message || e}`, 'rede');
        await setStatus({ state: err.code === 'login' ? 'login' : 'error', error: err.message });
        throw err;
      }
    }

    /** Uma sincronização por vez. */
    function syncNow() {
      const run = chain.then(runSync);
      chain = run.catch(() => {});
      return run;
    }

    /**
     * Chamado pelo storage.onChanged. Alteração feita pela interface (só `rules`) ganha data e exclusões, e agenda o
     * envio. A escrita da própria sincronização traz `ruleMeta` junto e é ignorada.
     */
    async function onLocalChange(changes) {
      if (!changes.rules || changes.ruleMeta) return;
      const d = await storage.get({ ruleMeta: {}, tombstones: {} });
      const next = M.stamp(changes.rules.oldValue || [], changes.rules.newValue || [], d.ruleMeta, d.tombstones, now());
      await storage.set({ ruleMeta: next.meta, tombstones: next.tombstones });
      const cfg = await getConfig();
      if (!cfg.active || !cfg.sessao) return;
      if (pushTimer) unschedule(pushTimer);
      pushTimer = schedule(() => {
        pushTimer = null;
        syncNow().catch(() => {});
      }, PUSH_DELAY_MS);
    }

    return { login, logout, syncNow, onLocalChange, getConfig, SyncError };
  }

  const exported = { createSync, SERVIDOR_PADRAO, SYNC_INTERVAL_MS, PUSH_DELAY_MS, MAX_CONFLITOS };
  root.FRRSync = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : this);
