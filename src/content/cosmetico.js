/*
 * Ocultar elementos (bloqueador por listas de filtros, só Firefox). Registrado pelo bloqueador.js só enquanto ele
 * está ligado, em todos os frames, no document_start.
 *
 * 1. Pede ao background o CSS do site (seletores do host e genéricos sem classe/id); o background o insere com
 *    tabs.insertCSS (origem `user`, a página não sobrescreve).
 * 2. Se a página não desliga os genéricos ($generichide), junta as classes e ids que aparecem (no carregamento e
 *    depois, por MutationObserver) e pede, em lotes, os seletores genéricos dessas classes e ids.
 */
(() => {
  'use strict';
  if (window.__frrCosmetico) return;
  window.__frrCosmetico = true;

  const pedir = (dados) => browser.runtime.sendMessage(Object.assign({ type: 'frr-cosmetico', url: location.href }, dados)).catch(() => null);
  const enviadas = new Set();
  let pendentes = new Set();
  let agendado = null;

  function juntar(el) {
    if (!el || el.nodeType !== 1) return;
    const id = el.id;
    if (id && typeof id === 'string' && !enviadas.has('#' + id)) pendentes.add('#' + id);
    const cl = el.classList;
    if (cl) for (let i = 0; i < cl.length; i++) if (!enviadas.has('.' + cl[i])) pendentes.add('.' + cl[i]);
  }

  function varrer(raiz) {
    juntar(raiz);
    if (raiz.querySelectorAll) for (const el of raiz.querySelectorAll('[id],[class]')) juntar(el);
  }

  function enviar() {
    agendado = null;
    if (!pendentes.size) return;
    const chaves = [...pendentes];
    pendentes = new Set();
    for (const k of chaves) enviadas.add(k);
    pedir({ acao: 'genericos', chaves });
  }

  function agendar(atraso) {
    if (!agendado && pendentes.size) agendado = setTimeout(enviar, atraso);
  }

  pedir({ acao: 'site' }).then((r) => {
    if (!r || !r.generico) return;
    if (document.documentElement) varrer(document.documentElement);
    agendar(0);
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') juntar(m.target);
        else for (const n of m.addedNodes) if (n.nodeType === 1) varrer(n);
      }
      agendar(100);
    });
    obs.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
    document.addEventListener('DOMContentLoaded', () => {
      varrer(document.documentElement);
      agendar(0);
    }, { once: true });
  });
})();
