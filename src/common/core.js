/*
 * Núcleo compartilhado: casamento de URL com a condição da regra e transformação de corpo.
 * Roda no background, nas páginas da extensão, no content script e no mundo da página (hook),
 * por isso não depende de nenhuma API do navegador.
 */
(function (root) {
  'use strict';

  const cache = new Map();

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Aceita "/padrão/flags" ou o padrão cru. A flag g é descartada: exec com g guarda estado.
  function parseRegex(value) {
    const m = /^\/(.*)\/([a-z]*)$/s.exec(value);
    return m ? new RegExp(m[1], m[2].replace(/g/g, '')) : new RegExp(value);
  }

  function compile(operator, value) {
    const key = operator + '\u0000' + value;
    let re = cache.get(key);
    if (re === undefined) {
      try {
        re = operator === 'regex'
          ? parseRegex(value)
          : new RegExp('^' + value.split('*').map(escapeRe).join('(.*)') + '$');
      } catch (e) {
        re = null;
      }
      if (cache.size > 500) cache.clear();
      cache.set(key, re);
    }
    return re;
  }

  function fieldOf(url, key) {
    if (!key || key === 'url') return url;
    try {
      const u = new URL(url);
      if (key === 'host') return u.host;
      if (key === 'path') return u.pathname;
    } catch (e) {
      return null;
    }
    return url;
  }

  /**
   * Confere se a URL casa com a condição. Devolve {groups} (grupos do regex/wildcard) ou null.
   * details.type e details.method só filtram quando informados e quando a regra os restringe.
   * Valor vazio nunca casa: para "todos os sites" use o wildcard "*".
   */
  function matchSource(source, url, details) {
    if (!source || !source.value || !url) return null;
    details = details || {};
    const types = source.resourceTypes || [];
    if (details.type && types.length && !types.includes(details.type)) return null;
    const methods = (source.methods || []).map((m) => String(m).toUpperCase());
    if (details.method && methods.length && !methods.includes(String(details.method).toUpperCase())) return null;

    const subject = fieldOf(url, source.key);
    if (subject == null) return null;
    const value = source.value;
    switch (source.operator) {
      case 'equals':
        return subject === value ? { groups: [] } : null;
      case 'contains':
        return subject.includes(value) ? { groups: [] } : null;
      case 'regex':
      case 'wildcard': {
        const re = compile(source.operator, value);
        if (!re) return null;
        const m = re.exec(subject);
        return m ? { groups: m.slice(1) } : null;
      }
      default:
        return null;
    }
  }

  /** Troca $1..$9 pelos grupos capturados. */
  function applyGroups(template, groups) {
    return String(template == null ? '' : template).replace(/\$(\d)/g, (all, n) => {
      const g = groups[Number(n) - 1];
      return g === undefined ? all : g;
    });
  }

  function isPlain(o) {
    return o !== null && typeof o === 'object' && !Array.isArray(o);
  }

  /** Merge profundo; null no patch apaga a chave. Array e valor primitivo substituem. */
  function deepMerge(base, patch) {
    if (!isPlain(base) || !isPlain(patch)) return patch;
    const out = Object.assign({}, base);
    for (const k of Object.keys(patch)) {
      if (patch[k] === null) delete out[k];
      else out[k] = deepMerge(base[k], patch[k]);
    }
    return out;
  }

  /**
   * Aplica a modificação de corpo:
   * - replace: troca o corpo inteiro por mod.value;
   * - findReplace: troca mod.find por mod.replace (texto ou regex com $1);
   * - jsonMerge: faz merge profundo de mod.value (JSON) no corpo JSON.
   * Erro (JSON inválido, regex inválida) propaga: quem chama mantém o corpo original.
   */
  function transformBody(text, mod) {
    text = text == null ? '' : String(text);
    if (!mod) return text;
    switch (mod.mode) {
      case 'replace':
        return String(mod.value == null ? '' : mod.value);
      case 'findReplace': {
        if (!mod.find) return text;
        const rep = mod.replace == null ? '' : String(mod.replace);
        if (mod.findIsRegex) return text.replace(new RegExp(mod.find, 'g'), rep);
        return text.split(mod.find).join(rep);
      }
      case 'jsonMerge': {
        const patch = JSON.parse(mod.value || '{}');
        const base = text.trim() ? JSON.parse(text) : {};
        return JSON.stringify(deepMerge(base, patch));
      }
      default:
        return text;
    }
  }

  const api = { matchSource, applyGroups, transformBody, deepMerge };
  root.FRRCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
