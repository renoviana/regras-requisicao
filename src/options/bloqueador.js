'use strict';
/*
 * Seção "Bloqueador" das opções (listas de filtros, só Firefox; o background é o src/background/bloqueador.js).
 * Carregado depois do options.js: usa o h() e o PLATFORM de lá. Só escreve `bloqueador` no storage; o estado das
 * listas (`bloqueadorEstado`) é do background.
 */
(() => {
  const L = globalThis.FRRListas;
  if (PLATFORM || !L) return; // Chrome: o bloqueador não existe lá (decisão registrada no CLAUDE.md)

  const $ = (id) => document.getElementById(id);
  let config = null;
  let estado = { listas: {} };

  const mil = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : String(n || 0));
  const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');

  async function ler() {
    const s = await browser.storage.local.get({ bloqueador: null, bloqueadorEstado: { listas: {} } });
    config = s.bloqueador || L.configInicial();
    estado = s.bloqueadorEstado || { listas: {} };
  }

  async function salvar(mudar) {
    config = Object.assign({}, config, mudar);
    await browser.storage.local.set({ bloqueador: config });
    render();
  }

  function linhaResumo() {
    if (!config.ligado) return 'Desligado';
    const ativas = config.listas.filter((l) => l.ativa).length;
    return `${mil(estado.total || 0)} filtros, ${ativas} lista(s)`;
  }

  function motivos(e) {
    return Object.entries(e.motivos || {}).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m}: ${n}`).join('\n');
  }

  function linhaLista(l) {
    const e = estado.listas[l.id] || {};
    const info = [];
    if (e.usados != null && l.ativa) info.push(`${mil(e.usados)} filtros`);
    if (e.ignorados && l.ativa) info.push(`${mil(e.ignorados)} ignorados`);
    info.push(`atualizada: ${quando(e.atualizadaEm)}`);
    return h('li', { class: 'bloq-lista' },
      h('label', {},
        h('input', {
          type: 'checkbox', checked: !!l.ativa, 'aria-label': l.nome,
          onchange: (ev) => salvar({ listas: config.listas.map((x) => (x.id === l.id ? Object.assign({}, x, { ativa: ev.target.checked }) : x)) }),
        }),
        h('span', {}, h('b', {}, e.titulo && l.propria ? e.titulo : l.nome),
          h('span', { class: 'muted', title: motivos(e) || null }, info.join(' · ')),
          e.erro ? h('span', { class: 'erro' }, `Erro na última atualização: ${e.erro}`) : null)),
      h('span', { class: 'bloq-acoes' },
        h('button', { title: 'Baixar de novo', disabled: !config.ligado || !l.ativa, onclick: (ev) => atualizar(ev.target, l.id) }, 'Atualizar'),
        l.propria ? h('button', {
          'aria-label': `Excluir ${l.nome}`,
          onclick: () => {
            browser.storage.local.remove('lista:' + l.id);
            salvar({ listas: config.listas.filter((x) => x.id !== l.id) });
          },
        }, 'Excluir') : null));
  }

  async function atualizar(botao, id) {
    botao.disabled = true;
    const antes = botao.textContent;
    botao.textContent = 'Atualizando…';
    try {
      await browser.runtime.sendMessage({ type: 'frr-bloqueador', acao: 'atualizar', id });
    } finally {
      botao.textContent = antes;
      botao.disabled = false;
      await ler();
      render();
    }
  }

  function adicionar() {
    const input = $('bloqNovaUrl');
    const erro = $('bloqNovaErro');
    let u;
    try {
      u = new URL(input.value.trim());
      if (!/^https?:$/.test(u.protocol)) throw new Error();
    } catch (e) {
      erro.textContent = 'Informe o endereço (http ou https) de uma lista de filtros.';
      erro.hidden = false;
      return;
    }
    if (config.listas.some((l) => l.url === u.href)) {
      erro.textContent = 'Essa lista já está aqui.';
      erro.hidden = false;
      return;
    }
    erro.hidden = true;
    input.value = '';
    const nome = decodeURIComponent(u.pathname.split('/').pop() || u.hostname);
    salvar({ listas: config.listas.concat([{ id: 'propria-' + Date.now().toString(36), nome, url: u.href, ativa: true, propria: true }]) });
  }

  function render() {
    if (!config) return;
    $('bloqDot').className = 'sync-dot ' + (config.ligado ? 'ok' : '');
    $('bloqLine').textContent = linhaResumo();
    $('bloqLigado').checked = !!config.ligado;
    const meus = estado.listas.meus || {};
    $('bloqResumo').textContent = config.ligado
      ? `${mil(estado.total || 0)} filtros em uso${estado.compiladoEm ? `, compilados em ${quando(estado.compiladoEm)}${estado.ms != null ? ` (${estado.ms} ms)` : ''}` : ''}.`
      : 'Desligado. Ligue para bloquear anúncios e rastreadores com as listas marcadas abaixo.';
    $('bloqListas').replaceChildren(...config.listas.map(linhaLista));
    if (document.activeElement !== $('bloqMeus')) $('bloqMeus').value = config.meusFiltros || '';
    if (document.activeElement !== $('bloqSites')) $('bloqSites').value = (config.sitesLiberados || []).join('\n');
    $('bloqMeusInfo').textContent = config.meusFiltros && config.meusFiltros.trim() && meus.usados != null
      ? `${meus.usados} em uso${meus.ignorados ? `, ${meus.ignorados} ignorados (${Object.keys(meus.motivos || {}).join(', ')})` : ''}.` : '';
  }

  function salvarTextos() {
    const sites = [...new Set($('bloqSites').value.split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '').replace(/^\*\./, ''))
      .filter(Boolean))];
    salvar({ meusFiltros: $('bloqMeus').value, sitesLiberados: sites });
    $('bloqSalvo').hidden = false;
    setTimeout(() => { $('bloqSalvo').hidden = true; }, 1500);
  }

  async function iniciar() {
    await ler();
    const modal = $('bloqModal');
    $('bloqOpen').hidden = false;
    $('bloqOpen').addEventListener('click', () => { modal.hidden = false; });
    $('bloqClose').addEventListener('click', () => { modal.hidden = true; });
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.hidden = true; });
    $('bloqLigado').addEventListener('change', (e) => salvar({ ligado: e.target.checked }));
    $('bloqAtualizarTodas').addEventListener('click', (e) => atualizar(e.target));
    $('bloqAdicionar').addEventListener('click', adicionar);
    $('bloqNovaUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionar(); });
    $('bloqSalvar').addEventListener('click', salvarTextos);
    browser.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !(changes.bloqueador || changes.bloqueadorEstado)) return;
      await ler();
      render();
    });
    render();
  }

  iniciar();
})();
