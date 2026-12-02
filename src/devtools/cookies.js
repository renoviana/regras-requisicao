/*
 * Visão Cookies do painel Ferramentas e aba Cookies dos detalhes da requisição.
 *
 * Carregado depois de panel.js, cujos auxiliares usa ($, tabId, linhas, avisar, copiar, celula, preferências). O
 * painel do DevTools não tem a API cookies: tudo vai ao background pela mensagem `frr-cookies`, atendida por
 * FRRCookies.criarServico (src/common/cookies.js) no Firefox e no Chrome.
 */
'use strict';

const K = globalThis.FRRCookies;

let cookies = [];
let abaCookies = { url: '', host: '', https: true };
let cookieAberto = null; // cookie em edição; null com o formulário aberto = novo
let filtroCookies = '';
let recargaCookies = null;

const SAME_SITE_ROTULO = { lax: 'Lax', strict: 'Strict', no_restriction: 'None' };

async function pedirCookies(acao, dados) {
  try {
    const res = await browser.runtime.sendMessage(Object.assign({ type: 'frr-cookies', acao, tabId }, dados));
    return res || { ok: false, erro: 'Sem resposta do background.' };
  } catch (e) {
    return { ok: false, erro: String((e && e.message) || e) };
  }
}

// ---------- visões ----------
function mostrarVisao(nome) {
  for (const b of $('visoes').querySelectorAll('button')) b.classList.toggle('ativa', b.dataset.visao === nome);
  $('visao-requisicoes').hidden = nome !== 'requisicoes';
  $('visao-cookies').hidden = nome !== 'cookies';
  gravarPreferencia('visao', nome);
  fecharMenu();
  if (nome === 'cookies') return carregarCookies();
  return Promise.resolve();
}

$('visoes').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-visao]');
  if (b) mostrarVisao(b.dataset.visao);
});

/** O background avisa que algum cookie mudou: recarrega a lista se ela está à vista. */
function cookiesMudaram() {
  if ($('visao-cookies').hidden || recargaCookies) return;
  recargaCookies = setTimeout(() => {
    recargaCookies = null;
    carregarCookies();
  }, 300);
}

// ---------- lista ----------
function hostsDaLista() {
  const hosts = new Set();
  for (const l of linhas) {
    try {
      hosts.add(new URL(l.url).hostname);
    } catch (e) {
      /* URL inválida */
    }
  }
  return [...hosts];
}

async function carregarCookies() {
  const res = await pedirCookies('listar', { hosts: $('terceiros').checked ? hostsDaLista() : [] });
  if (res.ok) {
    cookies = res.cookies;
    abaCookies = { url: res.url || '', host: res.host || '', https: res.https !== false };
  } else {
    cookies = [];
    avisar(res.erro || 'Não consegui ler os cookies.');
  }
  $('vazioCookies').textContent = res.aviso || 'Nenhum cookie para este site.';
  // O cookie aberto pode ter mudado (ou sumido) por fora: o formulário fica como está, a lista se atualiza.
  renderCookies();
}

function expiraTexto(c) {
  if (c.session) return 'Sessão';
  return new Date(c.expirationDate * 1000).toLocaleString('pt-BR');
}

function selo(texto, classe, titulo) {
  const s = document.createElement('span');
  s.className = 'selo ' + classe;
  s.textContent = texto;
  if (titulo) s.title = titulo;
  return s;
}

function visiveisCookies() {
  return K.filtrar(cookies, filtroCookies);
}

