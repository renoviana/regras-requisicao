/*
 * Seletor de user-agent do popup, sem API do navegador.
 *
 * Cada escolha vira uma regra comum do tipo userAgent, marcada `origem: 'seletor'`, para o motor, a tradução do
 * Chrome, o painel do DevTools e a sincronização funcionarem com ela sem caminho novo:
 * - todos os sites: condição de requisição wildcard `*`;
 * - um site: condição de página com o host da aba.
 * As regras de site ficam no topo da lista e a geral logo depois delas: a primeira regra de user-agent que casa vence
 * (motor, página e Chrome), então o site vence a geral, e o seletor vence as regras manuais abaixo.
 * "Padrão do navegador" apaga a regra do seletor daquele alcance.
 */
(function (root) {
  'use strict';

  const C = root.FRRCore || (typeof require !== 'undefined' ? require('./core.js') : null);

  const ORIGEM = 'seletor';

  function doSeletor(r) {
    return !!r && r.origem === ORIGEM;
  }

  /** A regra do seletor para o alcance ('site' com o host, ou 'todos'), ou null. */
  function regraDoAlcance(rules, alcance, host) {
    return (rules || []).find((r) => doSeletor(r) && r.uaAlcance === alcance && (alcance === 'todos' || r.uaHost === host)) || null;
  }

  function novoId() {
    return (typeof crypto !== 'undefined' && crypto.randomUUID && crypto.randomUUID())
      || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  /**
   * Nova lista de regras com a escolha aplicada. preset = {label, userAgent} ou null (padrão do navegador).
   * A regra trocada mantém o id, para a sincronização ver uma alteração e não exclusão + criação.
   */
  function aplicar(rules, escolha) {
    const { alcance, host, preset } = escolha;
    if (alcance === 'site' && !host) throw new Error('alcance "site" sem host');
    const atual = regraDoAlcance(rules, alcance, host);
    const lista = (rules || []).filter((r) => r !== atual);
    if (!preset || !preset.userAgent) return lista;
    const regra = {
      id: atual ? atual.id : novoId(),
      type: 'userAgent',
      name: `User-Agent: ${preset.label} (${alcance === 'site' ? host : 'todos os sites'})`,
      enabled: true,
      origem: ORIGEM,
      uaAlcance: alcance,
      preset: preset.label,
      userAgent: preset.userAgent,
      conditions: [alcance === 'site'
        ? { scope: 'page', key: 'host', operator: 'equals', value: host }
        : { scope: 'request', key: 'url', operator: 'wildcard', value: '*' }],
      match: 'any',
      exclusions: [],
      filters: { resourceTypes: [], methods: [] },
    };
    if (alcance === 'site') {
      regra.uaHost = host;
      return [regra].concat(lista);
    }
    let i = 0;
    while (i < lista.length && doSeletor(lista[i]) && lista[i].uaAlcance === 'site') i++;
    return lista.slice(0, i).concat([regra], lista.slice(i));
  }

  /** A regra de user-agent que vale para uma página (a primeira ligada que casa), ou null. */
  function efetiva(rules, url) {
    if (!/^https?:/i.test(String(url || ''))) return null;
    const ctx = { url, pageUrl: url };
    return (rules || []).find((r) => r && r.enabled !== false && r.type === 'userAgent' && r.userAgent && C.matchRule(r, ctx)) || null;
  }

  /** Predefinições da extensão mais as próprias (storage `uaPresets`), sem repetir user-agent. */
  function predefinicoes(padrao, proprias) {
    const vistos = new Set();
    return (padrao || []).concat((proprias || []).map((p) => Object.assign({ propria: true }, p)))
      .filter((p) => p && p.userAgent && !vistos.has(p.userAgent) && vistos.add(p.userAgent));
  }

  const api = { ORIGEM, doSeletor, regraDoAlcance, aplicar, efetiva, predefinicoes };
  root.FRRUserAgent = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
