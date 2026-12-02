/*
 * Painel "Ferramentas" do DevTools (Firefox e Chrome): requisições e, em src/devtools/cookies.js, cookies.
 *
 * - Lista as requisições da aba inspecionada (devtools.network.onRequestFinished), como a aba Network: limpa ao
 *   navegar, a não ser com "Preservar ao navegar".
 * - Marca em cada requisição as regras que agiram nela, avisadas pelo background por uma porta. Requisição bloqueada
 *   não chega ao HAR do DevTools: ela entra na lista só por esse aviso.
 * - Botão direito numa requisição: bloquear a URL ou o domínio (cria a regra na hora) ou abrir no editor uma regra
 *   já montada a partir dela (redirecionar, editar resposta com o corpo que veio, headers, corpo, atrasar).
 */
'use strict';

const { newRule } = globalThis.FRRTypes;
const Conv = globalThis.FRRConverters;

const LIMITE_LINHAS = 2000;
// Aviso de regra que chega antes de a requisição terminar fica esperando a linha por este tempo.
const ESPERA_AVISO_MS = 60000;
const METODOS_COM_CORPO = ['POST', 'PUT', 'PATCH', 'DELETE'];

const tabId = browser.devtools.inspectedWindow.tabId;
let linhas = [];
let proximoId = 1;
let avisosPendentes = []; // {url, regras, quando}
let selecionada = null;
let filtro = '';
let filtroTipo = '';
let agendado = false;

// Preferências do painel (linguagem do código, modo da resposta, largura da lista) ficam neste navegador.
function lerPreferencia(chave, padrao) {
  try {
    const v = localStorage.getItem('frr.painel.' + chave);
    return v == null ? padrao : v;
  } catch (e) {
    return padrao;
  }
}
function gravarPreferencia(chave, valor) {
  try {
    localStorage.setItem('frr.painel.' + chave, valor);
  } catch (e) {
    /* sem armazenamento: só não lembra */
  }
}

const $ = (id) => document.getElementById(id);

// ---------- tema do DevTools ----------
function aplicarTema(nome) {
  document.documentElement.dataset.tema = nome === 'dark' ? 'dark' : 'light';
}
aplicarTema(browser.devtools.panels.themeName);
if (browser.devtools.panels.onThemeChanged) browser.devtools.panels.onThemeChanged.addListener(aplicarTema);

// ---------- dados ----------
function tipoCurto(mime, url) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('json')) return 'json';
  if (m.includes('html')) return 'html';
  if (m.includes('javascript') || m.includes('ecmascript')) return 'js';
  if (m.includes('css')) return 'css';
  if (m.startsWith('image/')) return 'img';
  if (m.startsWith('font/') || m.includes('woff')) return 'fonte';
  if (m.includes('xml')) return 'xml';
  if (m.startsWith('text/')) return 'texto';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'mídia';
  try {
    const ext = new URL(url).pathname.split('.').pop();
    return ext && ext.length <= 5 ? ext : (m.split('/')[1] || '');
  } catch (e) {
    return '';
  }
}

