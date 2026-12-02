/*
 * Chrome (MV3): traduz as regras da extensão para regras de sessão do declarativeNetRequest (DNR).
 *
 * O Chrome não deixa a extensão decidir cada requisição em JavaScript; ela entrega regras declarativas.
 * - Condição de requisição → regexFilter (RE2) que casa a URL inteira.
 * - Condição/exceção de página → tabIds/excludedTabIds, calculados com a URL atual de cada aba.
 * - Exceção de requisição → regra "allow" com prioridade logo acima da regra.
 * - Ordem da lista → prioridade (a primeira regra tem a maior).
 * Corpo, resposta e atraso não têm DNR: ficam no hook de fetch/XHR (src/chrome/hook.js).
 * Inserir scripts e navigator.userAgent vão pela API userScripts (userScriptCode).
 */
(function (root) {
  'use strict';

  const C = root.FRRCore || (typeof require !== 'undefined' ? require('../common/core.js') : null);

  const ALL_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest',
    'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other'];
  const HOOK_TYPES = ['requestBody', 'response', 'delay'];
  const SCRIPT_TYPES = ['insertScript', 'userAgent'];
  const SCHEME = '[a-zA-Z][a-zA-Z0-9+.-]*://';

  function esc(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function splitRegex(v) {
    const m = /^\/(.*)\/([a-z]*)$/s.exec(v);
    return m ? { src: m[1], flags: m[2] } : { src: v, flags: '' };
  }

  function anyFor(key) {
    if (key === 'host') return '[^/?#]*';
    if (key === 'path') return '[^?#]*';
    return '.*';
  }

  function fieldPattern(c) {
    const any = anyFor(c.key);
    switch (c.operator) {
      case 'equals':
        return { body: esc(c.value), start: true, end: true, ci: false };
      case 'contains':
        return { body: esc(c.value), start: false, end: false, ci: false };
      case 'wildcard':
        return { body: c.value.split('*').map(esc).join('(' + any + ')'), start: true, end: true, ci: false };
      case 'regex': {
        const { src, flags } = splitRegex(c.value);
        let body = src;
        let start = false;
        let end = false;
        if (body.startsWith('^')) {
          body = body.slice(1);
          start = true;
        }
        if (/(^|[^\\])\$$/.test(body)) {
          body = body.slice(0, -1);
          end = true;
        }
        return { body: '(?:' + body + ')', start, end, ci: flags.includes('i') };
      }
      default:
        return null;
    }
  }

  /**
   * Regex RE2 que casa a URL INTEIRA quando a condição casa (o regexSubstitution do redirect
   * troca só o trecho casado, então ele precisa ser a URL toda). Os grupos da condição
   * (wildcard e regex do usuário) mantêm a numeração: os acréscimos usam (?:).
   */
  function conditionRegex(c) {
    const p = fieldPattern(c);
    if (!p) return null;
    const any = anyFor(c.key);
    const head = p.start ? '' : any + '?';
    const tail = p.end ? '' : any;
    let re;
    if (c.key === 'host') re = '^' + SCHEME + '(?:[^/?#@]*@)?' + head + p.body + tail + '(?:[/?#].*)?$';
    else if (c.key === 'path') re = '^' + SCHEME + '[^/?#]*' + head + p.body + tail + '(?:[?#].*)?$';
    else re = '^' + (p.start ? '' : '.*?') + p.body + (p.end ? '' : '.*') + '$';
    return { regex: re, caseSensitive: !p.ci };
  }

  /** Quantos grupos de captura a regex tem (para deslocar $N na substituição). */
  function countGroups(src) {
    let n = 0;
    let inClass = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (inClass) {
        if (ch === ']') inClass = false;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === '(') {
        if (src[i + 1] !== '?') n++;
        else if (/^\(\?P?<[^=!]/.test(src.slice(i, i + 4))) n++;
      }
    }
    return n;
  }

  /** Converte o texto de destino para o formato do regexSubstitution: $N → \N (com deslocamento). */
  function toSubstitution(text, shift) {
    return String(text == null ? '' : text)
      .replace(/\\/g, '\\\\')
      .replace(/\$(\d)/g, (all, d) => '\\' + (Number(d) + (shift || 0)));
  }

  function tabsMatching(cond, tabUrls) {
    const ids = [];
    for (const [id, url] of tabUrls) if (url && C.matchCondition(cond, { url, pageUrl: url })) ids.push(id);
    return ids;
  }

  function filled(list) {
    return (list || []).filter((c) => c && c.value);
  }

  /** Variantes de condição: cada uma vira uma regra DNR ({cond: condição de requisição | null, tabIds | null}). */
  function variantsOf(rule, tabUrls) {
    const conds = filled(rule.conditions);
    const isPageRule = rule.type === 'insertScript';
    const req = conds.filter((c) => isPageRule || c.scope !== 'page');
    const page = isPageRule ? [] : conds.filter((c) => c.scope === 'page');

    if (rule.match === 'all') {
      if (req.length > 1) return [];
      let tabIds = null;
      for (const p of page) {
        const ids = tabsMatching(p, tabUrls);
        tabIds = tabIds ? tabIds.filter((id) => ids.includes(id)) : ids;
      }
      if (tabIds && !tabIds.length) return [];
      return [{ cond: req[0] || null, tabIds }];
    }
    const out = req.map((c) => ({ cond: c, tabIds: null }));
    for (const p of page) {
      const ids = tabsMatching(p, tabUrls);
      if (ids.length) out.push({ cond: null, tabIds: ids });
    }
    return out;
  }

  function headerOps(ops) {
    return (ops || []).filter((o) => o && o.name).map((o) => (o.action === 'remove'
      ? { header: o.name, operation: 'remove' }
      : { header: o.name, operation: o.action === 'add' ? 'append' : 'set', value: String(o.value == null ? '' : o.value) }));
  }

  function queryAction(rule) {
    const actions = rule.actions || [];
    const adds = actions.filter((a) => a.action === 'add' && a.name);
    const removes = actions.filter((a) => a.action === 'remove' && a.name);
    if (actions.some((a) => a.action === 'removeAll')) {
      const q = new URLSearchParams(adds.map((a) => [a.name, String(a.value == null ? '' : a.value)])).toString();
      return { type: 'redirect', redirect: { transform: { query: q ? '?' + q : '' } } };
    }
    const qt = {};
    if (adds.length) qt.addOrReplaceParams = adds.map((a) => ({ key: a.name, value: String(a.value == null ? '' : a.value) }));
    if (removes.length) qt.removeParams = removes.map((a) => a.name);
    if (!adds.length && !removes.length) return null;
    return { type: 'redirect', redirect: { transform: { queryTransform: qt } } };
  }

  /**
   * Regras DNR (sem id/prioridade) de uma regra da extensão: [{action, condition, allow?}].
   * `allow: true` marca a regra de exceção, que recebe prioridade acima da regra.
   */
  function compileRule(rule, tabUrls) {
    rule = C.normalizeRule(rule);
    if (HOOK_TYPES.includes(rule.type)) return [];
    tabUrls = tabUrls || new Map();

    let variants = variantsOf(rule, tabUrls);
    if (!variants.length) return [];

    const isPageRule = rule.type === 'insertScript';
    const excludedTabs = new Set();
    const reqExclusions = [];
    for (const ex of filled(rule.exclusions)) {
      if (!isPageRule && ex.scope === 'page') tabsMatching(ex, tabUrls).forEach((id) => excludedTabs.add(id));
      else if (!isPageRule) reqExclusions.push(ex);
    }

    const f = rule.filters;
    const types = f.resourceTypes.length ? f.resourceTypes.filter((t) => ALL_TYPES.includes(t)) : ALL_TYPES.slice();
    const methods = f.methods.map((m) => String(m).toLowerCase());

    const condition = (variant, regexOverride) => {
      const cond = { resourceTypes: types };
      if (methods.length) cond.requestMethods = methods;
      const r = regexOverride || (variant.cond && conditionRegex(variant.cond));
      if (r) {
        cond.regexFilter = r.regex;
        cond.isUrlFilterCaseSensitive = r.caseSensitive;
      }
      if (variant.tabIds) cond.tabIds = variant.tabIds;
      if (excludedTabs.size) cond.excludedTabIds = [...excludedTabs];
      return cond;
    };

    const out = [];
    switch (rule.type) {
      case 'cancel':
        variants.forEach((v) => out.push({ action: { type: 'block' }, condition: condition(v) }));
        break;
      case 'redirect':
        if (!rule.destination) break;
        variants.forEach((v) => out.push({
          action: { type: 'redirect', redirect: v.cond ? { regexSubstitution: toSubstitution(rule.destination) } : { url: rule.destination } },
          condition: condition(v),
        }));
        break;
      case 'replace': {
        if (!rule.from) break;
        // A troca precisa do próprio regex; as condições de requisição não entram (ver notes()).
        let re;
        let subst;
        if (rule.fromIsRegex) {
          const g = countGroups(rule.from);
          re = '^(.*?)(?:' + rule.from + ')(.*)$';
          subst = '\\1' + toSubstitution(rule.to, 1) + '\\' + (g + 2);
        } else {
          // Texto literal: só a barra invertida é especial no regexSubstitution.
          re = '^(.*?)' + esc(rule.from) + '(.*)$';
          subst = '\\1' + String(rule.to == null ? '' : rule.to).replace(/\\/g, '\\\\') + '\\2';
        }
        variants = variants.some((v) => !v.tabIds) ? [{ cond: null, tabIds: null }] : variants.map((v) => ({ cond: null, tabIds: v.tabIds }));
        variants.forEach((v) => out.push({
          action: { type: 'redirect', redirect: { regexSubstitution: subst } },
          condition: condition(v, { regex: re, caseSensitive: true }),
        }));
        break;
      }
      case 'queryParam': {
        const action = queryAction(rule);
        if (action) variants.forEach((v) => out.push({ action, condition: condition(v) }));
        break;
      }
      case 'headers': {
        const action = { type: 'modifyHeaders' };
        const rq = headerOps(rule.request);
        const rs = headerOps(rule.response);
        if (rq.length) action.requestHeaders = rq;
        if (rs.length) action.responseHeaders = rs;
        if (rq.length || rs.length) variants.forEach((v) => out.push({ action, condition: condition(v) }));
        break;
      }
      case 'userAgent':
        if (rule.userAgent) {
          variants.forEach((v) => out.push({
            action: {
              type: 'modifyHeaders',
              requestHeaders: C.uaHeaderOps(rule.userAgent).map((op) => (op.action === 'remove'
                ? { header: op.name.toLowerCase(), operation: 'remove' }
                : { header: op.name.toLowerCase(), operation: 'set', value: op.value })),
            },
            condition: condition(v),
          }));
        }
        break;
      case 'insertScript':
        if (rule.relaxCsp !== false) {
          variants.forEach((v) => {
            const cond = condition(v);
            cond.resourceTypes = ['main_frame', 'sub_frame'];
            out.push({
              action: {
                type: 'modifyHeaders',
                responseHeaders: ['content-security-policy', 'x-webkit-csp'].map((header) => ({ header, operation: 'remove' })),
              },
              condition: cond,
            });
          });
        }
        break;
      default:
        break;
    }

    if (out.length) {
      for (const ex of reqExclusions) {
        const r = conditionRegex(ex);
        if (!r) continue;
        const cond = { resourceTypes: types, regexFilter: r.regex, isUrlFilterCaseSensitive: r.caseSensitive };
        if (methods.length) cond.requestMethods = methods;
        out.push({ allow: true, action: { type: 'allow' }, condition: cond });
      }
    }
    return out;
  }

  /**
   * Compila todas as regras ativas, na ordem da lista: [{ruleId, dnr: [regra DNR completa]}].
   * Prioridade: (total - índice) * 2 + 1; a exceção (allow) fica 1 acima.
   */
  function compileAll(rules, tabUrls) {
    let nextId = 1;
    const total = rules.length;
    return rules.map((rule, index) => {
      const priority = (total - index) * 2 + 1;
      const dnr = compileRule(rule, tabUrls).map((r) => ({
        id: nextId++,
        priority: r.allow ? priority + 1 : priority,
        action: r.action,
        condition: r.condition,
      }));
      return { ruleId: rule.id, dnr };
    });
  }

  /** A regra depende da URL das abas (condição ou exceção de página)? */
  function dependsOnPage(rule) {
    rule = C.normalizeRule(rule);
    if (HOOK_TYPES.includes(rule.type) || rule.type === 'insertScript') return false;
    return [...rule.conditions, ...rule.exclusions].some((c) => c && c.value && c.scope === 'page');
  }

  // ---------- userScripts (inserir scripts e navigator.userAgent) ----------

  // Roda no mundo da página. Precisa ser autocontida: vai para o código do userScript via toString().
  /* eslint-disable */
  function runner(rule, scripts, fns, antes, perfil) {
    var C = globalThis.FRRCore;
    try { delete globalThis.FRRCore; } catch (e) { /* ignora */ }
    if (!C) return;
    var top;
    try { top = window.top.location.href; } catch (e) { top = location.href; }
    var ctx = { url: location.href, pageUrl: top };
    if (!C.matchRule(rule, ctx)) return;
    if (rule.type === 'userAgent') {
      // Uma regra de user-agent mais acima na lista que também casa é a que vale.
      for (var k = 0; k < antes.length; k++) if (C.matchRule(antes[k], ctx)) return;
      var def = function (nome, valor) {
        try {
          Object.defineProperty(navigator, nome, { get: function () { return valor; }, configurable: true });
        } catch (e) { console.warn('[regras] navigator.' + nome + ':', e); }
      };
      def('userAgent', rule.userAgent);
      def('appVersion', rule.userAgent.replace(/^Mozilla\//, ''));
      if (perfil.platform != null) def('platform', perfil.platform);
      if (perfil.vendor != null) def('vendor', perfil.vendor);
      def('userAgentData', perfil.clientHints ? C.dadosUA(perfil.clientHints) : undefined);
      return;
    }
    var root = function () { return document.head || document.documentElement; };
    scripts.forEach(function (s, i) {
      var run = function () {
        try {
          if (s.kind === 'css') {
            if (s.source === 'url') {
              var link = document.createElement('link');
              link.rel = 'stylesheet';
              link.href = s.value;
              root().appendChild(link);
            } else {
              var sheet = new CSSStyleSheet();
              sheet.replaceSync(s.value);
              document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
            }
          } else if (s.source === 'url') {
            var el = document.createElement('script');
            el.src = s.value;
            root().appendChild(el);
          } else {
            fns[i]();
          }
        } catch (e) {
          console.error('[regras] script da regra "' + rule.name + '":', e);
        }
      };
      if (s.runAt === 'end' && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
      else run();
    });
  }
  /* eslint-enable */

  function paraMatch(rule) {
    rule = C.normalizeRule(rule);
    return { type: rule.type, name: rule.name, userAgent: rule.userAgent, conditions: rule.conditions, match: rule.match, exclusions: rule.exclusions, filters: {} };
  }

  /**
   * Código do userScript de uma regra insertScript/userAgent (depois do core.js na mesma injeção). `antes`: as regras
   * de user-agent acima desta na lista (a primeira que casa vence).
   */
  function userScriptCode(rule, antes) {
    rule = C.normalizeRule(rule);
    const match = paraMatch(rule);
    const perfil = rule.type === 'userAgent' ? C.perfilDoUA(rule.userAgent) : {};
    const scripts = rule.type === 'insertScript' ? (rule.scripts || []).filter((s) => s && s.value) : [];
    const meta = scripts.map((s) => ({ kind: s.kind, source: s.source, runAt: s.runAt, value: s.kind === 'js' && s.source !== 'url' ? null : s.value }));
    const fns = scripts.map((s) => (s.kind === 'js' && s.source !== 'url' ? `function () {\n${s.value}\n}` : 'null'));
    const anteriores = rule.type === 'userAgent' ? (antes || []).filter((r) => r && r.type === 'userAgent' && r.userAgent).map(paraMatch) : [];
    return `(${runner.toString()})(${JSON.stringify(match)}, ${JSON.stringify(meta)}, [${fns.join(',\n')}], ${JSON.stringify(anteriores)}, ${JSON.stringify(perfil)});`;
  }

  // ---------- avisos para a página de opções ----------

  /** Avisos do que muda no Chrome para esta regra. status = {errors, userScripts} do background. */
  function notes(rule, status) {
    rule = C.normalizeRule(rule);
    const n = [];
    const err = status && status.errors && status.errors[rule.id];
    if (err) n.push('O Chrome recusou esta regra: ' + err);
    const conds = filled(rule.conditions);
    const req = conds.filter((c) => rule.type === 'insertScript' || c.scope !== 'page');
    const dnr = !HOOK_TYPES.includes(rule.type);

    if (rule.type === 'response') n.push('No Chrome, só altera respostas de fetch/XMLHttpRequest feitos pela página (não há como reescrever scripts, páginas ou imagens).');
    if (rule.type === 'requestBody') n.push('Vale para fetch/XMLHttpRequest com corpo em texto, como no Firefox.');
    if (rule.type === 'delay') n.push('No Chrome, só atrasa fetch/XMLHttpRequest feitos pela página.');
    if (dnr && rule.match === 'all' && req.length > 1) n.push('O Chrome não combina duas condições de requisição com E: a regra fica sem efeito. Deixe uma só ou use OU.');
    if (rule.type === 'replace' && req.length) n.push('No Chrome, a troca vale em toda URL que contém o texto a trocar (as condições de requisição não restringem), e só a primeira ocorrência é trocada.');
    if (dnr && rule.type !== 'insertScript' && filled(rule.exclusions).some((e) => e.scope !== 'page')) n.push('No Chrome, uma exceção de requisição também libera as regras que estão abaixo desta na lista.');
    if (dependsOnPage(rule)) n.push('Condições e exceções de página seguem a URL da aba: requisições fora de abas (service workers) não as veem, e as primeiras requisições logo depois de trocar de página podem escapar.');
    if (['redirect', 'replace', 'queryParam'].includes(rule.type)) n.push('O Chrome aplica uma ação por requisição: regras de URL não se encadeiam; vale a que estiver mais acima na lista.');
    const regexes = [...conds, ...filled(rule.exclusions)].filter((c) => c.operator === 'regex').map((c) => c.value);
    if (rule.type === 'replace' && rule.fromIsRegex) regexes.push(rule.from);
    if (regexes.some((r) => /\(\?(=|!|<=|<!)|\\[1-9]/.test(r))) n.push('O Chrome usa RE2: lookahead, lookbehind e referência a grupo (\\1) não funcionam.');
    if (SCRIPT_TYPES.includes(rule.type) && status && status.userScripts === false) {
      n.push(rule.type === 'insertScript'
        ? 'Inserir scripts precisa da opção "Permitir scripts do usuário" ligada em chrome://extensions → Detalhes desta extensão.'
        : 'Sem "Permitir scripts do usuário" (chrome://extensions → Detalhes), o navigator.userAgent só muda depois dos primeiros scripts da página. O header muda sempre.');
    }
    return n;
  }

  const api = { compileAll, compileRule, conditionRegex, countGroups, toSubstitution, dependsOnPage, userScriptCode, notes, HOOK_TYPES, SCRIPT_TYPES };
  root.FRRChrome = api;
  root.FRRPlatform = { name: 'chrome', notes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