function renderCookies() {
  const visiveis = visiveisCookies();
  const frag = document.createDocumentFragment();
  const aberto = cookieAberto ? K.chave(cookieAberto) : null;
  for (const c of visiveis) {
    const tr = document.createElement('tr');
    tr.dataset.chave = K.chave(c);
    if (c.terceiro) tr.classList.add('terceiro');
    if (tr.dataset.chave === aberto) tr.classList.add('sel');
    const flags = document.createElement('td');
    flags.className = 'k-flags';
    if (c.httpOnly) flags.append(selo('HttpOnly', 'flag'));
    if (c.secure) flags.append(selo('Secure', 'flag'));
    if (SAME_SITE_ROTULO[c.sameSite]) flags.append(selo(SAME_SITE_ROTULO[c.sameSite], 'flag', 'SameSite'));
    if (K.particionado(c)) flags.append(selo('Particionado', 'flag', `Partição de ${c.partitionKey.topLevelSite}`));
    if (c.terceiro) flags.append(selo('Terceiro', 'terceiro', 'De outro site que aparece na lista de requisições'));
    tr.append(
      celula(c.name, 'k-nome', c.name),
      celula(c.value, 'k-valor', c.value.length > 300 ? c.value.slice(0, 300) + '…' : c.value),
      celula(c.domain, 'k-dominio', c.domain),
      celula(c.path, 'k-path', c.path),
      celula(expiraTexto(c), 'k-expira'),
      celula(tamanho(c.name.length + c.value.length), 'k-tamanho'),
      flags,
    );
    frag.append(tr);
  }
  $('linhasCookies').replaceChildren(frag);
  $('vazioCookies').hidden = cookies.length > 0;
  $('contaCookies').textContent = filtroCookies ? `${visiveis.length} de ${cookies.length}` : `${cookies.length} cookies`;
}

$('filtroCookies').addEventListener('input', (e) => {
  filtroCookies = e.target.value;
  renderCookies();
});
$('terceiros').addEventListener('change', carregarCookies);
$('recarregarCookies').addEventListener('click', carregarCookies);
$('linhasCookies').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-chave]');
  if (!tr) return;
  const c = cookies.find((x) => K.chave(x) === tr.dataset.chave);
  if (c) abrirFormulario(c);
});

// ---------- confirmação no próprio painel (sem confirm()) ----------
function confirmar(botao, texto, acao) {
  if (botao.classList.contains('confirmar')) {
    clearTimeout(botao.timerConfirmar);
    botao.classList.remove('confirmar');
    botao.textContent = botao.dataset.rotulo;
    return acao();
  }
  botao.dataset.rotulo = botao.textContent;
  botao.textContent = texto;
  botao.classList.add('confirmar');
  botao.timerConfirmar = setTimeout(() => {
    botao.classList.remove('confirmar');
    botao.textContent = botao.dataset.rotulo;
  }, 4000);
  return undefined;
}