function tamanho(bytes) {
  if (bytes == null || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function juntarRegras(lista, novas) {
  for (const r of novas || []) if (!lista.some((x) => x.id === r.id)) lista.push(r);
}

function consumirAvisos(url) {
  const agora = Date.now();
  const regras = [];
  avisosPendentes = avisosPendentes.filter((a) => {
    if (agora - a.quando > ESPERA_AVISO_MS) return false;
    if (a.url !== url) return true;
    juntarRegras(regras, a.regras);
    return false;
  });
  return regras;
}

function adicionar(linha) {
  linha.id = proximoId++;
  linha.criada = Date.now();
  linhas.push(linha);
  if (linhas.length > LIMITE_LINHAS) linhas = linhas.slice(-LIMITE_LINHAS);
  agendarRender();
}

browser.devtools.network.onRequestFinished.addListener((entry) => {
  const req = entry.request || {};
  const res = entry.response || {};
  const content = res.content || {};
  adicionar({
    metodo: req.method || 'GET',
    url: req.url,
    status: res.status ? String(res.status) : '',
    mime: content.mimeType || '',
    tipo: tipoCurto(content.mimeType, req.url),
    tamanho: content.size != null ? content.size : res.bodySize,
    tempo: entry.time,
    corpoEnviado: req.postData && req.postData.text,
    tipoRecurso: Conv.getResourceType(entry),
    entry,
    regras: consumirAvisos(req.url),
  });
});

browser.devtools.network.onNavigated.addListener(() => {
  if ($('preservar').checked) return;
  limpar();
});

// Avisos do background: regras que agiram nesta aba. No Chrome o service worker dorme quando fica parado e a porta
// cai; o painel reconecta, o que o acorda de novo.
function conectar() {
  const porta = browser.runtime.connect({ name: 'frr-devtools' });
  porta.postMessage({ type: 'inspecionar', tabId });
  porta.onMessage.addListener(receberAviso);
  if (porta.onDisconnect) porta.onDisconnect.addListener(() => setTimeout(conectar, 500));
}
conectar();

function receberAviso(msg) {
  if (msg && msg.type === 'cookies-mudaram') {
    cookiesMudaram(); // src/devtools/cookies.js
    return;
  }
  if (!msg || msg.type !== 'regra-agiu') return;
  if (msg.bloqueada) {
    adicionar({
      metodo: msg.method || '', url: msg.url, status: 'bloqueada', tipo: msg.tipo || '', mime: '', bloqueada: true,
      tipoRecurso: Conv.getResourceType(null, msg.tipo),
      // Sem HAR (a requisição nunca saiu): o código sai só com o método e a URL.
      entry: { request: { method: msg.method || 'GET', url: msg.url, headers: [] }, response: { status: 0, content: {} } },
      regras: msg.regras.slice(),
    });
    return;
  }
  // Linha já na lista (aviso tardio, como headers da resposta de um recurso em cache): marca direto.
  const existente = [...linhas].reverse().find((l) => l.url === msg.url && !l.bloqueada && Date.now() - l.criada < 5000);
  if (existente) {
    juntarRegras(existente.regras, msg.regras);
    agendarRender();
    return;
  }
  avisosPendentes.push({ url: msg.url, regras: msg.regras, quando: Date.now() });
}

// ---------- tela ----------
function limpar() {
  linhas = [];
  avisosPendentes = [];
  selecionada = null;
  fecharMenu();
  fecharDetalhes();
  agendarRender();
}

function agendarRender() {
  if (agendado) return;
  agendado = true;
  requestAnimationFrame(() => {
    agendado = false;
    render();
  });
}

function celula(texto, classe, titulo) {
  const td = document.createElement('td');
  if (classe) td.className = classe;
  td.textContent = texto == null ? '' : String(texto);
  if (titulo) td.title = titulo;
  return td;
}

function render() {
  const corpo = $('linhas');
  const visiveis = linhas.filter((l) => (!filtro || l.url.toLowerCase().includes(filtro)) && (!filtroTipo || l.tipoRecurso === filtroTipo));
  const frag = document.createDocumentFragment();
  for (const l of visiveis) {
    const tr = document.createElement('tr');
    tr.dataset.id = l.id;
    if (l.bloqueada) tr.classList.add('bloqueada');
    if (selecionada === l.id) tr.classList.add('sel');
    tr.append(
      celula(l.metodo, 'c-metodo'),
      celula(l.status, 'c-status'),
      celula(l.tipo, 'c-tipo'),
      celula(l.url, 'c-url', l.url),
    );
    const regras = document.createElement('td');
    regras.className = 'c-regras';
    for (const r of l.regras) {
      const selo = document.createElement('span');
      selo.className = 'selo ' + r.type + (r.prevista ? ' prevista' : '');
      selo.textContent = r.name;
      if (r.prevista) selo.title = 'Prevista: o Chrome não confirma qual regra agiu, só os bloqueios';
      if (r.filtro) selo.title = `Bloqueada pelo bloqueador (listas de filtros): ${r.name}`;
      regras.append(selo);
    }
    regras.title = l.regras.map((r) => r.name).join(', ');
    tr.append(regras, celula(tamanho(l.tamanho), 'c-tamanho'), celula(l.tempo != null ? `${Math.round(l.tempo)} ms` : '', 'c-tempo'));
    frag.append(tr);
  }
  corpo.replaceChildren(frag);
  $('vazio').hidden = linhas.length > 0;
  $('conta').textContent = filtro || filtroTipo ? `${visiveis.length} de ${linhas.length}` : `${linhas.length} requisições`;
}

$('filtro').addEventListener('input', (e) => {
  filtro = e.target.value.trim().toLowerCase();
  agendarRender();
});
$('limpar').addEventListener('click', limpar);

// ---------- criar regras ----------
function nomeCurto(url) {
  try {
    const u = new URL(url);
    const texto = u.host + u.pathname;
    return texto.length > 60 ? texto.slice(0, 57) + '…' : texto;
  } catch (e) {
    return url.slice(0, 60);
  }
}

/** Condições que casam esta URL com qualquer query string (a URL sem query, ou ela seguida de "?…"). */
function condicoesDaUrl(url) {
  const u = new URL(url);
  const base = u.origin + u.pathname;
  return [
    { scope: 'request', key: 'url', operator: 'equals', value: base },
    { scope: 'request', key: 'url', operator: 'wildcard', value: base + '?*' },
  ];
}

function regraPara(tipo, linha, extra) {
  const r = newRule(tipo);
  r.conditions = condicoesDaUrl(linha.url);
  r.match = 'any';
  r.filters = { resourceTypes: [], methods: [] };
  return Object.assign(r, extra);
}

function avisar(texto) {
  const aviso = $('aviso');
  aviso.textContent = texto;
  aviso.hidden = false;
  clearTimeout(avisar.timer);
  avisar.timer = setTimeout(() => { aviso.hidden = true; }, 3500);
}

async function criar(rule) {
  const res = await browser.runtime.sendMessage({ type: 'frr-criar-regra', rule });
  if (res && res.ok) avisar(`Regra criada: ${rule.name}`);
  else avisar('Não consegui criar a regra.');
}

async function abrirNoEditor(rule) {
  const res = await browser.runtime.sendMessage({ type: 'frr-abrir-rascunho', rule });
  if (res && res.ok) avisar('Regra aberta no editor: revise e salve.');
  else avisar('Não consegui abrir o editor.');
}

/**
 * [conteúdo, codificação] de uma entrada do HAR. No Firefox o getContent devolve uma Promise com o par; no Chrome ele
 * só chama o callback (content, encoding).
 */
function lerConteudo(entry) {
  return new Promise((resolve, reject) => {
    const r = entry.getContent((content, encoding) => resolve([content, encoding]));
    if (r && typeof r.then === 'function') r.then((v) => resolve(Array.isArray(v) ? v : [v]), reject);
  });
}

/** Corpo da resposta como texto, com JSON formatado. */
async function corpoDaResposta(linha) {
  if (!linha.entry || !linha.entry.getContent) return '';
  let content;
  try {
    [content] = await lerConteudo(linha.entry);
  } catch (e) {
    return '';
  }
  content = content == null ? '' : String(content);
  if (/json/i.test(linha.mime)) {
    try {
      return JSON.stringify(JSON.parse(content), null, 2);
    } catch (e) {
      /* não era JSON de verdade */
    }
  }
  return content;
}

const ACOES = [
  {
    rotulo: 'Bloquear esta URL',
    fazer: (l) => criar(regraPara('cancel', l, { name: `Bloquear ${nomeCurto(l.url)}` })),
  },
  {
    rotulo: 'Bloquear o domínio',
    fazer: (l) => {
      const host = new URL(l.url).host;
      return criar(Object.assign(regraPara('cancel', l, { name: `Bloquear ${host}` }), {
        conditions: [{ scope: 'request', key: 'host', operator: 'equals', value: host }],
      }));
    },
  },
  null,
  {
    rotulo: 'Editar resposta…',
    so: (l) => !l.bloqueada,
    fazer: async (l) => abrirNoEditor(regraPara('response', l, {
      name: `Resposta de ${nomeCurto(l.url)}`,
      mod: { mode: 'replace', value: await corpoDaResposta(l), contentType: l.mime || '' },
    })),
  },
  {
    rotulo: 'Redirecionar…',
    fazer: (l) => abrirNoEditor(regraPara('redirect', l, { name: `Redirecionar ${nomeCurto(l.url)}`, destination: l.url })),
  },
  {
    rotulo: 'Modificar headers…',
    fazer: (l) => abrirNoEditor(regraPara('headers', l, {
      name: `Headers de ${nomeCurto(l.url)}`, request: [{ action: 'set', name: '', value: '' }], response: [],
    })),
  },
  {
    rotulo: 'Editar corpo da requisição…',
    so: (l) => METODOS_COM_CORPO.includes(String(l.metodo).toUpperCase()),
    fazer: (l) => abrirNoEditor(Object.assign(regraPara('requestBody', l, {
      name: `Corpo de ${nomeCurto(l.url)}`, mod: { mode: 'replace', value: l.corpoEnviado || '' },
    }), { filters: { resourceTypes: [], methods: [String(l.metodo).toUpperCase()] } })),
  },
  {
    rotulo: 'Atrasar…',
    fazer: (l) => abrirNoEditor(regraPara('delay', l, { name: `Atrasar ${nomeCurto(l.url)}`, delayMs: 2000 })),
  },
  null,
  {
    rotulo: 'Ver cookies desta requisição',
    fazer: (l) => {
      selecionada = l.id;
      agendarRender();
      mostrarDetalhes(l);
      mostrarAba('cookies');
    },
  },
  {
    rotulo: 'Copiar URL',
    fazer: async (l) => {
      await navigator.clipboard.writeText(l.url);
      avisar('URL copiada.');
    },
  },
];

// ---------- menu de contexto ----------
function fecharMenu() {
  $('menu').hidden = true;
}

function abrirMenu(linha, x, y) {
  const menu = $('menu');
  menu.replaceChildren();
  const titulo = document.createElement('div');
  titulo.className = 'titulo';
  titulo.textContent = linha.url;
  menu.append(titulo);
  for (const acao of ACOES) {
    if (!acao) {
      const sep = document.createElement('div');
      sep.className = 'sep';
      menu.append(sep);
      continue;
    }
    if (acao.so && !acao.so(linha)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = acao.rotulo;
    b.addEventListener('click', () => {
      fecharMenu();
      Promise.resolve(acao.fazer(linha)).catch((e) => avisar(`Erro: ${e.message || e}`));
    });
    menu.append(b);
  }
  menu.hidden = false;
  // Mantém o menu dentro do painel.
  const { innerWidth: w, innerHeight: h } = window;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, w - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, h - r.height - 4))}px`;
  const primeiro = menu.querySelector('button');
  if (primeiro) primeiro.focus();
}

function linhaDoEvento(e) {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return null;
  return linhas.find((l) => l.id === Number(tr.dataset.id)) || null;
}

$('linhas').addEventListener('click', (e) => {
  const l = linhaDoEvento(e);
  if (!l) return;
  selecionada = l.id;
  agendarRender();
  mostrarDetalhes(l);
});

$('linhas').addEventListener('contextmenu', (e) => {
  const l = linhaDoEvento(e);
  if (!l) return;
  e.preventDefault();
  selecionada = l.id;
  agendarRender();
  abrirMenu(l, e.clientX, e.clientY);
});

document.addEventListener('click', (e) => {
  if (!$('menu').hidden && !$('menu').contains(e.target)) fecharMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') fecharMenu();
  if ($('menu').hidden || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const botoes = [...$('menu').querySelectorAll('button')];
  const i = botoes.indexOf(document.activeElement);
  const j = e.key === 'ArrowDown' ? (i + 1) % botoes.length : (i - 1 + botoes.length) % botoes.length;
  botoes[j].focus();
});
window.addEventListener('blur', fecharMenu);

$('tipos').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tipo]');
  if (!b) return;
  filtroTipo = b.dataset.tipo;
  for (const x of $('tipos').querySelectorAll('button')) x.classList.toggle('ativo', x === b);
  agendarRender();
});

// ---------- detalhes: código (do request2code) e resposta ----------
let linhaDetalhe = null;
let linguagem = lerPreferencia('linguagem', 'python');
if (!Conv.converters[linguagem]) linguagem = 'python';
let modoResposta = lerPreferencia('modo', 'formatado');
let respostaTexto = '';
let respostaJson; // undefined = não é JSON

for (const [chave, c] of Object.entries(Conv.converters)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.linguagem = chave;
  b.textContent = c.label;
  $('linguagens').append(b);
}

function marcarAtivo(caixa, atributo, valor) {
  for (const b of caixa.querySelectorAll('button')) b.classList.toggle('ativo', b.dataset[atributo] === valor);
}

function mostrarAba(nome) {
  for (const b of document.querySelectorAll('.abas [data-aba]')) b.classList.toggle('ativa', b.dataset.aba === nome);
  $('aba-codigo').hidden = nome !== 'codigo';
  $('aba-resposta').hidden = nome !== 'resposta';
  $('aba-cookies').hidden = nome !== 'cookies';
  if (nome === 'cookies' && linhaDetalhe) renderCookiesRequisicao(linhaDetalhe);
}

function mostrarDetalhes(linha) {
  linhaDetalhe = linha;
  $('detalhes').hidden = false;
  $('divisor').hidden = false;
  $('principal').classList.add('com-detalhes');
  const largura = Number(lerPreferencia('largura', 0));
  if (largura) $('lista').style.width = `${largura}px`;
  $('urlDetalhe').textContent = linha.url;
  $('urlDetalhe').title = linha.url;
  renderCodigo();
  carregarResposta(linha);
  if (!$('aba-cookies').hidden) renderCookiesRequisicao(linha);
}

function fecharDetalhes() {
  linhaDetalhe = null;
  $('detalhes').hidden = true;
  $('divisor').hidden = true;
  $('principal').classList.remove('com-detalhes');
  $('lista').style.width = '';
}

function renderCodigo() {
  marcarAtivo($('linguagens'), 'linguagem', linguagem);
  if (!linhaDetalhe) return;
  const { convert, highlight } = Conv.converters[linguagem];
  const codigo = convert(linhaDetalhe.entry);
  $('codigo').dataset.cru = codigo;
  // O realce devolve HTML com tudo escapado; vira nós pelo DOMParser, sem innerHTML.
  const doc = new DOMParser().parseFromString(`<pre>${highlight(codigo)}</pre>`, 'text/html');
  $('codigo').replaceChildren(...doc.body.firstChild.childNodes);
}

function classeStatus(status) {
  const n = Number(status);
  if (n >= 200 && n < 300) return 'ok';
  if (n >= 300 && n < 400) return 'redir';
  return 'erro';
}

async function carregarResposta(linha) {
  const status = $('statusResposta');
  status.replaceChildren();
  const selo = document.createElement('span');
  selo.className = 'status-selo ' + (linha.bloqueada ? 'erro' : classeStatus(linha.status));
  selo.textContent = linha.status || '—';
  status.append(selo);
  if (linha.mime) {
    const mime = document.createElement('span');
    mime.className = 'mime';
    mime.textContent = linha.mime;
    status.append(mime);
  }
  respostaJson = undefined;
  if (linha.bloqueada) {
    respostaTexto = `(bloqueada pela regra ${linha.regras.map((r) => r.name).join(', ')}: não houve resposta)`;
    aplicarModo();
    return;
  }
  respostaTexto = 'Carregando…';
  aplicarModo();
  let texto = '';
  try {
    let codificacao;
    [texto, codificacao] = await lerConteudo(linha.entry);
    if (codificacao === 'base64' && texto) texto = atob(texto);
  } catch (e) {
    texto = '';
  }
  if (linhaDetalhe !== linha) return; // trocou de requisição enquanto carregava
  respostaTexto = texto == null || texto === '' ? '(sem conteúdo)' : String(texto);
  if (texto && (/json/i.test(linha.mime) || /^\s*[[{]/.test(texto))) {
    try {
      respostaJson = JSON.parse(texto);
    } catch (e) {
      respostaJson = undefined;
    }
  }
  aplicarModo();
}

function noDaArvore(valor, chave) {
  const linha = document.createElement('div');
  const prefixo = [];
  if (chave !== null) {
    const k = document.createElement('span');
    k.className = 'jt-key';
    k.textContent = JSON.stringify(String(chave));
    prefixo.push(k, document.createTextNode(': '));
  }
  if (valor === null || typeof valor !== 'object') {
    const v = document.createElement('span');
    v.className = valor === null ? 'jt-null' : typeof valor === 'boolean' ? 'jt-bool' : typeof valor === 'number' ? 'jt-num' : 'jt-str';
    v.textContent = typeof valor === 'string' ? JSON.stringify(valor) : String(valor);
    linha.append(...prefixo, v);
    return linha;
  }
  const lista = Array.isArray(valor);
  const itens = lista ? valor.map((v, i) => [i, v]) : Object.entries(valor);
  const [abre, fecha] = lista ? ['[', ']'] : ['{', '}'];
  if (!itens.length) {
    linha.append(...prefixo, document.createTextNode(abre + fecha));
    return linha;
  }
  const seta = document.createElement('span');
  seta.className = 'jt-toggle';
  seta.textContent = '▾';
  const resumo = document.createElement('span');
  resumo.className = 'jt-summary';
  resumo.textContent = `${itens.length} ${lista ? 'itens' : 'chaves'}`;
  resumo.hidden = true;
  const filhos = document.createElement('div');
  filhos.className = 'jt-children';
  for (const [k, v] of itens) filhos.append(noDaArvore(v, lista ? null : k));
  const fim = document.createElement('div');
  fim.textContent = fecha;
  seta.addEventListener('click', () => {
    const abrir = filhos.hidden;
    filhos.hidden = !abrir;
    fim.hidden = !abrir;
    resumo.hidden = abrir;
    seta.textContent = abrir ? '▾' : '▸';
  });
  const cabeca = document.createElement('div');
  cabeca.append(seta, ...prefixo, document.createTextNode(abre), resumo);
  linha.append(cabeca, filhos, fim);
  return linha;
}

function aplicarModo() {
  marcarAtivo($('modos'), 'modo', modoResposta);
  const texto = $('respostaTexto');
  const arvore = $('respostaArvore');
  if (modoResposta === 'arvore') {
    texto.hidden = true;
    arvore.hidden = false;
    if (respostaJson !== undefined) arvore.replaceChildren(noDaArvore(respostaJson, null));
    else arvore.textContent = '(não é JSON: use Formatado ou Raw)';
    return;
  }
  arvore.hidden = true;
  texto.hidden = false;
  texto.textContent = modoResposta === 'formatado' && respostaJson !== undefined ? JSON.stringify(respostaJson, null, 2) : respostaTexto;
}

async function copiar(texto, botao) {
  if (!texto) return;
  await navigator.clipboard.writeText(texto);
  const antes = botao.textContent;
  botao.textContent = '✓ Copiado';
  setTimeout(() => { botao.textContent = antes; }, 1500);
}

document.querySelector('.abas').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-aba]');
  if (b) mostrarAba(b.dataset.aba);
});
$('fecharDetalhes').addEventListener('click', () => {
  fecharDetalhes();
  selecionada = null;
  agendarRender();
});
$('linguagens').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-linguagem]');
  if (!b) return;
  linguagem = b.dataset.linguagem;
  gravarPreferencia('linguagem', linguagem);
  renderCodigo();
});
$('modos').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-modo]');
  if (!b) return;
  modoResposta = b.dataset.modo;
  gravarPreferencia('modo', modoResposta);
  aplicarModo();
});
$('copiarCodigo').addEventListener('click', (e) => copiar($('codigo').dataset.cru, e.currentTarget));
$('copiarResposta').addEventListener('click', (e) => copiar(
  modoResposta !== 'raw' && respostaJson !== undefined ? JSON.stringify(respostaJson, null, 2) : respostaTexto, e.currentTarget,
));

// Divisor entre a lista e os detalhes.
$('divisor').addEventListener('mousedown', (e) => {
  e.preventDefault();
  $('divisor').classList.add('arrastando');
  const caixa = $('principal').getBoundingClientRect();
  const mover = (ev) => {
    const largura = Math.max(160, Math.min(ev.clientX - caixa.left, caixa.width - 220));
    $('lista').style.width = `${largura}px`;
  };
  const soltar = () => {
    $('divisor').classList.remove('arrastando');
    gravarPreferencia('largura', parseInt($('lista').style.width, 10) || 0);
    window.removeEventListener('mousemove', mover);
    window.removeEventListener('mouseup', soltar);
  };
  window.addEventListener('mousemove', mover);
  window.addEventListener('mouseup', soltar);
});

// No Firefox, o filtro da aba Rede também filtra o que o devtools.network entrega às extensões, e a extensão não tem
// como ler esse filtro: a dica aparece junto da lista vazia.
$('dicaFiltroFirefox').hidden = location.protocol !== 'moz-extension:';

render();
