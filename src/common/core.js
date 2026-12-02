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

  // ---------- regra com várias condições e exceções ----------
  //
  // Formato atual da regra:
  //   conditions: [{scope: 'request'|'page', key, operator, value}]  (casa se qualquer uma / todas casarem)
  //   match:      'any' | 'all'
  //   exclusions: [{scope, key, operator, value}]                     (whitelist: se qualquer uma casar, a regra não vale)
  //   filters:    {resourceTypes: [], methods: []}
  // scope 'request' compara com a URL pedida; 'page' com a URL da página aberta na aba.

  /** Converte a regra do formato antigo (um único `source`) para o atual. Idempotente. */
  function normalizeRule(rule) {
    if (!rule) return rule;
    const out = Object.assign({}, rule);
    if (!Array.isArray(out.conditions)) {
      const s = out.source || {};
      out.conditions = [{ scope: 'request', key: s.key || 'url', operator: s.operator || 'contains', value: s.value || '' }];
      if (!out.filters) out.filters = { resourceTypes: s.resourceTypes || [], methods: s.methods || [] };
    }
    delete out.source;
    out.match = out.match === 'all' ? 'all' : 'any';
    out.exclusions = Array.isArray(out.exclusions) ? out.exclusions : [];
    out.filters = Object.assign({ resourceTypes: [], methods: [] }, out.filters);
    return out;
  }

  function passFilters(filters, ctx) {
    if (!filters) return true;
    const types = filters.resourceTypes || [];
    if (ctx.type && types.length && !types.includes(ctx.type)) return false;
    const methods = (filters.methods || []).map((m) => String(m).toUpperCase());
    if (ctx.method && methods.length && !methods.includes(String(ctx.method).toUpperCase())) return false;
    return true;
  }

  function matchCondition(c, ctx) {
    if (!c || !c.value) return null;
    const url = c.scope === 'page' ? (ctx.pageUrl || ctx.url) : ctx.url;
    return matchSource({ key: c.key, operator: c.operator, value: c.value }, url);
  }

  /** Exceção (whitelist) que casa com o contexto, ou null. */
  function matchExclusion(rule, ctx) {
    return (rule.exclusions || []).find((ex) => matchCondition(ex, ctx)) || null;
  }

  /**
   * Confere a regra inteira. ctx = {url, pageUrl, type, method}.
   * Devolve {groups} da primeira condição que casou (para $1, $2…) ou null.
   */
  function matchRule(rule, ctx) {
    if (!rule) return null;
    if (!Array.isArray(rule.conditions)) rule = normalizeRule(rule);
    if (!passFilters(rule.filters, ctx)) return null;
    const conds = rule.conditions.filter((c) => c && c.value);
    if (!conds.length) return null;
    if (matchExclusion(rule, ctx)) return null;
    if (rule.match === 'all') {
      let first = null;
      for (const c of conds) {
        const m = matchCondition(c, ctx);
        if (!m) return null;
        first = first || m;
      }
      return first;
    }
    for (const c of conds) {
      const m = matchCondition(c, ctx);
      if (m) return m;
    }
    return null;
  }

  // ---------- user-agent coerente ----------
  // Trocar só o header e o navigator.userAgent deixa rastros: navigator.platform/vendor/oscpu, os headers de Client
  // Hints (Sec-CH-UA*) e o navigator.userAgentData dizem o navegador de verdade. O perfil sai da própria string.
  const CH_BASICOS = ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'];
  const CH_ALTA_ENTROPIA = ['sec-ch-ua-full-version-list', 'sec-ch-ua-full-version', 'sec-ch-ua-arch', 'sec-ch-ua-bitness',
    'sec-ch-ua-model', 'sec-ch-ua-platform-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'];

  /**
   * {platform, vendor, oscpu, clientHints} para o user-agent. null = não mexe; oscpu undefined = a propriedade some
   * (só o Firefox tem); clientHints null = o navegador da string não manda Client Hints (Safari, Firefox, robôs).
   */
  function perfilDoUA(ua) {
    const s = String(ua || '');
    // [navigator.platform, plataforma dos Client Hints, oscpu do Firefox, platformVersion, arquitetura]
    let so = null;
    if (/Windows NT/.test(s)) so = ['Win32', 'Windows', 'Windows NT 10.0; Win64; x64', '15.0.0', 'x86'];
    else if (/Android/.test(s)) so = ['Linux armv81', 'Android', 'Linux armv81', '14.0.0', 'arm'];
    else if (/iPhone/.test(s)) so = ['iPhone', 'iOS', undefined, '', ''];
    else if (/iPad/.test(s)) so = ['iPad', 'iOS', undefined, '', ''];
    else if (/Macintosh|Mac OS X/.test(s)) so = ['MacIntel', 'macOS', 'Intel Mac OS X 10.15', '15.0.0', 'arm'];
    else if (/CrOS/.test(s)) so = ['Linux x86_64', 'Chrome OS', 'Linux x86_64', '16000.0.0', 'x86'];
    else if (/Linux|X11/.test(s)) so = ['Linux x86_64', 'Linux', 'Linux x86_64', '6.0.0', 'x86'];
    const firefox = /Firefox\/\d+/.test(s) && !/Seamonkey/i.test(s);
    const webkitIos = /CriOS|FxiOS|EdgiOS/.test(s) || (so && so[1] === 'iOS');
    const chrome = /Chrome\/(\d+)/.exec(s);
    // Marca dos Client Hints: a do navegador baseado no Chromium, com a versão dele.
    const MARCAS = [[/EdgA?\/(\d+)/, 'Microsoft Edge'], [/OPR\/(\d+)/, 'Opera'], [/SamsungBrowser\/(\d+)/, 'Samsung Internet']];
    const achada = MARCAS.map(([re, nome]) => [re.exec(s), nome]).find(([m]) => m);
    const marca = achada ? [achada[1], achada[0][1]] : chrome ? ['Google Chrome', chrome[1]] : null;
    // Robôs e ferramentas não mandam Client Hints, mesmo quando imitam o Chrome (Googlebot smartphone).
    const robo = /bot\b|bot\/|crawler|spider|externalhit|compatible;/i.test(s);
    let vendor = null;
    let clientHints = null;
    if (firefox) vendor = '';
    else if (chrome && !webkitIos) vendor = 'Google Inc.';
    else if (/AppleWebKit/.test(s) && /Safari/.test(s)) vendor = 'Apple Computer, Inc.';
    if (chrome && marca && so && !webkitIos && !firefox && !robo) {
      clientHints = {
        brands: [{ brand: marca[0], version: marca[1] }, { brand: 'Chromium', version: chrome[1] }, { brand: 'Not_A Brand', version: '24' }],
        mobile: /Mobile/.test(s),
        platform: so[1],
        platformVersion: so[3],
        architecture: so[4],
        fullVersion: marca[1] + '.0.0.0',
      };
    }
    return {
      platform: so ? so[0] : null,
      vendor,
      oscpu: !so ? null : firefox ? so[2] : undefined,
      clientHints,
    };
  }

  /** Operações (as de modifyHeaders) do header User-Agent e dos Client Hints coerentes com ele. */
  function uaHeaderOps(ua) {
    const ch = perfilDoUA(ua).clientHints;
    const ops = [{ action: 'set', name: 'User-Agent', value: String(ua) }];
    for (const n of CH_ALTA_ENTROPIA) ops.push({ action: 'remove', name: n });
    if (!ch) return ops.concat(CH_BASICOS.map((n) => ({ action: 'remove', name: n })));
    return ops.concat([
      { action: 'set', name: 'Sec-CH-UA', value: ch.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', ') },
      { action: 'set', name: 'Sec-CH-UA-Mobile', value: ch.mobile ? '?1' : '?0' },
      { action: 'set', name: 'Sec-CH-UA-Platform', value: `"${ch.platform}"` },
    ]);
  }

  /**
   * Objeto para navigator.userAgentData. `resolver` cria a Promise de getHighEntropyValues (o Firefox precisa de uma
   * Promise da página).
   */
  function dadosUA(ch, resolver) {
    const resolve = resolver || ((v) => Promise.resolve(v));
    const basico = () => ({ brands: ch.brands.map((b) => Object.assign({}, b)), mobile: ch.mobile, platform: ch.platform });
    const extra = {
      fullVersionList: ch.brands.map((b) => ({ brand: b.brand, version: b.brand === 'Not_A Brand' ? b.version + '.0.0.0' : ch.fullVersion })),
      uaFullVersion: ch.fullVersion,
      platformVersion: ch.platformVersion,
      architecture: ch.architecture,
      bitness: ch.mobile ? '' : '64',
      model: '',
      wow64: false,
      formFactors: [ch.mobile ? 'Mobile' : 'Desktop'],
    };
    return Object.assign(basico(), {
      getHighEntropyValues(pedidos) {
        const out = basico();
        for (const k of pedidos || []) if (k in extra) out[k] = extra[k];
        return resolve(out);
      },
      toJSON() {
        return basico();
      },
    });
  }

  const api = {
    matchSource, applyGroups, transformBody, deepMerge, normalizeRule, matchRule, matchCondition, matchExclusion,
    perfilDoUA, uaHeaderOps, dadosUA,
  };
  root.FRRCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
