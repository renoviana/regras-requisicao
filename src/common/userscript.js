/*
 * Userscripts (Tampermonkey, Violentmonkey, Greasemonkey): lê o cabeçalho ==UserScript== e gera uma regra comum de
 * Inserir scripts, que roda nos dois navegadores pelo caminho de sempre (boot.js no Firefox, userScripts no Chrome).
 * Sem API do navegador: roda nas opções e no Node dos testes.
 */
(function (root) {
  'use strict';

  const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

  /** Lê o bloco de metadados: {meta: {chave: [valores]}, codigo}. null se o texto não tem o bloco. */
  function ler(texto) {
    const s = String(texto || '');
    const m = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/.exec(s);
    if (!m) return null;
    const meta = {};
    for (const linha of m[1].split(/\r?\n/)) {
      const x = /^\s*\/\/\s*@([\w:-]+)(?:\s+(.*?))?\s*$/.exec(linha);
      if (!x) continue;
      (meta[x[1]] = meta[x[1]] || []).push(x[2] == null ? '' : x[2]);
    }
    return { meta, codigo: s };
  }

  /**
   * Match pattern (`https://*.site.com/*`, `<all_urls>`) → regex da URL inteira. Como no Chrome, `*.site.com` também
   * casa `site.com`, `*` no esquema é http ou https, e a porta é ignorada. null se o padrão é inválido.
   */
  function matchParaRegex(padrao) {
    const p = String(padrao || '').trim();
    if (p === '<all_urls>') return '^(?:https?|wss?|ftp|file)://.*$';
    const m = /^(\*|https?|wss?|ftp|file):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/.exec(p);
    if (!m) return null;
    const esquema = m[1] === '*' ? 'https?' : m[1];
    const host = m[2] === '*' ? '[^/]*' : m[2].startsWith('*.') ? '(?:[^/]*\\.)?' + escapeRe(m[2].slice(2)) : escapeRe(m[2]);
    const porta = m[1] === 'file' ? '' : '(?::\\d+)?';
    const caminho = m[3].split('*').map(escapeRe).join('.*');
    return `^${esquema}://${host}${porta}${caminho}$`;
  }

  /** @include/@exclude: `/regex/` ou glob com `*` (casando a URL inteira). */
  function includeParaCondicao(valor) {
    const v = String(valor || '').trim();
    if (!v) return null;
    if (/^\/.+\/[a-z]*$/.test(v)) return { scope: 'request', key: 'url', operator: 'regex', value: v };
    if (v === '*') return { scope: 'request', key: 'url', operator: 'wildcard', value: '*' };
    return { scope: 'request', key: 'url', operator: 'wildcard', value: v };
  }

  function matchParaCondicao(valor) {
    const re = matchParaRegex(valor);
    return re && { scope: 'request', key: 'url', operator: 'regex', value: re };
  }

  const RUN_AT = { 'document-start': 'start', 'document-body': 'start', 'document-end': 'end', 'document-idle': 'end' };

  /**
   * Regra de Inserir scripts a partir do userscript: {regra, avisos}. Lança erro se o texto não for um userscript
   * ou não disser em que páginas roda. `base`: o modelo do tipo (FRRTypes.TYPES.insertScript.make()), com o id.
   */
  function paraRegra(texto, base) {
    const lido = ler(texto);
    if (!lido) throw new Error('o texto não tem o cabeçalho // ==UserScript==');
    const { meta, codigo } = lido;
    const avisos = [];
    const um = (k) => (meta[k] || [])[0] || '';

    const conditions = [];
    for (const v of meta.match || []) {
      const c = matchParaCondicao(v);
      if (c) conditions.push(c);
      else avisos.push(`@match inválido ignorado: ${v}`);
    }
    for (const v of meta.include || []) {
      const c = includeParaCondicao(v);
      if (c) conditions.push(c);
    }
    if (!conditions.length) throw new Error('o userscript não tem @match nem @include: não sei em que páginas rodar');
    const exclusions = [];
    for (const v of meta['exclude-match'] || []) {
      const c = matchParaCondicao(v);
      if (c) exclusions.push(c);
    }
    for (const v of meta.exclude || []) {
      const c = includeParaCondicao(v);
      if (c) exclusions.push(c);
    }

    const runAtMeta = um('run-at');
    const runAt = RUN_AT[runAtMeta] || 'end';
    if (runAtMeta && !RUN_AT[runAtMeta]) avisos.push(`@run-at ${runAtMeta} não é suportado: roda depois do DOM carregar`);

    const grants = (meta.grant || []).filter((g) => g && g !== 'none');
    if (grants.length) {
      avisos.push(`O script pede ${grants.join(', ')}. As funções GM_* não existem aqui: o script roda na página e pode falhar onde as usar.`);
    }
    for (const k of ['resource', 'connect']) if (meta[k]) avisos.push(`@${k} não é suportado e foi ignorado.`);

    const scripts = (meta.require || []).filter(Boolean).map((url) => ({ kind: 'js', source: 'url', runAt, value: url }));
    if (scripts.length) avisos.push('Os @require viram scripts por URL, carregados antes do código; a ordem de execução não é garantida.');
    scripts.push({ kind: 'js', source: 'code', runAt, value: codigo });

    const nome = um('name') || 'Userscript';
    const regra = Object.assign({}, base || {}, {
      type: 'insertScript',
      name: nome,
      conditions,
      match: 'any',
      exclusions,
      filters: { resourceTypes: [], methods: [] },
      relaxCsp: true,
      scripts,
      userscript: { name: nome, version: um('version'), namespace: um('namespace') },
    });
    return { regra, avisos };
  }

  const api = { ler, matchParaRegex, paraRegra };
  root.FRRUserScript = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
