/*
 * Motor de regras sem API do navegador: recebe as regras ativas e os "details" do webRequest
 * e devolve o que fazer. O background só liga isso aos eventos; os testes chamam direto.
 */
(function (root) {
  'use strict';

  const C = root.FRRCore || (typeof require !== 'undefined' ? require('./core.js') : null);

  const URL_TYPES = ['redirect', 'replace', 'queryParam'];
  const MAX_DELAY_MS = 60000;
  const CSP_HEADERS = ['content-security-policy', 'x-webkit-csp', 'x-content-security-policy'];

  function on(rules) {
    return (rules || []).filter((r) => r && r.enabled !== false);
  }

  function filterOf(details) {
    return { type: details.type, method: details.method };
  }

  function normalize(url) {
    try {
      return new URL(url).href;
    } catch (e) {
      return null;
    }
  }

  function applyUrlRule(rule, url, match) {
    switch (rule.type) {
      case 'redirect':
        return rule.destination ? C.applyGroups(rule.destination, match.groups) : url;
      case 'replace': {
        if (!rule.from) return url;
        const to = rule.to == null ? '' : String(rule.to);
        if (rule.fromIsRegex) return url.replace(new RegExp(rule.from, 'g'), to);
        return url.split(rule.from).join(to);
      }
      case 'queryParam': {
        const u = new URL(url);
        for (const a of rule.actions || []) {
          if (a.action === 'removeAll') u.search = '';
          else if (!a.name) continue;
          else if (a.action === 'add') u.searchParams.set(a.name, a.value == null ? '' : a.value);
          else if (a.action === 'remove') u.searchParams.delete(a.name);
        }
        return u.href === normalize(url) ? url : u.href;
      }
      default:
        return url;
    }
  }

  /**
   * Decide o destino da requisição.
   * Devolve {cancel: true} ou {redirectUrl, delay, response}:
   * - as regras de URL (redirect, replace, queryParam) rodam em ordem, cada uma sobre a URL
   *   que a anterior deixou;
   * - delay é o maior atraso entre as regras que casam;
   * - response é a primeira regra de resposta que casa (só quando não há redirecionamento).
   */
  function evaluateRequest(rules, details) {
    const active = on(rules);
    const f = filterOf(details);
    if (active.some((r) => r.type === 'cancel' && C.matchSource(r.source, details.url, f))) {
      return { cancel: true };
    }

    let url = details.url;
    for (const r of active) {
      if (!URL_TYPES.includes(r.type)) continue;
      const m = C.matchSource(r.source, url, f);
      if (!m) continue;
      let next;
      try {
        next = applyUrlRule(r, url, m);
      } catch (e) {
        continue;
      }
      if (next && next !== url && normalize(next)) url = next;
    }
    const changed = normalize(url) !== normalize(details.url);

    let delay = 0;
    for (const r of active) {
      if (r.type === 'delay' && C.matchSource(r.source, details.url, f)) {
        delay = Math.max(delay, Math.min(MAX_DELAY_MS, Math.max(0, Number(r.delayMs) || 0)));
      }
    }

    const response = changed
      ? null
      : active.find((r) => r.type === 'response' && r.mod && C.matchSource(r.source, details.url, f)) || null;

    return { cancel: false, redirectUrl: changed ? url : null, delay, response };
  }

  /** Aplica operações add / set / remove numa lista de headers do webRequest. */
  function modifyHeaders(headers, ops) {
    let out = headers.slice();
    for (const op of ops || []) {
      if (!op || !op.name) continue;
      const name = op.name.toLowerCase();
      if (op.action === 'remove' || op.action === 'set') out = out.filter((h) => h.name.toLowerCase() !== name);
      if (op.action === 'add' || op.action === 'set') out.push({ name: op.name, value: op.value == null ? '' : String(op.value) });
    }
    return out;
  }

  /** Headers de requisição modificados (regras de headers e de user-agent), ou null se nada mudou. */
  function evaluateRequestHeaders(rules, details) {
    let headers = details.requestHeaders || [];
    let changed = false;
    const f = filterOf(details);
    for (const r of on(rules)) {
      if (r.type === 'headers' && r.request && r.request.length && C.matchSource(r.source, details.url, f)) {
        headers = modifyHeaders(headers, r.request);
        changed = true;
      } else if (r.type === 'userAgent' && r.userAgent && C.matchSource(r.source, details.url, f)) {
        headers = modifyHeaders(headers, [{ action: 'set', name: 'User-Agent', value: r.userAgent }]);
        changed = true;
      }
    }
    return changed ? headers : null;
  }

  /**
   * Headers de resposta modificados, ou null se nada mudou. Além das regras de headers:
   * - regra de resposta com contentType troca o Content-Type;
   * - documento onde uma regra de inserir script casa perde o CSP, senão o script e o
   *   style inline injetados seriam barrados pela página.
   */
  function evaluateResponseHeaders(rules, details) {
    let headers = details.responseHeaders || [];
    let changed = false;
    const f = filterOf(details);
    const isDocument = details.type === 'main_frame' || details.type === 'sub_frame';
    for (const r of on(rules)) {
      if (r.type === 'headers' && r.response && r.response.length && C.matchSource(r.source, details.url, f)) {
        headers = modifyHeaders(headers, r.response);
        changed = true;
      } else if (r.type === 'response' && r.mod && r.mod.contentType && C.matchSource(r.source, details.url, f)) {
        headers = modifyHeaders(headers, [{ action: 'set', name: 'Content-Type', value: r.mod.contentType }]);
        changed = true;
      } else if (r.type === 'insertScript' && isDocument && r.relaxCsp !== false && C.matchSource(r.source, details.url, {})) {
        const before = headers.length;
        headers = headers.filter((h) => !CSP_HEADERS.includes(h.name.toLowerCase()));
        changed = changed || headers.length !== before;
      }
    }
    return changed ? headers : null;
  }

  const api = { evaluateRequest, evaluateRequestHeaders, evaluateResponseHeaders, modifyHeaders, MAX_DELAY_MS };
  root.FRREngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
