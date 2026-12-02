/*
 * Editor de cookies, sem API do navegador: validação, conversão para cookies.set/remove, filtro, importação e
 * exportação (JSON do Cookie-Editor/EditThisCookie, Netscape cookies.txt, header Cookie) e leitura de Set-Cookie.
 *
 * criarServico recebe as APIs (cookies, tabs) e atende as mensagens `frr-cookies` do painel nos dois backgrounds;
 * o que muda entre Firefox e Chrome (store da aba, partição, firstPartyDomain) fica todo aqui, pela `plataforma`.
 *
 * Um cookie aqui tem a forma que a API devolve: {name, value, domain, hostOnly, path, secure, httpOnly, sameSite,
 * session, expirationDate, storeId, partitionKey, firstPartyDomain}, mais `terceiro` na lista do painel.
 */
(function (root) {
  'use strict';

  const SAME_SITE = ['no_restriction', 'lax', 'strict', 'unspecified'];
  // Segundo nível comum sob domínio de país (site.com.br, site.co.uk): o "site" tem três partes.
  const SEGUNDO_NIVEL = ['com', 'net', 'org', 'gov', 'edu', 'co', 'ac', 'gob', 'or', 'ne', 'mil', 'nom', 'art', 'blog', 'app', 'dev'];

  function semPonto(d) {
    return String(d || '').replace(/^\./, '');
  }

  /** Domínio do site (eTLD+1 aproximado), para listar os cookies dele e dos subdomínios. */
  function dominioBase(host) {
    const h = String(host || '').toLowerCase();
    if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':')) return h;
    const partes = h.split('.');
    if (partes.length > 2 && partes[partes.length - 1].length === 2 && SEGUNDO_NIVEL.includes(partes[partes.length - 2])) {
      return partes.slice(-3).join('.');
    }
    return partes.slice(-2).join('.');
  }

  function particionado(c) {
    return !!(c && c.partitionKey && c.partitionKey.topLevelSite);
  }

  /** Identidade de um cookie no navegador: nome, domínio, path, store e partição. */
  function chave(c) {
    return [c.name, c.domain, c.path, c.storeId || '', particionado(c) ? c.partitionKey.topLevelSite : ''].join('\u0000');
  }

  function mesmaIdentidade(a, b) {
    return a.name === b.name && a.domain === b.domain && a.path === b.path
      && (particionado(a) ? a.partitionKey.topLevelSite : '') === (particionado(b) ? b.partitionKey.topLevelSite : '');
  }

  function normalizarSameSite(v) {
    const s = String(v || '').toLowerCase();
    if (s === 'none' || s === 'no_restriction') return 'no_restriction';
    if (s === 'lax' || s === 'strict') return s;
    return 'unspecified';
  }

  /** Mensagem do primeiro problema do cookie, ou null. */
  function validar(c) {
    const nome = String(c.name || '');
    if (!nome) return 'Dê um nome ao cookie.';
    if (/[\s;,=\u0000-\u001f\u007f]/.test(nome)) return 'O nome não pode ter espaço, ";", "," nem "=".';
    if (/[;\r\n\u0000]/.test(String(c.value || ''))) return 'O valor não pode ter ";" nem quebra de linha.';
    if (!semPonto(c.domain)) return 'Informe o domínio.';
    if (/[\s/:]/.test(semPonto(c.domain))) return 'O domínio é só o host, sem esquema nem path (ex.: site.com).';
    if (!String(c.path || '').startsWith('/')) return 'O path começa com "/".';
    if (normalizarSameSite(c.sameSite) === 'no_restriction' && !c.secure) return 'SameSite=None exige Secure.';
    if (nome.startsWith('__Secure-') && !c.secure) return 'Cookie com prefixo __Secure- exige Secure.';
    if (nome.startsWith('__Host-') && (!c.secure || c.path !== '/' || !c.hostOnly)) {
      return 'Cookie com prefixo __Host- exige Secure, path "/" e host-only.';
    }
    if (!c.session && !(Number(c.expirationDate) > 0)) return 'Informe a data de expiração ou marque Sessão.';
    return null;
  }

  function urlDe(c) {
    return (c.secure ? 'https://' : 'http://') + semPonto(c.domain) + (c.path || '/');
  }

  function extrasDeStore(c, d) {
    if (c.storeId) d.storeId = c.storeId;
    if (particionado(c)) d.partitionKey = c.partitionKey;
    if (c.firstPartyDomain) d.firstPartyDomain = c.firstPartyDomain;
    return d;
  }

  /** Parâmetros de cookies.set. Sem domínio, o navegador grava host-only; "unspecified" vai como ausência de SameSite. */
  function paraSet(c) {
    const d = {
      url: urlDe(c),
      name: String(c.name),
      value: String(c.value == null ? '' : c.value),
      path: c.path || '/',
      secure: !!c.secure,
      httpOnly: !!c.httpOnly,
    };
    if (!c.hostOnly) d.domain = semPonto(c.domain);
    const ss = normalizarSameSite(c.sameSite);
    if (ss !== 'unspecified') d.sameSite = ss;
    if (!c.session) d.expirationDate = Math.round(Number(c.expirationDate));
    return extrasDeStore(c, d);
  }

  function paraRemove(c) {
    return extrasDeStore(c, { url: urlDe(c), name: c.name });
  }

  /** O navegador mandaria este cookie para a URL? (domínio, path e Secure.) */
  function valeParaUrl(c, url) {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return false;
    }
    const host = u.hostname;
    const d = semPonto(c.domain);
    const hostOk = c.hostOnly ? host === d : host === d || host.endsWith('.' + d);
    const p = c.path || '/';
    const pathOk = p === '/' || u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : p + '/');
    return hostOk && pathOk && (!c.secure || u.protocol === 'https:');
  }

  function filtrar(lista, texto) {
    const t = String(texto || '').trim().toLowerCase();
    if (!t) return lista.slice();
    return lista.filter((c) => [c.name, c.value, c.domain].some((v) => String(v || '').toLowerCase().includes(t)));
  }

  function ordenar(lista) {
    return lista.slice().sort((a, b) => (!!a.terceiro - !!b.terceiro)
      || semPonto(a.domain).localeCompare(semPonto(b.domain)) || a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
  }

  // ---------- exportar ----------
  function exportarJson(lista) {
    return JSON.stringify(lista.map((c) => {
      const o = {
        domain: c.domain, hostOnly: !!c.hostOnly, httpOnly: !!c.httpOnly, name: c.name, path: c.path,
        sameSite: normalizarSameSite(c.sameSite), secure: !!c.secure, session: !!c.session, value: c.value,
      };
      if (!c.session) o.expirationDate = c.expirationDate;
      return o;
    }), null, 2);
  }

  /** Formato do curl/wget/yt-dlp: domínio, subdomínios, path, secure, expiração (0 = sessão), nome, valor. */
  function exportarNetscape(lista) {
    const linhas = lista.map((c) => {
      const dominio = c.hostOnly ? semPonto(c.domain) : '.' + semPonto(c.domain);
      return [
        (c.httpOnly ? '#HttpOnly_' : '') + dominio, c.hostOnly ? 'FALSE' : 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE',
        c.session ? 0 : Math.round(c.expirationDate), c.name, c.value,
      ].join('\t');
    });
    return ['# Netscape HTTP Cookie File', ''].concat(linhas).join('\n') + '\n';
  }

  function exportarHeader(lista) {
    return lista.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  // ---------- importar ----------
  function doJson(o) {
    const domain = String(o.domain || o.host || '');
    const exp = o.expirationDate != null ? o.expirationDate : o.expires;
    const expNum = typeof exp === 'string' && !/^\d+(\.\d+)?$/.test(exp) ? Date.parse(exp) / 1000 : Number(exp);
    const session = o.session != null ? !!o.session : !(expNum > 0);
    const c = {
      name: String(o.name == null ? '' : o.name),
      value: String(o.value == null ? '' : o.value),
      domain,
      hostOnly: o.hostOnly != null ? !!o.hostOnly : !domain.startsWith('.'),
      path: o.path || '/',
      secure: !!o.secure,
      httpOnly: !!(o.httpOnly || o.httponly),
      sameSite: normalizarSameSite(o.sameSite),
      session,
    };
    if (!session) c.expirationDate = expNum;
    return c;
  }

  function doNetscape(linha) {
    let l = linha;
    let httpOnly = false;
    if (l.startsWith('#HttpOnly_')) {
      httpOnly = true;
      l = l.slice('#HttpOnly_'.length);
    }
    let p = l.split('\t');
    if (p.length < 7) p = l.trim().split(/\s+/);
    if (p.length < 6) return null;
    const [dominio, sub, path, secure, exp, name] = p;
    const value = p.slice(6).join('\t');
    const expNum = Number(exp);
    const c = {
      name, value, domain: dominio, hostOnly: sub.toUpperCase() !== 'TRUE', path: path || '/',
      secure: secure.toUpperCase() === 'TRUE', httpOnly, sameSite: 'unspecified', session: !(expNum > 0),
    };
    if (expNum > 0) c.expirationDate = expNum;
    return c;
  }

  /**
   * Lê JSON (lista ou objeto), cookies.txt ou um header "a=1; b=2". O header não traz domínio: usa `padrao`
   * ({domain, secure}), host-only e path "/".
   */
  function importar(texto, padrao) {
    const t = String(texto || '').trim();
    if (!t) return { cookies: [], erro: 'Cole os cookies para importar.' };
    if (t.startsWith('[') || t.startsWith('{')) {
      let dados;
      try {
        dados = JSON.parse(t);
      } catch (e) {
        return { cookies: [], erro: 'JSON inválido: ' + e.message };
      }
      const lista = Array.isArray(dados) ? dados : (Array.isArray(dados.cookies) ? dados.cookies : [dados]);
      return { cookies: lista.filter((o) => o && typeof o === 'object').map(doJson) };
    }
    const linhas = t.split(/\r?\n/).filter((l) => l.trim() && (!l.startsWith('#') || l.startsWith('#HttpOnly_')));
    if (linhas.length && linhas.every((l) => l.split('\t').length >= 6 || l.trim().split(/\s+/).length >= 6)) {
      return { cookies: linhas.map(doNetscape).filter(Boolean) };
    }
    const base = padrao || {};
    const pares = lerHeaderCookie(t.replace(/^cookie:\s*/i, ''));
    if (!pares.length || !base.domain) return { cookies: [], erro: 'Formato não reconhecido: use JSON, cookies.txt ou "a=1; b=2".' };
    return {
      cookies: pares.map((p) => ({
        name: p.name, value: p.value, domain: base.domain, hostOnly: true, path: '/', secure: !!base.secure,
        httpOnly: false, sameSite: 'lax', session: true,
      })),
    };
  }

  // ---------- headers ----------
  function lerHeaderCookie(v) {
    return String(v || '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
      const i = s.indexOf('=');
      return i < 0 ? { name: s, value: '' } : { name: s.slice(0, i).trim(), value: s.slice(i + 1).trim() };
    }).filter((p) => p.name);
  }

  /** Uma linha de Set-Cookie em campos; null se não tiver nome. */
  function lerSetCookie(linha) {
    const partes = String(linha || '').split(';');
    const primeiro = partes.shift() || '';
    const i = primeiro.indexOf('=');
    if (i <= 0) return null;
    const c = { name: primeiro.slice(0, i).trim(), value: primeiro.slice(i + 1).trim(), atributos: partes.map((s) => s.trim()).filter(Boolean).join('; ') };
    for (const a of partes) {
      const j = a.indexOf('=');
      const k = (j < 0 ? a : a.slice(0, j)).trim().toLowerCase();
      const v = j < 0 ? '' : a.slice(j + 1).trim();
      if (k === 'domain') c.domain = v;
      else if (k === 'path') c.path = v;
      else if (k === 'expires') c.expires = v;
      else if (k === 'max-age') c.maxAge = Number(v);
      else if (k === 'secure') c.secure = true;
      else if (k === 'httponly') c.httpOnly = true;
      else if (k === 'samesite') c.sameSite = normalizarSameSite(v);
      else if (k === 'partitioned') c.partitioned = true;
    }
    return c;
  }

  // ---------- valor legível ----------
  function base64url(s) {
    const b = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  }

  /** O valor decodificado (URL, JSON formatado ou JWT), ou null se não houver nada a mostrar além do texto. */
  function legivel(valor) {
    const v = String(valor || '');
    if (!v) return null;
    const jwt = /^[\w-]+\.[\w-]+\.[\w-]*$/.exec(v);
    if (jwt) {
      try {
        const [h, p] = v.split('.');
        const cab = JSON.parse(base64url(h));
        if (cab && cab.alg) return 'JWT\n' + JSON.stringify(cab, null, 2) + '\n' + JSON.stringify(JSON.parse(base64url(p)), null, 2);
      } catch (e) {
        /* não é JWT */
      }
    }
    let dec = v;
    try {
      dec = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch (e) {
      /* fica o original */
    }
    try {
      const j = JSON.parse(dec);
      if (j && typeof j === 'object') return JSON.stringify(j, null, 2);
    } catch (e) {
      /* não é JSON */
    }
    return dec !== v ? dec : null;
  }

  // ---------- serviço (background) ----------
  /**
   * api: {cookies, tabs, plataforma: 'firefox' | 'chrome'}. Devolve tratar(msg), que responde às ações:
   * listar {hosts}, gravar {cookie, anterior}, excluir {cookies}, importar {texto}; todas com msg.tabId.
   */
  function criarServico(api) {
    const { cookies, tabs } = api;
    const firefox = api.plataforma === 'firefox';

    async function storeDaAba(tab) {
      if (tab.cookieStoreId) return tab.cookieStoreId;
      if (cookies.getAllCookieStores) {
        const stores = await cookies.getAllCookieStores();
        const s = stores.find((x) => (x.tabIds || []).includes(tab.id));
        if (s) return s.id;
      }
      return undefined;
    }

    async function getAllSeguro(opts) {
      try {
        return (await cookies.getAll(opts)) || [];
      } catch (e) {
        return null;
      }
    }

    async function listarDominio(dominio, storeId, topo) {
      const opts = { domain: dominio };
      if (storeId) opts.storeId = storeId;
      if (firefox) {
        // FPI exige firstPartyDomain (null = todos); partitionKey {} traz também os particionados (Total Cookie Protection).
        const todos = await getAllSeguro(Object.assign({ firstPartyDomain: null, partitionKey: {} }, opts));
        return todos || (await getAllSeguro(opts)) || [];
      }
      const lista = (await getAllSeguro(opts)) || [];
      const part = topo ? (await getAllSeguro(Object.assign({ partitionKey: { topLevelSite: topo } }, opts))) || [] : [];
      const vistos = new Set(lista.map(chave));
      return lista.concat(part.filter((c) => !vistos.has(chave(c))));
    }

    async function contexto(tabId) {
      const tab = await tabs.get(tabId);
      let u = null;
      try {
        u = new URL(tab.url);
      } catch (e) {
        /* aba sem URL */
      }
      const web = !!u && /^https?:$/.test(u.protocol);
      return { tab, url: tab.url, web, host: web ? u.hostname : '', https: web && u.protocol === 'https:', storeId: await storeDaAba(tab) };
    }

    async function listar(msg) {
      const ctx = await contexto(msg.tabId);
      if (!ctx.web) return { ok: true, url: ctx.url, cookies: [], aviso: 'A página inspecionada não é http/https: não há cookies.' };
      const base = dominioBase(ctx.host);
      const topo = (ctx.https ? 'https://' : 'http://') + base;
      const lista = (await listarDominio(base, ctx.storeId, topo)).map((c) => Object.assign({}, c, { terceiro: false }));
      const vistos = new Set(lista.map(chave));
      const outros = [...new Set((msg.hosts || []).map(dominioBase))].filter((d) => d && d !== base);
      for (const d of outros) {
        for (const c of await listarDominio(d, ctx.storeId, topo)) {
          if (vistos.has(chave(c))) continue;
          vistos.add(chave(c));
          lista.push(Object.assign({}, c, { terceiro: true }));
        }
      }
      return { ok: true, url: ctx.url, host: ctx.host, https: ctx.https, cookies: ordenar(lista) };
    }

    async function gravarUm(cookie, anterior, storeId) {
      const c = Object.assign({}, cookie);
      if (!c.storeId && storeId) c.storeId = storeId;
      const erro = validar(c);
      if (erro) return { ok: false, erro };
      let salvo;
      try {
        salvo = await cookies.set(paraSet(c));
      } catch (e) {
        return { ok: false, erro: 'O navegador recusou o cookie: ' + ((e && e.message) || e) };
      }
      if (!salvo) return { ok: false, erro: 'O navegador recusou o cookie (domínio, Secure ou prefixo incompatíveis).' };
      // Mudou nome, domínio, path ou partição: o antigo sai só depois de o novo ser aceito.
      if (anterior && !mesmaIdentidade(anterior, salvo)) {
        try {
          await cookies.remove(paraRemove(anterior));
        } catch (e) {
          return { ok: true, cookie: salvo, aviso: 'O cookie novo foi salvo, mas o antigo não saiu.' };
        }
      }
      return { ok: true, cookie: salvo };
    }

    async function gravar(msg) {
      const ctx = await contexto(msg.tabId);
      return gravarUm(msg.cookie || {}, msg.anterior || null, ctx.storeId);
    }

    async function excluir(msg) {
      let excluidos = 0;
      const erros = [];
      for (const c of msg.cookies || []) {
        try {
          await cookies.remove(paraRemove(c));
          excluidos++;
        } catch (e) {
          erros.push(`${c.name}: ${(e && e.message) || e}`);
        }
      }
      return { ok: !erros.length, excluidos, erro: erros.join('\n') || undefined };
    }

    async function importarTexto(msg) {
      const ctx = await contexto(msg.tabId);
      const lidos = importar(msg.texto, { domain: ctx.host, secure: ctx.https });
      if (lidos.erro) return { ok: false, erro: lidos.erro };
      const resultados = [];
      for (const c of lidos.cookies) {
        const r = await gravarUm(c, null, ctx.storeId);
        resultados.push({ name: c.name, domain: c.domain, ok: r.ok, erro: r.erro });
      }
      return { ok: true, resultados };
    }

    const ACOES = { listar, gravar, excluir, importar: importarTexto };

    return async function tratar(msg) {
      const f = msg && ACOES[msg.acao];
      if (!f || !Number.isInteger(msg.tabId)) return { ok: false, erro: 'Pedido de cookies inválido.' };
      try {
        return await f(msg);
      } catch (e) {
        return { ok: false, erro: String((e && e.message) || e) };
      }
    };
  }

  const api = {
    SAME_SITE, dominioBase, particionado, chave, mesmaIdentidade, normalizarSameSite, validar, paraSet, paraRemove,
    valeParaUrl, filtrar, ordenar, exportarJson, exportarNetscape, exportarHeader, importar, lerHeaderCookie,
    lerSetCookie, legivel, criarServico,
  };
  root.FRRCookies = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
