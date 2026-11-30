/*
 * Aviso temporário no canto superior direito quando uma regra de Cancelar bloqueia algo
 * na página. Roda só no frame principal. O estilo vai por element.style dentro de um shadow
 * root fechado: não herda o CSS do site e não depende do CSP de style inline.
 */
(function () {
  'use strict';

  const VISIBLE_MS = 5000;
  const MAX_LINES = 4;

  let host = null;
  let card = null;
  let list = null;
  let title = null;
  let timer = null;
  let total = 0;
  let lines = [];

  function css(el, styles) {
    Object.assign(el.style, styles);
    return el;
  }

  function el(tag, styles, text) {
    const e = css(document.createElement(tag), styles || {});
    if (text != null) e.textContent = text;
    return e;
  }

  function build() {
    host = el('div', { all: 'initial', position: 'fixed', top: '16px', right: '16px', zIndex: '2147483647' });
    const root = host.attachShadow({ mode: 'closed' });
    card = el('div', {
      width: '340px', maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box', padding: '12px 14px',
      background: '#1f1f22', color: '#e8e8ea', border: '1px solid #3a3a3d', borderLeft: '4px solid #ef4444',
      borderRadius: '10px', boxShadow: '0 8px 24px rgba(0,0,0,.35)', font: '13px/1.4 system-ui, sans-serif',
      transition: 'opacity .2s, transform .2s', opacity: '0', transform: 'translateX(20px)',
    });
    const head = el('div', { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' });
    title = el('strong', { flex: '1', fontSize: '14px', fontWeight: '600' });
    const close = el('button', {
      all: 'unset', cursor: 'pointer', color: '#9a9aa0', fontSize: '15px', padding: '0 2px',
    }, '✕');
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', hide);
    head.append(el('span', { fontSize: '15px' }, '⊘'), title, close);
    list = el('div', {});
    card.append(head, list);
    card.addEventListener('mouseenter', () => clearTimeout(timer));
    card.addEventListener('mouseleave', schedule);
    root.append(card);
  }

  function short(url) {
    try {
      const u = new URL(url);
      const rest = u.pathname + u.search;
      return u.host + (rest.length > 40 ? rest.slice(0, 40) + '…' : rest);
    } catch (e) {
      return url;
    }
  }

  function show(items) {
    if (!items || !items.length) return;
    if (!host) build();
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
    total += items.length;
    lines = lines.concat(items).slice(-MAX_LINES);
    title.textContent = total === 1 ? '1 requisição bloqueada' : `${total} requisições bloqueadas`;
    list.textContent = '';
    for (const it of lines) {
      const row = el('div', { marginTop: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
      row.title = it.url;
      row.append(el('span', { color: '#e8e8ea' }, short(it.url)), el('span', { color: '#9a9aa0' }, ` · ${it.rule}`));
      list.append(row);
    }
    if (total > lines.length) list.append(el('div', { marginTop: '4px', color: '#9a9aa0', fontSize: '12px' }, `e mais ${total - lines.length}`));
    requestAnimationFrame(() => css(card, { opacity: '1', transform: 'translateX(0)' }));
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(hide, VISIBLE_MS);
  }

  function hide() {
    clearTimeout(timer);
    if (!card) return;
    css(card, { opacity: '0', transform: 'translateX(20px)' });
    setTimeout(() => {
      if (host) host.remove();
      total = 0;
      lines = [];
    }, 250);
  }

  function whenReady(fn) {
    if (document.body || document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'frr-blocked') whenReady(() => show(msg.items));
  });

  browser.runtime.sendMessage({ type: 'frr-ready' }).then((res) => {
    if (res && res.items && res.items.length) whenReady(() => show(res.items));
  }).catch(() => {});
})();
