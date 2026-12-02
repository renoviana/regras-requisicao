/*
 * Bloqueador por listas de filtros (só Firefox): guarda a configuração, baixa e atualiza as listas, compila com o
 * FRRFiltros e responde ao background (bloquear a requisição?), às opções e ao popup.
 *
 * Storage (local):
 * - `bloqueador`: {ligado, listas: [{id, nome, url, ativa, propria}], meusFiltros, sitesLiberados} (escrito pelas
 *   opções e pelo popup);
 * - `bloqueadorEstado`: {listas: {id: {atualizadaEm, erro, titulo, expiraHoras, usados, ignorados, motivos}},
 *   compiladoEm, total} (escrito só aqui);
 * - `lista:<id>`: o texto baixado de cada lista.
 */
'use strict';

globalThis.FRRBloqueador = (() => {
  const F = globalThis.FRRFiltros;
  const L = globalThis.FRRListas;

  const ALARME = 'frr-listas';
  const HORAS_PADRAO = 96; // 4 dias, quando a lista não diz `! Expires:`
  const HORAS_MIN = 12;
  const HORAS_MAX = 24 * 7;

  let config = null;
  let estado = { listas: {} };
  let motor = null;
  let compilando = Promise.resolve();
  let registroCosmetico = null;
  const baixando = new Map(); // id → Promise
  // tabId → URLs bloqueadas desde a última navegação (o Firefox repete a mesma URL: pré-carregamento e parser).
  const porAba = new Map();

  const ativas = () => (config ? config.listas.filter((l) => l.ativa) : []);

  async function salvarEstado() {
    await browser.storage.local.set({ bloqueadorEstado: estado });
  }

  // ---------- listas ----------
  /** Baixa uma lista (o cache HTTP revalida com ETag/Last-Modified) e guarda o texto. true se baixou. */
  function baixar(lista) {
    if (baixando.has(lista.id)) return baixando.get(lista.id);
    const p = (async () => {
      const e = Object.assign({}, estado.listas[lista.id]);
      try {
        const r = await fetch(lista.url, { cache: 'no-cache', credentials: 'omit' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const texto = await r.text();
        if (!texto.trim()) throw new Error('a lista veio vazia');
        if (/^\s*<(?:!doctype|html)/i.test(texto)) throw new Error('o endereço devolveu uma página HTML, não uma lista');
        const cab = F.cabecalho(texto);
        await browser.storage.local.set({ ['lista:' + lista.id]: texto });
        Object.assign(e, { atualizadaEm: Date.now(), erro: null, titulo: cab.titulo, expiraHoras: cab.expiraHoras });
        return true;
      } catch (err) {
        e.erro = String(err && err.message ? err.message : err);
        e.tentativaEm = Date.now();
        return false;
      } finally {
        estado.listas = Object.assign({}, estado.listas, { [lista.id]: e });
        await salvarEstado();
        baixando.delete(lista.id);
      }
    })();
    baixando.set(lista.id, p);
    return p;
  }

  function vencida(lista) {
    const e = estado.listas[lista.id];
    if (!e || !e.atualizadaEm) return !e || !e.tentativaEm || Date.now() - e.tentativaEm > 30 * 60 * 1000;
    const horas = Math.min(HORAS_MAX, Math.max(HORAS_MIN, e.expiraHoras || HORAS_PADRAO));
    return Date.now() - e.atualizadaEm > horas * 3600 * 1000;
  }

  /** Atualiza as listas ativas vencidas (ou as indicadas, com `forcar`) e recompila se alguma mudou. */
  async function atualizar(ids, forcar) {
    if (!config || !config.ligado) return;
    const alvo = ativas().filter((l) => (ids ? ids.includes(l.id) : true) && (forcar || vencida(l)));
    if (!alvo.length) return;
    const mudou = await Promise.all(alvo.map(baixar));
    if (mudou.some(Boolean)) await compilar();
  }

  // ---------- compilação ----------
  function compilar() {
    compilando = compilando.then(async () => {
      if (!config || !config.ligado) {
        motor = null;
        return;
      }
      const lista = ativas();
      const textos = await browser.storage.local.get(lista.map((l) => 'lista:' + l.id));
      const entrada = lista.filter((l) => textos['lista:' + l.id]).map((l) => ({ id: l.id, texto: textos['lista:' + l.id] }));
      if (config.meusFiltros && config.meusFiltros.trim()) entrada.push({ id: 'meus', texto: config.meusFiltros });
      const t0 = performance.now();
      motor = F.compilar(entrada);
      const listas = Object.assign({}, estado.listas);
      for (const [id, est] of Object.entries(motor.listas)) listas[id] = Object.assign({}, listas[id], est);
      estado = Object.assign({}, estado, { listas, compiladoEm: Date.now(), total: motor.total, ms: Math.round(performance.now() - t0) });
      await salvarEstado();
      aoCompilar.forEach((f) => f());
    }).catch((e) => console.error('[regras] bloqueador: falha ao compilar', e));
    return compilando;
  }
  const aoCompilar = [];

  /** O content script de ocultar elementos fica registrado só com o bloqueador ligado. */
  async function registrarCosmetico() {
    const querer = !!(config && config.ligado);
    if (querer === !!registroCosmetico) return;
    if (registroCosmetico) {
      const r = registroCosmetico;
      registroCosmetico = null;
      await r.unregister().catch(() => {});
      return;
    }
    registroCosmetico = await browser.contentScripts.register({
      matches: ['http://*/*', 'https://*/*'],
      js: [{ file: '/src/content/cosmetico.js' }],
      runAt: 'document_start',
      allFrames: true,
    });
  }

  async function carregar() {
    const s = await browser.storage.local.get({ bloqueador: null, bloqueadorEstado: { listas: {} } });
    config = s.bloqueador || L.configInicial();
    estado = s.bloqueadorEstado || { listas: {} };
    await registrarCosmetico().catch((e) => console.error('[regras] bloqueador: content script', e));
    await compilar();
    if (config.ligado) {
      // Lista ativa sem texto (acabou de ser ligada): baixa já; as demais seguem o prazo.
      const textos = await browser.storage.local.get(ativas().map((l) => 'lista:' + l.id));
      const faltando = ativas().filter((l) => !textos['lista:' + l.id]).map((l) => l.id);
      if (faltando.length) await atualizar(faltando, true);
      atualizar();
    }
  }

  // ---------- sites liberados e decisão ----------
  function hostDe(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  function liberado(host) {
    if (!host || !config) return false;
    return (config.sitesLiberados || []).some((d) => host === d || host.endsWith('.' + d));
  }

  /** URL da página da aba (o topo da cadeia de frames, como no motor das regras). */
  function paginaDe(details) {
    if (details.type === 'main_frame') return details.url;
    const anc = details.frameAncestors;
    if (anc && anc.length) return anc[anc.length - 1].url;
    return details.documentUrl || details.originUrl || '';
  }

  /**
   * Chamado no onBeforeRequest: {filtro, lista, nomeLista} se a requisição deve ser bloqueada, senão null. Não
   * bloqueia a navegação da aba (main_frame) nem o que não vem de uma aba (a própria extensão baixando as listas).
   */
  function decidir(details) {
    if (details.type === 'main_frame') {
      if (details.tabId >= 0) porAba.delete(details.tabId);
      return null;
    }
    if (!motor || !config || !config.ligado || details.tabId < 0) return null;
    if (liberado(hostDe(paginaDe(details)))) return null;
    const b = F.bloqueio(motor, details);
    if (!b) return null;
    if (!porAba.has(details.tabId)) porAba.set(details.tabId, new Set());
    const urls = porAba.get(details.tabId);
    if (urls.size < 5000) urls.add(details.url);
    const l = config.listas.find((x) => x.id === b.lista);
    return Object.assign(b, { nomeLista: b.lista === 'meus' ? 'Meus filtros' : l ? l.nome : b.lista });
  }

  // ---------- ocultar elementos ----------
  /** Insere o CSS no frame que pediu. Origem `user`: a página não consegue sobrescrever o display:none. */
  function inserirCss(sender, seletores) {
    if (!seletores.length || !sender.tab) return Promise.resolve();
    return browser.tabs.insertCSS(sender.tab.id, {
      code: F.css(seletores), frameId: sender.frameId || 0, cssOrigin: 'user', runAt: 'document_start',
    }).catch(() => {});
  }

  /** Pedido do cosmetico.js: `site` (CSS do host e genéricos sem chave) ou `genericos` (das classes e ids vistos). */
  async function cosmetico(msg, sender) {
    await compilando;
    if (!motor || !config || !config.ligado || !sender || !sender.tab) return { generico: false };
    const topo = sender.tab.url || msg.url;
    if (liberado(hostDe(topo))) return { generico: false };
    if (msg.acao === 'site') {
      const r = F.cosmeticoDoSite(motor, msg.url);
      await inserirCss(sender, r.seletores);
      return { generico: r.generico };
    }
    if (msg.acao === 'genericos') {
      await inserirCss(sender, F.cosmeticoGenerico(motor, msg.url, (msg.chaves || []).slice(0, 5000)));
      return { ok: true };
    }
    return { generico: false };
  }

  // ---------- mensagens (opções e popup) ----------
  async function mensagem(msg) {
    if (msg.acao === 'atualizar') {
      await atualizar(msg.id ? [msg.id] : null, true);
      return { ok: true, estado };
    }
    if (msg.acao === 'aba') {
      return { ok: true, ligado: !!(config && config.ligado), bloqueados: (porAba.get(msg.tabId) || new Set()).size, liberado: liberado(hostDe(msg.url || '')) };
    }
    return { ok: false };
  }

  // ---------- início ----------
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.bloqueador) return;
    const antes = config;
    config = changes.bloqueador.newValue || L.configInicial();
    const chave = (c) => c && JSON.stringify([c.ligado, c.listas.filter((l) => l.ativa).map((l) => l.id + l.url), c.meusFiltros]);
    if (chave(antes) !== chave(config)) carregar();
  });
  browser.tabs.onRemoved.addListener((tabId) => porAba.delete(tabId));
  browser.alarms.create(ALARME, { periodInMinutes: 60 });
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARME) atualizar();
  });
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === 'frr-bloqueador') return mensagem(msg);
    if (msg && msg.type === 'frr-cosmetico') return cosmetico(msg, sender);
    return undefined;
  });
  const pronto = carregar();

  return {
    decidir, pronto, aoCompilar, liberado, hostDe,
    motor: () => motor,
    config: () => config,
  };
})();
