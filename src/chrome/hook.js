/*
 * Hook do Chrome no mundo da página (world: MAIN, document_start). O Chrome MV3 não altera corpo
 * nem resposta pela rede, então isto cobre o que a página faz por fetch e XMLHttpRequest:
 * - requestBody: troca o corpo enviado;
 * - response: troca o corpo recebido (e o Content-Type, no fetch);
 * - delay: segura o envio;
 * - userAgent: navigator.userAgent (quando os userScripts estão desligados, chega tarde).
 * A configuração chega da ponte (bridge.js). Até ela chegar, fetch e XHR assíncrono esperam,
 * no máximo WAIT_MS.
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

  const WAIT_MS = 1000;
  let cfg = null;
  let resolveReady;
  const ready = new Promise((r) => {
    resolveReady = r;
  });
  setTimeout(() => resolveReady(), WAIT_MS);

  document.addEventListener('frr:cfg', (e) => {
    try {
      cfg = JSON.parse(e.detail);
    } catch (err) {
      return;
    }
    applyUserAgent();
    resolveReady();
  });
  document.dispatchEvent(new CustomEvent('frr:need'));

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

  function noRules() {
    return cfg !== null && !cfg.rules.length;
  }

  function lookup(url, method) {
    const ctx = { url, pageUrl: topUrl(), type: 'xmlhttprequest', method };
    const rules = (cfg && cfg.rules) || [];
    const find = (type) => rules.find((r) => r.type === type && C.matchRule(r, ctx)) || null;
    let delay = 0;
    for (const r of rules) if (r.type === 'delay' && C.matchRule(r, ctx)) delay = Math.max(delay, Math.min(60000, Number(r.delayMs) || 0));
    return { body: find('requestBody'), response: find('response'), delay };
  }

  function transform(text, rule) {
    try {
      return C.transformBody(text, rule.mod);
    } catch (e) {
      console.warn(`[regras] "${rule.name}": mantido o original, transformação falhou:`, e);
      return text;
    }
  }

  const fillsEmpty = (rule) => rule.mod && rule.mod.mode !== 'findReplace';
  const hasBody = (method) => method !== 'GET' && method !== 'HEAD';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let uaApplied = false;
  function applyUserAgent() {
    if (uaApplied || !cfg) return;
    const ctx = { url: location.href, pageUrl: topUrl() };
    const rule = cfg.rules.find((r) => r.type === 'userAgent' && r.userAgent && C.matchRule(r, ctx));
    if (!rule) return;
    uaApplied = true;
    try {
      const ua = rule.userAgent;
      const appVersion = ua.replace(/^Mozilla\//, '');
      Object.defineProperty(navigator, 'userAgent', { get: () => ua, configurable: true });
      Object.defineProperty(navigator, 'appVersion', { get: () => appVersion, configurable: true });
    } catch (e) {
      /* já trocado pelo userScript */
    }
  }

  // ---------- fetch ----------
  const NULL_BODY_STATUS = [101, 204, 205, 304];

  async function rewriteResponse(res, rule) {
    if (NULL_BODY_STATUS.includes(res.status)) return res;
    const text = rule.mod.mode === 'replace' ? '' : await res.clone().text();
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    if (rule.mod.contentType) headers.set('content-type', rule.mod.contentType);
    const out = new Response(transform(text, rule), { status: res.status, statusText: res.statusText, headers });
    Object.defineProperty(out, 'url', { value: res.url });
    Object.defineProperty(out, 'redirected', { value: res.redirected });
    return out;
  }

  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    if (noRules()) return origFetch.apply(this, arguments);
    const self = this;
    const args = arguments;
    return ready.then(async () => {
      if (noRules() || !cfg) return origFetch.apply(self, args);
      const isRequest = input instanceof Request;
      const method = String((init && init.method) || (isRequest ? input.method : 'GET')).toUpperCase();
      const found = lookup(absolute(isRequest ? input.url : input), method);
      let reqInput = input;
      let reqInit = init;
      const rule = found.body;
      if (rule && hasBody(method)) {
        if (init && typeof init.body === 'string') {
          reqInit = Object.assign({}, init, { body: transform(init.body, rule) });
        } else if (isRequest && !(init && 'body' in init)) {
          reqInput = new Request(input, { body: transform(await input.clone().text(), rule) });
        } else if (!(init && init.body != null) && fillsEmpty(rule)) {
          reqInit = Object.assign({}, init, { body: transform('', rule) });
        }
      }
      if (found.delay) await sleep(found.delay);
      const res = await origFetch.call(self, reqInput, reqInit);
      return found.response ? rewriteResponse(res, found.response) : res;
    });
  };

  // ---------- XMLHttpRequest ----------
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;
  const textGetter = Object.getOwnPropertyDescriptor(XHR, 'responseText').get;
  const responseGetter = Object.getOwnPropertyDescriptor(XHR, 'response').get;
  const meta = new WeakMap();

  XHR.open = function (method, url, async) {
    meta.set(this, { method: String(method).toUpperCase(), url: absolute(url), async: async !== false });
    return origOpen.apply(this, arguments);
  };

  function patchResponse(xhr, rule) {
    let cache;
    const modified = () => {
      if (cache === undefined) {
        let original = '';
        if (rule.mod.mode !== 'replace') {
          const t = xhr.responseType;
          original = t === 'json' ? JSON.stringify(responseGetter.call(xhr)) : textGetter.call(xhr);
        }
        cache = transform(original, rule);
      }
      return cache;
    };
    Object.defineProperty(xhr, 'responseText', {
      configurable: true,
      get: () => (xhr.readyState === 4 ? modified() : textGetter.call(xhr)),
    });
    Object.defineProperty(xhr, 'response', {
      configurable: true,
      get: () => {
        const t = xhr.responseType;
        if (xhr.readyState !== 4 || (t !== '' && t !== 'text' && t !== 'json')) return responseGetter.call(xhr);
        if (t === 'json') {
          try {
            return JSON.parse(modified());
          } catch (e) {
            return null;
          }
        }
        return modified();
      },
    });
  }

  function doSend(xhr, m, body) {
    const found = lookup(m.url, m.method);
    const rule = found.body;
    if (rule && hasBody(m.method) && (typeof body === 'string' || (body == null && fillsEmpty(rule)))) {
      body = transform(body == null ? '' : body, rule);
    }
    if (found.response) patchResponse(xhr, found.response);
    const go = () => {
      try {
        origSend.call(xhr, body);
      } catch (e) {
        /* abortado antes do envio adiado */
      }
    };
    if (found.delay) setTimeout(go, found.delay);
    else go();
  }

  XHR.send = function (body) {
    const m = meta.get(this);
    if (!m || noRules()) return origSend.apply(this, arguments);
    if (!m.async) {
      // XHR síncrono não pode esperar: usa a configuração que já chegou, se chegou.
      if (!cfg) return origSend.apply(this, arguments);
      const found = lookup(m.url, m.method);
      if (found.response) patchResponse(this, found.response);
      const rule = found.body;
      if (rule && hasBody(m.method) && (typeof body === 'string' || (body == null && fillsEmpty(rule)))) {
        return origSend.call(this, transform(body == null ? '' : body, rule));
      }
      return origSend.apply(this, arguments);
    }
    if (cfg) doSend(this, m, body);
    else ready.then(() => doSend(this, m, body));
    return undefined;
  };
})();
