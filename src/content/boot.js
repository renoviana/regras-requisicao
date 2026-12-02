/*
 * Content script (mundo isolado), registrado pelo background com a configuração embutida:
 *   frrBoot({rules: [...]})
 * Só recebe regras de requestBody, userAgent e insertScript.
 */
'use strict';

// eslint-disable-next-line no-unused-vars
function frrBoot(cfg) {
  const C = globalThis.FRRCore;
  const pageUrl = location.href;
  let topUrl = pageUrl;
  try {
    topUrl = window.top.location.href;
  } catch (e) {
    /* iframe de outra origem: fica a própria URL */
  }
  const ctx = { url: pageUrl, pageUrl: topUrl };
  const rules = cfg.rules || [];

  // 1. Corpo da requisição: entrega as regras ao hook do mundo da página.
  const bodyRules = rules.filter((r) => r.type === 'requestBody');
  if (bodyRules.length) {
    try {
      window.wrappedJSObject.__frrCfg = cloneInto({ rules: bodyRules }, window);
    } catch (e) {
      console.warn('[regras] não consegui passar as regras ao hook:', e);
    }
  }

  // 2. navigator.userAgent (o header é trocado no background).
  const ua = rules.find((r) => r.type === 'userAgent' && r.userAgent && C.matchRule(r, ctx));
  if (ua) {
    try {
      const nav = window.navigator.wrappedJSObject;
      const value = ua.userAgent;
      const appVersion = value.replace(/^Mozilla\//, '');
      const def = (nome, valor) => Object.defineProperty(nav, nome, { get: exportFunction(() => valor, window), configurable: true });
      def('userAgent', value);
      def('appVersion', appVersion);
      // Coerência com o user-agent (C.perfilDoUA): plataforma, fabricante, oscpu e, posando de Chrome/Edge, o
      // navigator.userAgentData, que o Firefox não tem.
      const perfil = C.perfilDoUA(value);
      if (perfil.platform != null) def('platform', perfil.platform);
      if (perfil.vendor != null) def('vendor', perfil.vendor);
      if (perfil.oscpu !== null) def('oscpu', perfil.oscpu);
      if (perfil.clientHints) {
        const PaginaPromise = window.wrappedJSObject.Promise;
        const dados = C.dadosUA(perfil.clientHints, (v) => PaginaPromise.resolve(cloneInto(v, window)));
        def('userAgentData', cloneInto(dados, window, { cloneFunctions: true }));
      }
    } catch (e) {
      console.warn('[regras] não consegui trocar navigator.userAgent:', e);
    }
  }

  // 3. Inserir scripts e CSS.
  const inserts = rules.filter((r) => r.type === 'insertScript' && C.matchRule(r, ctx));
  for (const rule of inserts) {
    for (const s of rule.scripts || []) {
      if (!s || !s.value) continue;
      if (s.runAt === 'end' && document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => inject(s), { once: true });
      } else {
        inject(s);
      }
    }
  }

  function inject(s) {
    let el;
    if (s.kind === 'css') {
      if (s.source === 'url') {
        el = document.createElement('link');
        el.rel = 'stylesheet';
        el.href = s.value;
      } else {
        el = document.createElement('style');
        el.textContent = s.value;
      }
    } else {
      el = document.createElement('script');
      if (s.source === 'url') el.src = s.value;
      else el.textContent = s.value;
    }
    el.setAttribute('data-regras-requisicao', '');
    whenRoot((root) => {
      (document.head || root).appendChild(el);
      if (s.kind !== 'css' && s.source !== 'url') el.remove();
    });
  }

  function whenRoot(fn) {
    if (document.documentElement) return fn(document.documentElement);
    const obs = new MutationObserver(() => {
      if (document.documentElement) {
        obs.disconnect();
        fn(document.documentElement);
      }
    });
    obs.observe(document, { childList: true });
    return undefined;
  }
}