// ---------- formulário ----------
function paraDatetimeLocal(segundos) {
  const d = new Date(segundos * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function mostrarPainelLateral(qual) {
  $('formCookie').hidden = qual !== 'form';
  $('importarCaixa').hidden = qual !== 'importar';
  $('principalCookies').classList.toggle('com-detalhes', !!qual);
  if (!qual) {
    cookieAberto = null;
    renderCookies();
  }
}

function atualizarLegivel() {
  const l = K.legivel($('ckValor').value);
  $('ckLegivel').hidden = !l;
  $('ckLegivel').textContent = l || '';
}

function atualizarSessao() {
  $('ckExpira').disabled = $('ckSessao').checked;
}

/** Abre o formulário com o cookie (editar) ou, sem cookie, um novo com os campos de `inicial`. */
function abrirFormulario(c, inicial) {
  cookieAberto = c || null;
  const v = c || Object.assign({
    name: '', value: '', domain: abaCookies.host, hostOnly: true, path: '/', secure: abaCookies.https, httpOnly: false,
    sameSite: 'lax', session: true,
  }, inicial);
  $('tituloCookie').textContent = c ? `Editar ${c.name}` : 'Novo cookie';
  $('ckNome').value = v.name;
  $('ckValor').value = v.value;
  $('ckDominio').value = v.domain.replace(/^\./, '');
  $('ckHostOnly').checked = !!v.hostOnly;
  $('ckPath').value = v.path || '/';
  $('ckSessao').checked = !!v.session;
  $('ckExpira').value = v.session ? paraDatetimeLocal(Date.now() / 1000 + 7 * 86400) : paraDatetimeLocal(v.expirationDate);
  $('ckSameSite').value = K.normalizarSameSite(v.sameSite);
  $('ckSecure').checked = !!v.secure;
  $('ckHttpOnly').checked = !!v.httpOnly;
  const info = [];
  if (c && c.storeId) info.push(`Store ${c.storeId}`);
  if (c && K.particionado(c)) info.push(`partição de ${c.partitionKey.topLevelSite}`);
  $('ckInfo').textContent = info.join(' · ');
  $('ckErro').hidden = true;
  $('excluirCookie').hidden = !c;
  atualizarSessao();
  atualizarLegivel();
  mostrarPainelLateral('form');
  renderCookies();
  $('ckNome').focus();
}

function lerFormulario() {
  const base = cookieAberto || {};
  const c = {
    name: $('ckNome').value.trim(),
    value: $('ckValor').value,
    domain: $('ckDominio').value.trim(),
    hostOnly: $('ckHostOnly').checked,
    path: $('ckPath').value.trim() || '/',
    secure: $('ckSecure').checked,
    httpOnly: $('ckHttpOnly').checked,
    sameSite: $('ckSameSite').value,
    session: $('ckSessao').checked,
  };
  if (!c.session) c.expirationDate = Math.round(new Date($('ckExpira').value).getTime() / 1000);
  if (base.storeId) c.storeId = base.storeId;
  if (K.particionado(base)) c.partitionKey = base.partitionKey;
  if (base.firstPartyDomain) c.firstPartyDomain = base.firstPartyDomain;
  return c;
}

function mostrarErro(texto) {
  $('ckErro').textContent = texto;
  $('ckErro').hidden = !texto;
}

$('cookieForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = lerFormulario();
  const erro = K.validar(c);
  if (erro) return mostrarErro(erro);
  const res = await pedirCookies('gravar', { cookie: c, anterior: cookieAberto });
  if (!res.ok) return mostrarErro(res.erro);
  avisar(res.aviso || `Cookie ${res.cookie.name} salvo.`);
  await carregarCookies();
  const salvo = cookies.find((x) => K.mesmaIdentidade(x, res.cookie)) || res.cookie;
  return abrirFormulario(salvo);
});

$('excluirCookie').addEventListener('click', (e) => confirmar(e.currentTarget, 'Confirmar exclusão', async () => {
  if (!cookieAberto) return;
  const res = await pedirCookies('excluir', { cookies: [cookieAberto] });
  if (!res.ok) return mostrarErro(res.erro);
  avisar(`Cookie ${cookieAberto.name} excluído.`);
  mostrarPainelLateral(null);
  await carregarCookies();
}));

$('ckValor').addEventListener('input', atualizarLegivel);
$('ckSessao').addEventListener('change', atualizarSessao);
$('fecharCookie').addEventListener('click', () => mostrarPainelLateral(null));
$('novoCookie').addEventListener('click', () => abrirFormulario(null));

// ---------- excluir, exportar, importar ----------
$('excluirListados').addEventListener('click', (e) => {
  const lista = visiveisCookies();
  if (!lista.length) return avisar('Nenhum cookie listado.');
  return confirmar(e.currentTarget, `Excluir ${lista.length}?`, async () => {
    const res = await pedirCookies('excluir', { cookies: lista });
    avisar(res.ok ? `${res.excluidos} cookies excluídos.` : `Excluídos ${res.excluidos || 0}; erros: ${res.erro}`);
    mostrarPainelLateral(null);
    await carregarCookies();
  });
});

const EXPORTAR = { json: K.exportarJson, netscape: K.exportarNetscape, header: K.exportarHeader };
$('exportarCookies').addEventListener('click', async (e) => {
  const lista = visiveisCookies();
  if (!lista.length) return avisar('Nenhum cookie listado.');
  await copiar(EXPORTAR[$('formatoExportar').value](lista), e.currentTarget);
  return avisar(`${lista.length} cookies copiados. Eles abrem sessões de login: cuidado onde colar.`);
});
$('formatoExportar').value = lerPreferencia('formatoCookies', 'json');
$('formatoExportar').addEventListener('change', (e) => gravarPreferencia('formatoCookies', e.target.value));

$('importarCookies').addEventListener('click', () => {
  cookieAberto = null;
  $('resultadoImportar').replaceChildren();
  mostrarPainelLateral('importar');
  $('textoImportar').focus();
});
$('fecharImportar').addEventListener('click', () => mostrarPainelLateral(null));
$('confirmarImportar').addEventListener('click', async () => {
  const res = await pedirCookies('importar', { texto: $('textoImportar').value });
  const lista = $('resultadoImportar');
  lista.replaceChildren();
  if (!res.ok) {
    const li = document.createElement('li');
    li.className = 'falhou';
    li.textContent = res.erro;
    lista.append(li);
    return;
  }
  for (const r of res.resultados) {
    const li = document.createElement('li');
    li.className = r.ok ? 'ok' : 'falhou';
    li.textContent = r.ok ? `✓ ${r.name} (${r.domain})` : `✕ ${r.name}: ${r.erro}`;
    lista.append(li);
  }
  const gravados = res.resultados.filter((r) => r.ok).length;
  avisar(`${gravados} de ${res.resultados.length} cookies importados.`);
  await carregarCookies();
});

// ---------- aba Cookies dos detalhes da requisição ----------
function headersDe(lista, nome) {
  return (lista || []).filter((h) => String(h.name).toLowerCase() === nome).map((h) => String(h.value));
}

function cookiesDaRequisicao(linha) {
  const req = (linha.entry && linha.entry.request) || {};
  const res = (linha.entry && linha.entry.response) || {};
  const enviados = req.cookies && req.cookies.length
    ? req.cookies.map((c) => ({ name: c.name, value: c.value }))
    : headersDe(req.headers, 'cookie').flatMap(K.lerHeaderCookie);
  // O HAR do Firefox junta vários Set-Cookie num header só, separados por quebra de linha.
  let recebidos = headersDe(res.headers, 'set-cookie').flatMap((v) => v.split('\n')).map(K.lerSetCookie).filter(Boolean);
  if (!recebidos.length && res.cookies) {
    recebidos = res.cookies.map((c) => ({
      name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, atributos: '',
    }));
  }
  return { enviados, recebidos };
}

function tabelaCookies(lista, comAtributos, url) {
  const t = document.createElement('table');
  const corpo = document.createElement('tbody');
  for (const c of lista) {
    const tr = document.createElement('tr');
    tr.append(celula(c.name, 'k-nome', c.name), celula(c.value, 'k-valor', c.value));
    if (comAtributos) tr.append(celula(c.atributos || '', 'attr', c.atributos));
    const td = document.createElement('td');
    td.style.width = '70px';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Editar';
    b.addEventListener('click', () => editarCookieDaRequisicao(c, url));
    td.append(b);
    tr.append(td);
    corpo.append(tr);
  }
  t.append(corpo);
  return t;
}

function renderCookiesRequisicao(linha) {
  const caixa = $('cookiesRequisicao');
  const { enviados, recebidos } = cookiesDaRequisicao(linha);
  const partes = [];
  const titulo = (texto) => {
    const h = document.createElement('h3');
    h.textContent = texto;
    return h;
  };
  partes.push(titulo(`Enviados (${enviados.length})`));
  if (enviados.length) partes.push(tabelaCookies(enviados, false, linha.url));
  partes.push(titulo(`Recebidos pela resposta, Set-Cookie (${recebidos.length})`));
  if (recebidos.length) partes.push(tabelaCookies(recebidos, true, linha.url));
  if (!enviados.length && !recebidos.length) {
    const p = document.createElement('p');
    p.className = 'vazio';
    p.textContent = linha.bloqueada ? 'Requisição bloqueada: não houve cookies.' : 'Esta requisição não enviou nem recebeu cookies.';
    partes.push(p);
  }
  caixa.replaceChildren(...partes);
}

/** Vai à visão Cookies filtrada pelo nome e abre o cookie que vale para a URL (ou um novo, já preenchido). */
async function editarCookieDaRequisicao(c, url) {
  await mostrarVisao('cookies');
  if (!cookies.some((x) => x.name === c.name) && !$('terceiros').checked) {
    $('terceiros').checked = true; // cookie de outro site (iframe, API em outro domínio)
    await carregarCookies();
  }
  filtroCookies = c.name;
  $('filtroCookies').value = c.name;
  const mesmoNome = cookies.filter((x) => x.name === c.name);
  const achado = mesmoNome.find((x) => K.valeParaUrl(x, url)) || mesmoNome[0];
  if (achado) return abrirFormulario(achado);
  let host = abaCookies.host;
  try {
    host = new URL(url).hostname;
  } catch (e) {
    /* fica o host da aba */
  }
  return abrirFormulario(null, {
    name: c.name, value: c.value, domain: c.domain || host, hostOnly: !c.domain, path: c.path || '/',
    secure: c.secure != null ? !!c.secure : url.startsWith('https:'), httpOnly: !!c.httpOnly,
    sameSite: c.sameSite || 'lax',
  });
}

mostrarVisao(lerPreferencia('visao', 'requisicoes'));
