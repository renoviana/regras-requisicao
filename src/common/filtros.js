/*
 * Bloqueador por listas de filtros (sintaxe ABP/uBlock Origin), escrito do zero: lê as listas, monta os índices e
 * responde se uma requisição é bloqueada e que elementos esconder numa página. Sem API do navegador: roda no
 * background do Firefox e no Node dos testes. Plano: docs/plans/2026-12-02_bloqueador_listas_de_filtros.md.
 */
(function (root) {
  'use strict';

  const K = root.FRRCookies || require('./cookies.js');

  // ---------- tipos de recurso ----------
  // Opção do filtro → tipo do webRequest. `null`: tipo que só existe para o documento principal (não bloqueamos).
  const TIPOS = {
    script: 'script', image: 'image', stylesheet: 'stylesheet', css: 'stylesheet',
    xmlhttprequest: 'xmlhttprequest', xhr: 'xmlhttprequest', subdocument: 'sub_frame', frame: 'sub_frame',
    font: 'font', media: 'media', websocket: 'websocket', ping: 'ping', beacon: 'ping',
    object: 'object', 'object-subrequest': 'object', other: 'other',
  };
  // Tipos do webRequest que não têm opção própria contam como `other`.
  const TIPO_DA_REQUISICAO = {
    script: 'script', image: 'image', imageset: 'image', stylesheet: 'stylesheet', xmlhttprequest: 'xmlhttprequest',
    sub_frame: 'sub_frame', font: 'font', media: 'media', websocket: 'websocket', ping: 'ping', beacon: 'ping',
    object: 'object', object_subrequest: 'object',
  };
  const tipoDe = (t) => TIPO_DA_REQUISICAO[t] || 'other';

  // Opções que mudam o que o filtro faz e que não suportamos: o filtro inteiro é descartado (como o uBO faz com
  // opção desconhecida), para não bloquear mais do que deveria.
  const NAO_SUPORTADAS = new Set(['redirect', 'redirect-rule', 'removeparam', 'queryprune', 'csp', 'header', 'permissions',
    'replace', 'urltransform', 'uritransform', 'popup', 'popunder', 'document', 'doc', 'denyallow', 'to', 'strict1p',
    'strict3p', 'strict-first-party', 'strict-third-party', 'inline-script', 'inline-font', 'empty', 'mp4', 'rewrite',
    'cname', 'genericblock', 'webrtc', 'ipaddress', 'reason']);

  // Seletores cosméticos que precisam de código (procedurais do uBO/ABP): fora desta versão.
  const PROCEDURAL = /:(?:has-text|-abp-|upward|xpath|remove|remove-attr|remove-class|style|matches-css|matches-media|matches-path|matches-attr|matches-prop|min-text-length|watch-attr|others|if|if-not|nth-ancestor|contains)\b/;

  const escapeRe = (s) => s.replace(/[.+?${}()|[\]\\/]/g, '\\$&');

  // ---------- domínios ----------
  /** `a.com|~b.a.com` ou `a.com,~b.a.com` → {sim: [...], nao: [...]} (null se vazio). */
  function lerDominios(texto, sep) {
    const sim = [];
    const nao = [];
    for (let d of String(texto || '').split(sep)) {
      d = d.trim().toLowerCase();
      if (!d) continue;
      if (d[0] === '~') nao.push(d.slice(1));
      else sim.push(d);
    }
    return sim.length || nao.length ? { sim, nao } : null;
  }

  /** O host é o domínio ou um subdomínio dele. `exemplo.*` casa com qualquer sufixo (`exemplo.com.br`). */
  function hostCasa(host, dominio) {
    if (!host) return false;
    if (dominio.endsWith('.*')) {
      // `exemplo.*`: o nome seguido do sufixo público do próprio host (exemplo.com, exemplo.com.br).
      const base = K.dominioBase(host);
      const ponto = base.indexOf('.');
      if (ponto < 0) return false;
      const alvo = dominio.slice(0, -1) + base.slice(ponto + 1);
      return host === alvo || host.endsWith('.' + alvo);
    }
    return host === dominio || host.endsWith('.' + dominio);
  }

  function dominiosPermitem(dom, host) {
    if (!dom) return true;
    if (dom.nao.some((d) => hostCasa(host, d))) return false;
    return !dom.sim.length || dom.sim.some((d) => hostCasa(host, d));
  }

  // ---------- filtros de rede ----------
  /** Padrão ABP (`||`, `|`, `*`, `^`) → RegExp. */
  function padraoParaRegex(p, matchCase) {
    let re = '';
    let i = 0;
    if (p.startsWith('||')) {
      re = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^\\/?#]*\\.)?';
      i = 2;
    } else if (p.startsWith('|')) {
      re = '^';
      i = 1;
    }
    let fim = p.length;
    let ancoraFim = false;
    if (fim > i && p.endsWith('|')) {
      ancoraFim = true;
      fim--;
    }
    for (; i < fim; i++) {
      const c = p[i];
      if (c === '*') re += '.*';
      else if (c === '^') re += '(?:[^\\w.%-]|$)';
      else re += escapeRe(c);
    }
    if (ancoraFim) re += '$';
    return new RegExp(re, matchCase ? '' : 'i');
  }

  const RUINS = new Set(['http', 'https', 'www', 'com', 'net', 'org', 'js', 'html', 'php']);

  /**
   * Token do padrão para o índice: sequência [a-z0-9] que, na URL, aparece inteira (delimitada dos dois lados). Sem
   * `*` encostado; no começo só com âncora; no fim só com `^`, `|` ou um caractere literal depois. O mais longo vence,
   * evitando os comuns demais. '' se não há.
   */
  function tokenDo(p) {
    let corpo = p;
    let inicioAncorado = false;
    if (corpo.startsWith('||')) {
      corpo = corpo.slice(2);
      inicioAncorado = true;
    } else if (corpo.startsWith('|')) {
      corpo = corpo.slice(1);
      inicioAncorado = true;
    }
    const baixo = corpo.toLowerCase();
    let melhor = '';
    let melhorRuim = true;
    const re = /[a-z0-9]+/g;
    let m;
    while ((m = re.exec(baixo))) {
      const ini = m.index;
      const fim = ini + m[0].length;
      const antes = ini === 0 ? (inicioAncorado ? '' : null) : baixo[ini - 1];
      const depois = fim === baixo.length ? null : baixo[fim];
      if (antes === null || antes === '*') continue;
      if (depois === null || depois === '*') continue;
      if (m[0].length < 2) continue;
      const ruim = RUINS.has(m[0]);
      if (!melhor || (melhorRuim && !ruim) || (ruim === melhorRuim && m[0].length > melhor.length)) {
        melhor = m[0];
        melhorRuim = ruim;
      }
    }
    return melhor;
  }

  /**
   * Uma linha de filtro de rede → filtro compilado, ou {ignorado: motivo}. Campos: texto, excecao, important, re
   * (RegExp) ou host (âncora de domínio pura), token, tipos (Set do webRequest), naoTipos, party ('1p'|'3p'|null),
   * dominios, metodos, pagina (exceção de página: elemhide/generichide/specifichide).
   */
  function lerRede(linha) {
    let s = linha;
    const f = { texto: linha, excecao: false, important: false };
    if (s.startsWith('@@')) {
      f.excecao = true;
      s = s.slice(2);
    }
    // Opções: depois do último `$` (que não esteja dentro de um /regex/).
    let opcoes = '';
    const dolar = s.lastIndexOf('$');
    if (dolar >= 0) {
      const regexFim = s.startsWith('/') ? s.lastIndexOf('/') : -1;
      if (!(regexFim > 0 && dolar < regexFim)) {
        opcoes = s.slice(dolar + 1);
        s = s.slice(0, dolar);
      }
    }
    let matchCase = false;
    if (opcoes) {
      for (let o of opcoes.split(',')) {
        o = o.trim();
        if (!o) continue;
        const neg = o[0] === '~';
        const nome = (neg ? o.slice(1) : o).split('=')[0].toLowerCase();
        const valor = o.includes('=') ? o.slice(o.indexOf('=') + 1) : '';
        if (nome === '_' || /^_+$/.test(nome)) continue;
        if (TIPOS[nome]) {
          const lista = neg ? (f.naoTipos = f.naoTipos || new Set()) : (f.tipos = f.tipos || new Set());
          lista.add(TIPOS[nome]);
        } else if (nome === 'all') {
          // todos os tipos (o documento principal não bloqueamos)
        } else if (nome === 'third-party' || nome === '3p') {
          f.party = neg ? '1p' : '3p';
        } else if (nome === 'first-party' || nome === '1p') {
          f.party = neg ? '3p' : '1p';
        } else if (nome === 'domain' || nome === 'from') {
          f.dominios = lerDominios(valor, '|');
        } else if (nome === 'method') {
          const m = lerDominios(valor, '|');
          f.metodos = m && { sim: m.sim.map((x) => x.toUpperCase()), nao: m.nao.map((x) => x.toUpperCase()) };
        } else if (nome === 'important') {
          f.important = true;
        } else if (nome === 'match-case') {
          matchCase = true;
        } else if (['elemhide', 'ehide', 'generichide', 'ghide', 'specifichide', 'shide'].includes(nome)) {
          if (!f.excecao) return { ignorado: `$${nome} sem @@` };
          f.pagina = { elemhide: 'elemhide', ehide: 'elemhide', generichide: 'generichide', ghide: 'generichide', specifichide: 'specifichide', shide: 'specifichide' }[nome];
        } else if (nome === 'badfilter') {
          f.badfilter = true;
        } else if (NAO_SUPORTADAS.has(nome)) {
          return { ignorado: `$${nome}` };
        } else {
          return { ignorado: `opção desconhecida $${nome}` };
        }
      }
    }
    if (f.badfilter) {
      // O filtro que este anula: o mesmo texto sem a opção badfilter.
      f.anula = linha.replace(/([$,])badfilter(?=,|$)/, '$1').replace(/[$,]$/, '').replace(/\$,/, '$');
      return f;
    }
    if (s === '' || s === '*' || s === '|' || s === '||') {
      if (!f.tipos && !f.dominios && !f.pagina && !f.party) return { ignorado: 'filtro que casa com tudo' };
      s = '*';
    }
    // Âncora de domínio pura (`||ads.com^`): índice de hosts.
    const pura = /^\|\|([a-z0-9.-]+)\^?$/i.exec(s);
    if (pura && !matchCase) {
      f.host = pura[1].toLowerCase();
    } else if (/^\/.+\/$/.test(s)) {
      try {
        f.re = new RegExp(s.slice(1, -1), matchCase ? '' : 'i');
      } catch (e) {
        return { ignorado: 'regex inválida' };
      }
      f.token = '';
    } else {
      try {
        f.re = padraoParaRegex(s, matchCase);
      } catch (e) {
        return { ignorado: 'padrão inválido' };
      }
      f.token = tokenDo(s);
    }
    return f;
  }

  // ---------- filtros cosméticos ----------
  const SEPARADORES = ['#@#', '##', '#?#', '#@?#', '#$#', '#@$#', '#%#', '#@%#'];

  /** Acha o separador cosmético da linha: {dominios, sep, corpo} ou null. */
  function separarCosmetico(linha) {
    let melhor = null;
    for (const sep of SEPARADORES) {
      const i = linha.indexOf(sep);
      if (i >= 0 && (!melhor || i < melhor.i || (i === melhor.i && sep.length > melhor.sep.length))) melhor = { i, sep };
    }
    if (!melhor) return null;
    return { dominios: linha.slice(0, melhor.i), sep: melhor.sep, corpo: linha.slice(melhor.i + melhor.sep.length) };
  }

  function lerCosmetico(partes) {
    const { sep, corpo } = partes;
    if (sep !== '##' && sep !== '#@#') return { ignorado: `${sep} (filtro avançado)` };
    if (corpo.startsWith('+js(')) return { ignorado: 'scriptlet ##+js' };
    if (corpo.startsWith('^')) return { ignorado: 'filtro de HTML ##^' };
    if (!corpo.trim()) return { ignorado: 'seletor vazio' };
    if (PROCEDURAL.test(corpo)) return { ignorado: 'seletor procedural' };
    if (/[{}]/.test(corpo)) return { ignorado: 'seletor com chaves' };
    return { cosmetico: true, excecao: sep === '#@#', seletor: corpo.trim(), dominios: lerDominios(partes.dominios, ',') };
  }

  /** Chave de índice de um seletor genérico que começa por classe ou id (`.ad`, `#topo > div`), ou ''. */
  function chaveDoSeletor(sel) {
    const m = /^([.#])((?:[\w-]|\\.)+)(?=$|[\s>+~.#[:,])/.exec(sel);
    if (!m || sel.includes(',')) return '';
    return m[1] + m[2].replace(/\\(.)/g, '$1');
  }

  // ---------- leitura de uma linha ----------
  /** Uma linha de lista → filtro (rede ou cosmético), {ignorado}, ou null (comentário, cabeçalho, vazia). */
  function lerLinha(bruta) {
    const linha = String(bruta || '').trim();
    if (!linha || linha[0] === '!' || linha.startsWith('[Adblock') || linha.startsWith('[uBlock')) return null;
    // Formato hosts (lista de Peter Lowe): `127.0.0.1 dominio`.
    const hosts = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?|::)\s+([^\s#]+)/.exec(linha);
    if (hosts) {
      const h = hosts[1].toLowerCase();
      if (['localhost', 'localhost.localdomain', 'local', 'broadcasthost', '0.0.0.0', 'ip6-localhost', 'ip6-loopback'].includes(h)) return null;
      return { texto: linha, excecao: false, important: false, host: h };
    }
    const cos = separarCosmetico(linha);
    // Antes do separador só pode haver a lista de domínios; senão é um filtro de rede com # na URL.
    if (cos && /^[^\s|@/^$?=&:]*$/.test(cos.dominios)) return lerCosmetico(cos);
    if (linha[0] === '#') return null; // comentário de lista hosts
    return lerRede(linha);
  }

  // ---------- compilação ----------
  function novoMotor() {
    return {
      rede: { bloq: novoIndice(), exc: novoIndice(), imp: novoIndice() },
      paginas: [], // exceções de página: {f, tipo: elemhide|generichide|specifichide}
      cos: {
        especificos: new Map(), // host → [{sel, dom}]
        excecoesHost: new Map(), // host → [{sel, dom}]
        entidades: [], // [dominio 'exemplo.*', item] dos específicos
        excecoesEntidades: [], // idem, das exceções
        excecoesGerais: new Set(), // seletores com #@# sem domínio
        genericosChave: new Map(), // .classe/#id → [{sel, dom}]
        genericosOutros: [], // [{sel, dom}]
      },
      listas: {}, // id → {usados, ignorados, motivos: {motivo: n}}
      total: 0,
    };
  }

  function novoIndice() {
    return { hosts: new Map(), tokens: new Map(), semToken: [] };
  }

  function indexar(ind, f) {
    if (f.host) {
      const l = ind.hosts.get(f.host);
      if (l) l.push(f);
      else ind.hosts.set(f.host, [f]);
    } else if (f.token) {
      const l = ind.tokens.get(f.token);
      if (l) l.push(f);
      else ind.tokens.set(f.token, [f]);
    } else {
      ind.semToken.push(f);
    }
  }

  function guardarCosmetico(cos, f) {
    const sim = f.dominios ? f.dominios.sim : [];
    const item = { sel: f.seletor, dom: f.dominios && f.dominios.nao.length ? { sim: [], nao: f.dominios.nao } : null };
    if (f.excecao) {
      if (!sim.length) cos.excecoesGerais.add(f.seletor);
      for (const d of sim) {
        if (d.endsWith('.*')) {
          cos.excecoesEntidades.push([d, item]);
          continue;
        }
        const l = cos.excecoesHost.get(d);
        if (l) l.push(item);
        else cos.excecoesHost.set(d, [item]);
      }
      return;
    }
    if (sim.length) {
      for (const d of sim) {
        if (d.endsWith('.*')) {
          cos.entidades.push([d, item]);
          continue;
        }
        const l = cos.especificos.get(d);
        if (l) l.push(item);
        else cos.especificos.set(d, [item]);
      }
      return;
    }
    const chave = chaveDoSeletor(f.seletor);
    if (chave) {
      const l = cos.genericosChave.get(chave);
      if (l) l.push(item);
      else cos.genericosChave.set(chave, [item]);
    } else {
      cos.genericosOutros.push(item);
    }
  }

  /**
   * listas: [{id, nome, texto}] → motor. O texto de "Meus filtros" entra como mais uma lista. Os filtros repetidos
   * entre listas contam uma vez (o primeiro vence) e `$badfilter` anula o filtro de mesmo texto em qualquer lista.
   */
  function compilar(listas) {
    const motor = novoMotor();
    const lidos = [];
    const anulados = new Set();
    const vistos = new Set();
    for (const lista of listas || []) {
      const est = { usados: 0, ignorados: 0, motivos: {} };
      motor.listas[lista.id] = est;
      for (const linha of String(lista.texto || '').split(/\r?\n/)) {
        const f = lerLinha(linha);
        if (!f) continue;
        if (f.ignorado) {
          est.ignorados++;
          est.motivos[f.ignorado] = (est.motivos[f.ignorado] || 0) + 1;
          continue;
        }
        if (f.badfilter) {
          anulados.add(f.anula);
          continue;
        }
        const chave = f.cosmetico ? `${f.excecao ? '#@#' : '##'}${f.dominios ? JSON.stringify(f.dominios) : ''}${f.seletor}` : f.texto;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        f.lista = lista.id;
        lidos.push([f, est]);
      }
    }
    for (const [f, est] of lidos) {
      if (!f.cosmetico && anulados.has(f.texto)) continue;
      est.usados++;
      motor.total++;
      if (f.cosmetico) guardarCosmetico(motor.cos, f);
      else if (f.pagina) motor.paginas.push(f);
      else indexar(f.excecao ? motor.rede.exc : f.important ? motor.rede.imp : motor.rede.bloq, f);
    }
    return motor;
  }

  // ---------- consulta de rede ----------
  function hostDe(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  /** Contexto de uma requisição: {url, host, tipo, metodo, pagina (host do documento), terceiro}. */
  function contexto(req) {
    const host = hostDe(req.url);
    const docUrl = req.documentUrl || req.originUrl || '';
    const pagina = hostDe(docUrl);
    return {
      url: req.url,
      urlBaixa: req.url.toLowerCase(),
      host,
      tipo: tipoDe(req.type),
      metodo: String(req.method || 'GET').toUpperCase(),
      pagina,
      paginaUrl: docUrl,
      terceiro: !!pagina && K.dominioBase(pagina) !== K.dominioBase(host),
    };
  }

  function casa(f, c) {
    if (f.tipos && !f.tipos.has(c.tipo)) return false;
    if (f.naoTipos && f.naoTipos.has(c.tipo)) return false;
    if (f.party === '3p' && !c.terceiro) return false;
    if (f.party === '1p' && c.terceiro) return false;
    if (f.metodos) {
      if (f.metodos.nao.includes(c.metodo)) return false;
      if (f.metodos.sim.length && !f.metodos.sim.includes(c.metodo)) return false;
    }
    if (f.dominios && !dominiosPermitem(f.dominios, c.pagina)) return false;
    if (f.host) return c.host === f.host || c.host.endsWith('.' + f.host);
    return f.re.test(c.url);
  }

  function tokensDaUrl(urlBaixa) {
    return urlBaixa.match(/[a-z0-9]+/g) || [];
  }

  function procurar(ind, c) {
    // Hosts: sobe os rótulos (a.b.ads.com → b.ads.com → ads.com).
    let h = c.host;
    while (h) {
      const l = ind.hosts.get(h);
      if (l) for (const f of l) if (casa(f, c)) return f;
      const ponto = h.indexOf('.');
      h = ponto < 0 ? '' : h.slice(ponto + 1);
    }
    if (ind.tokens.size) {
      const vistos = new Set();
      for (const t of c.tokens || (c.tokens = tokensDaUrl(c.urlBaixa))) {
        if (vistos.has(t)) continue;
        vistos.add(t);
        const l = ind.tokens.get(t);
        if (l) for (const f of l) if (casa(f, c)) return f;
      }
    }
    for (const f of ind.semToken) if (casa(f, c)) return f;
    return null;
  }

  /**
   * Decide uma requisição. req = {url, type, method, documentUrl|originUrl} (o `details` do webRequest).
   * Devolve {filtro, lista} se é bloqueada; senão null. `$important` vence as exceções `@@`.
   */
  function bloqueio(motor, req) {
    if (!motor || !motor.total || !/^(?:https?|wss?):/i.test(req.url || '')) return null;
    const c = contexto(req);
    const imp = procurar(motor.rede.imp, c);
    if (imp) return { filtro: imp.texto, lista: imp.lista };
    const f = procurar(motor.rede.bloq, c);
    if (!f) return null;
    if (procurar(motor.rede.exc, c)) return null;
    return { filtro: f.texto, lista: f.lista };
  }

  // ---------- consulta cosmética ----------
  /** Exceções de página (`@@...$generichide` etc.) que valem para esta URL de documento. */
  function excecoesDaPagina(motor, url) {
    const r = { elemhide: false, generichide: false, specifichide: false };
    if (!motor || !motor.paginas.length) return r;
    const c = { url, urlBaixa: String(url).toLowerCase(), host: hostDe(url), tipo: 'other', metodo: 'GET', pagina: hostDe(url), terceiro: false };
    for (const f of motor.paginas) if (casa(Object.assign({}, f, { tipos: null, naoTipos: null }), c)) r[f.pagina] = true;
    if (r.elemhide) r.generichide = r.specifichide = true;
    return r;
  }

  function acimaDe(host) {
    const lista = [];
    let h = host;
    while (h) {
      lista.push(h);
      const p = h.indexOf('.');
      h = p < 0 ? '' : h.slice(p + 1);
    }
    return lista;
  }

  function excecoesCosmeticas(motor, host) {
    const exc = new Set(motor.cos.excecoesGerais);
    for (const h of acimaDe(host)) for (const it of motor.cos.excecoesHost.get(h) || []) if (dominiosPermitem(it.dom, host)) exc.add(it.sel);
    // Entidades (`exemplo.*##`) ficam numa lista à parte, verificadas uma a uma.
    for (const [d, it] of motor.cos.excecoesEntidades) if (hostCasa(host, d)) exc.add(it.sel);
    return exc;
  }

  /**
   * Seletores a esconder logo no início da página: os específicos do host e os genéricos que não dependem de classe
   * ou id. {seletores, generico} — `generico: false` quando a página desliga os genéricos ($generichide).
   */
  function cosmeticoDoSite(motor, url) {
    const vazio = { seletores: [], generico: false };
    if (!motor || !motor.total) return vazio;
    const host = hostDe(url);
    if (!host) return vazio;
    const pag = excecoesDaPagina(motor, url);
    if (pag.elemhide) return vazio;
    const exc = excecoesCosmeticas(motor, host);
    const sels = new Set();
    if (!pag.specifichide) {
      for (const h of acimaDe(host)) for (const it of motor.cos.especificos.get(h) || []) if (dominiosPermitem(it.dom, host)) sels.add(it.sel);
      for (const [d, it] of motor.cos.entidades) if (hostCasa(host, d) && dominiosPermitem(it.dom, host)) sels.add(it.sel);
    }
    if (!pag.generichide) for (const it of motor.cos.genericosOutros) if (dominiosPermitem(it.dom, host)) sels.add(it.sel);
    for (const e of exc) sels.delete(e);
    return { seletores: [...sels], generico: !pag.generichide };
  }

  /** Seletores genéricos para as classes e ids vistos na página (chaves `.classe` e `#id`). */
  function cosmeticoGenerico(motor, url, chaves) {
    if (!motor || !motor.total) return [];
    const host = hostDe(url);
    const pag = excecoesDaPagina(motor, url);
    if (pag.generichide) return [];
    const exc = excecoesCosmeticas(motor, host);
    const sels = new Set();
    for (const k of chaves || []) {
      for (const it of motor.cos.genericosChave.get(k) || []) if (!exc.has(it.sel) && dominiosPermitem(it.dom, host)) sels.add(it.sel);
    }
    return [...sels];
  }

  /** Seletores → CSS, uma regra por seletor (um seletor inválido não derruba os outros). */
  function css(seletores) {
    return seletores.map((s) => `${s}\n{display:none!important}`).join('\n');
  }

  /** Metadados do cabeçalho da lista (`! Title:`, `! Expires: 4 days`): {titulo, expiraHoras}. */
  function cabecalho(texto) {
    const topo = String(texto || '').slice(0, 4000);
    const titulo = (/^!\s*Title:\s*(.+)$/im.exec(topo) || [])[1];
    const exp = /^!\s*Expires:\s*(\d+)\s*(day|days|hour|hours|h|d)?/im.exec(topo);
    let expiraHoras = null;
    if (exp) expiraHoras = Number(exp[1]) * (/^h/i.test(exp[2] || 'd') ? 1 : 24);
    return { titulo: titulo ? titulo.trim() : null, expiraHoras };
  }

  const api = {
    lerLinha, compilar, bloqueio, cosmeticoDoSite, cosmeticoGenerico, excecoesDaPagina, css, cabecalho,
    chaveDoSeletor, tokenDo, padraoParaRegex, hostCasa,
  };
  root.FRRFiltros = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
