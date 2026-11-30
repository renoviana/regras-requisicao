/*
 * Hook no mundo da página (world: MAIN): troca o corpo de fetch e XMLHttpRequest.
 * O webRequest não permite alterar o corpo da requisição, então isso só vale para o que a
 * página envia por JavaScript (não para submit de formulário HTML).
 *
 * As regras chegam do content script em window.__frrCfg. A leitura é preguiçosa porque a
 * ordem entre este script e o content script no document_start não é garantida.
 */
(function () {
  'use strict';

  const C = globalThis.FRRCore;
  try {
    delete globalThis.FRRCore;
  } catch (e) {
    /* ignora */
  }
  if (!C) return;

  let cfg = null;
  function rules() {
    if (!cfg && window.__frrCfg) {
      cfg = window.__frrCfg;
      try {
        delete window.__frrCfg;
      } catch (e) {
        /* ignora */
      }
    }
    return cfg ? cfg.rules : [];
  }

  function topUrl() {
    try {
      return window.top.location.href;
    } catch (e) {
      return location.href;
    }
  }

  function absolute(url) {
    try {
      return new URL(url, location.href).href;
    } catch (e) {
      return String(url);
    }
  }

  function findRule(url, method) {
    const list = rules();
    if (!list.length) return null;
    const ctx = { url, pageUrl: topUrl(), type: 'xmlhttprequest', method };
    return list.find((r) => C.matchRule(r, ctx)) || null;
  }

  function hasBody(method) {
    return method !== 'GET' && method !== 'HEAD';
  }

  // Requisição sem corpo só ganha um quando a regra define o corpo (replace / jsonMerge).
  function fillsEmpty(rule) {
    return rule.mod && rule.mod.mode !== 'findReplace';
  }

  function transform(body, rule) {
    try {
      return C.transformBody(body, rule.mod);
    } catch (e) {
      console.warn(`[regras] "${rule.name}": corpo mantido, transformação falhou:`, e);
      return body;
    }
  }

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const isRequest = typeof Request !== 'undefined' && input instanceof Request;
      const url = absolute(isRequest ? input.url : input);
      const method = String((init && init.method) || (isRequest ? input.method : 'GET')).toUpperCase();
      const rule = findRule(url, method);
      if (rule && hasBody(method)) {
        if (init && typeof init.body === 'string') {
          return origFetch.call(this, input, Object.assign({}, init, { body: transform(init.body, rule) }));
        }
        if (isRequest && !(init && 'body' in init)) {
          const self = this;
          return input.clone().text().then((text) =>
            origFetch.call(self, new Request(input, { body: transform(text, rule) }), init));
        }
        if (!(init && init.body != null) && fillsEmpty(rule)) {
          return origFetch.call(this, input, Object.assign({}, init, { body: transform('', rule) }));
        }
        // Corpo binário (Blob, FormData, stream): segue sem alteração.
      }
    } catch (e) {
      console.warn('[regras] hook de fetch:', e);
    }
    return origFetch.apply(this, arguments);
  };

  const meta = new WeakMap();
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;

  XHR.open = function (method, url) {
    meta.set(this, { method: String(method).toUpperCase(), url: absolute(url) });
    return origOpen.apply(this, arguments);
  };

  XHR.send = function (body) {
    try {
      const m = meta.get(this);
      const rule = m && hasBody(m.method) && findRule(m.url, m.method);
      if (rule && (typeof body === 'string' || (body == null && fillsEmpty(rule)))) {
        return origSend.call(this, transform(body == null ? '' : body, rule));
      }
    } catch (e) {
      console.warn('[regras] hook de XHR:', e);
    }
    return origSend.apply(this, arguments);
  };
})();
