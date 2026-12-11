'use strict';

const { TYPES, USER_AGENTS, newRule } = globalThis.FRRTypes;
const E = globalThis.FRREngine;
const C = globalThis.FRRCore;

const RESOURCE_TYPES = [
  ['main_frame', 'Documento'], ['sub_frame', 'Iframe'], ['xmlhttprequest', 'XHR/Fetch'], ['script', 'Script'],
  ['stylesheet', 'CSS'], ['image', 'Imagem'], ['font', 'Fonte'], ['media', 'Mídia'], ['websocket', 'WebSocket'], ['other', 'Outro'],
];
const URL_TYPES = ['redirect', 'replace', 'queryParam'];

let rules = [];
let selectedId = null;
let draft = null; // cópia em edição da regra selecionada
let dirty = false;
let uaPresets = []; // predefinições próprias de user-agent (storage uaPresets), também usadas pelo seletor do popup
// Só na versão do Chrome: avisos por regra (compile.js) e o estado vindo do background.
const PLATFORM = globalThis.FRRPlatform || null;
let platformStatus = {};

// ---------- utilidades de DOM ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'textContent', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

function touch() {
  dirty = true;
  const d = document.querySelector('.dirty');
  if (d) d.textContent = 'Alterações não salvas';
  refreshTester();
}

function text(obj, key, attrs) {
  return h('input', Object.assign({ type: 'text', value: obj[key] == null ? '' : obj[key], oninput: (e) => { obj[key] = e.target.value; touch(); } }, attrs));
}
function area(obj, key, attrs) {
  return h('textarea', Object.assign({ value: obj[key] == null ? '' : obj[key], spellcheck: 'false', oninput: (e) => { obj[key] = e.target.value; touch(); } }, attrs));
}
function select(obj, key, options, onchange) {
  return h('select', { onchange: (e) => { obj[key] = e.target.value; touch(); if (onchange) onchange(); } },
    options.map(([v, label]) => h('option', { value: v, selected: obj[key] === v ? true : null }, label)));
}
function check(obj, key, label, onchange) {
  return h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: !!obj[key], onchange: (e) => { obj[key] = e.target.checked; touch(); if (onchange) onchange(); } }), label);
}
function field(label, control, hint) {
  return h('div', { class: 'field' }, h('label', {}, label), control, hint ? h('div', { class: 'muted' }, hint) : null);
}
function section(title, ...kids) {
  return h('section', {}, h('h3', {}, title), kids);
}

/** Lista editável: cada item é renderizado por rowFn(item, remove). */
function listEditor(arr, rowFn, makeNew, addLabel) {
  const box = h('div');
  const draw = () => {
    box.textContent = '';
    arr.forEach((item, i) => box.append(rowFn(item, () => { arr.splice(i, 1); touch(); draw(); })));
    box.append(h('button', { onclick: () => { arr.push(makeNew()); touch(); draw(); } }, addLabel));
  };
  draw();
  return box;
}

// ---------- armazenamento ----------
async function loadRules() {
  const data = await browser.storage.local.get({ enabled: true, rules: [] });
  rules = data.rules.map(C.normalizeRule);
  document.getElementById('enabled').checked = data.enabled;
}

async function saveRules() {
  await browser.storage.local.set({ rules });
}

// ---------- lista lateral ----------
function renderList() {
  const ul = document.getElementById('rules');
  ul.textContent = '';
  if (!rules.length) ul.append(h('li', { class: 'muted' }, 'Nenhuma regra.'));
  for (const r of rules) {
    const sw = h('input', {
      type: 'checkbox', class: 'switch', checked: r.enabled !== false, title: 'Ligar/desligar',
      onclick: (e) => e.stopPropagation(),
      onchange: async (e) => {
        r.enabled = e.target.checked;
        if (draft && draft.id === r.id) draft.enabled = r.enabled;
        await saveRules();
        renderList();
      },
    });
    ul.append(h('li', {
      class: [r.id === selectedId ? 'sel' : '', r.enabled === false ? 'off' : ''].join(' '),
      title: (TYPES[r.type] || {}).label,
      onclick: () => select_(r.id),
    }, h('span', { class: 'icon' }, (TYPES[r.type] || {}).icon || '•'), h('span', { class: 'name' }, r.name),
    r.origem === 'seletor' ? h('span', { class: 'tag', title: 'Criada pelo seletor de user-agent do popup' }, 'seletor') : null, sw));
  }
}

function select_(id) {
  if (dirty && !confirm('Descartar as alterações não salvas?')) return;
  selectedId = id;
  const r = rules.find((x) => x.id === id);
  draft = r ? JSON.parse(JSON.stringify(r)) : null;
  dirty = false;
  renderList();
  renderEditor();
}

/**
 * Rascunho vindo do painel "Regras" do DevTools (`ruleDraft` no storage): abre no editor como regra nova, ainda não
 * salva, para a pessoa revisar. Lido ao abrir a página e quando ela já está aberta.
 */
async function abrirRascunho() {
  const { ruleDraft } = await browser.storage.local.get({ ruleDraft: null });
  if (!ruleDraft || !ruleDraft.type || !TYPES[ruleDraft.type]) return;
  await browser.storage.local.remove('ruleDraft');
  if (dirty && !confirm('Abrir a regra vinda do DevTools e descartar as alterações não salvas?')) return;
  const base = newRule(ruleDraft.type);
  draft = C.normalizeRule(Object.assign(base, ruleDraft, { id: base.id, enabled: true }));
  selectedId = draft.id;
  dirty = true;
  renderList();
  renderEditor();
}

// ---------- editor ----------
const KEYS = [['url', 'URL'], ['host', 'Host'], ['path', 'Path']];
const OPERATORS = [['contains', 'contém'], ['equals', 'é igual a'], ['regex', 'casa com regex'], ['wildcard', 'casa com wildcard']];
const SCOPES = [['request', 'Requisição'], ['page', 'Página']];

/** Linha de condição/exceção: [alvo] [campo] [operador] [valor] [✕]. */
function conditionRow(c, remove, showScope, placeholder) {
  return h('div', { class: 'row' },
    showScope ? select(c, 'scope', SCOPES) : null,
    select(c, 'key', KEYS),
    select(c, 'operator', OPERATORS),
    h('div', { class: 'grow' }, text(c, 'value', { placeholder })),
    remove ? h('button', { class: 'danger', onclick: remove, title: 'Remover' }, '✕') : null);
}

function sourceSection(rule) {
  const isPage = rule.type === 'insertScript';
  const conds = rule.conditions;

  const condBox = h('div');
  const drawConds = () => {
    condBox.textContent = '';
    if (conds.length > 1) {
      condBox.append(h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Aplicar quando'),
        select(rule, 'match', [['any', 'qualquer condição casar (OU)'], ['all', 'todas as condições casarem (E)']])));
    }
    conds.forEach((c, i) => condBox.append(conditionRow(c,
      conds.length > 1 ? () => { conds.splice(i, 1); touch(); drawConds(); } : null,
      !isPage, 'ex.: ads, api.exemplo.com, /\\/v1\\/(.*)/, *://*.site.com/*')));
    condBox.append(h('button', { onclick: () => { conds.push({ scope: 'request', key: 'url', operator: 'contains', value: '' }); touch(); drawConds(); } }, '+ Condição'));
  };
  drawConds();

  const kids = [
    condBox,
    h('div', { class: 'muted', style: 'margin-top:8px' }, isPage
      ? 'Comparado com a URL da página (documento ou iframe).'
      : 'Requisição = a URL pedida. Página = o site aberto na aba. Regex: /padrão/flags. Wildcard: * captura qualquer trecho; os grupos viram $1, $2… no destino.'),
  ];

  if (!isPage) {
    const f = rule.filters;
    kids.push(h('details', { open: (f.resourceTypes.length || f.methods.length) ? true : null },
      h('summary', {}, 'Filtros (tipo de recurso e método)'),
      field('Tipos de recurso (nenhum marcado = todos)', h('div', { class: 'chips' }, RESOURCE_TYPES.map(([v, label]) =>
        h('label', { class: 'check' }, h('input', {
          type: 'checkbox', checked: f.resourceTypes.includes(v),
          onchange: (e) => {
            f.resourceTypes = e.target.checked ? [...f.resourceTypes, v] : f.resourceTypes.filter((x) => x !== v);
            touch();
          },
        }), label)))),
      field('Métodos (separados por vírgula; vazio = todos)', h('input', {
        type: 'text', value: f.methods.join(', '), placeholder: 'GET, POST',
        oninput: (e) => { f.methods = e.target.value.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean); touch(); },
      }))));
  }

  const out = [section('Condições', kids), exclusionsSection(rule, isPage)];
  if (rule.type === 'cancel') {
    out.push(section('Aviso', check(rule, 'notify', 'Mostrar aviso no canto da página quando algo for bloqueado')));
  }
  return out;
}

function exclusionsSection(rule, isPage) {
  return section('Exceções (whitelist)',
    h('div', { class: 'muted', style: 'margin-bottom:8px' }, isPage
      ? 'A regra não vale nas páginas que casarem com qualquer exceção.'
      : 'A regra não vale quando qualquer exceção casar. Ex.: bloquear "ads" em todo lugar, menos no site xpto → exceção Página · Host · contém · xpto.'),
    listEditor(rule.exclusions, (ex, remove) => conditionRow(ex, remove, !isPage, isPage ? 'ex.: meusite.com' : 'ex.: xpto.com.br'),
      () => ({ scope: isPage ? 'request' : 'page', key: 'host', operator: 'contains', value: '' }), '+ Exceção'));
}

function headerOps(arr) {
  return listEditor(arr, (op, remove) => h('div', { class: 'row' },
    select(op, 'action', [['set', 'Definir'], ['add', 'Adicionar'], ['remove', 'Remover']]),
    h('div', { class: 'grow' }, text(op, 'name', { placeholder: 'Nome' })),
    h('div', { class: 'grow' }, text(op, 'value', { placeholder: 'Valor' })),
    h('button', { class: 'danger', onclick: remove, title: 'Remover' }, '✕')),
  () => ({ action: 'set', name: '', value: '' }), '+ Header');
}

function modSection(rule, isResponse) {
  const mod = rule.mod;
  const body = h('div');
  const draw = () => {
    body.textContent = '';
    if (mod.mode === 'findReplace') {
      body.append(
        field('Procurar', text(mod, 'find')),
        field('Trocar por', text(mod, 'replace'), mod.findIsRegex ? 'Pode usar $1, $2… dos grupos.' : null),
        check(mod, 'findIsRegex', 'Procurar é regex (troca todas as ocorrências)', draw));
    } else {
      body.append(field(mod.mode === 'jsonMerge' ? 'JSON para mesclar (null apaga a chave)' : 'Novo corpo',
        area(mod, 'value', { rows: 10, placeholder: mod.mode === 'jsonMerge' ? '{"usuario": {"vip": true}}' : '{"ok": true}' })));
    }
  };
  draw();
  return section(isResponse ? 'Resposta' : 'Corpo da requisição',
    field('Modo', select(mod, 'mode', [['replace', 'Substituir o corpo inteiro'], ['findReplace', 'Procurar e trocar'], ['jsonMerge', 'Mesclar JSON']], draw)),
    body,
    isResponse ? field('Content-Type (opcional)', text(mod, 'contentType', { placeholder: 'application/json' })) : null,
    h('div', { class: 'muted' }, isResponse
      ? 'Vale para qualquer requisição (filterResponseData). O status HTTP não muda. Procurar/trocar e mesclar leem a resposta como UTF-8.'
      : 'Só afeta fetch/XMLHttpRequest com corpo em texto. Submit de formulário HTML e corpo binário (FormData, Blob) passam sem alteração.'));
}

function typeSection(rule) {
  switch (rule.type) {
    case 'redirect':
      return section('Redirecionar para', field('URL de destino', text(rule, 'destination', { placeholder: 'https://localhost:3000/$1' }), 'Use $1, $2… para os grupos capturados pela condição (regex ou wildcard).'));
    case 'replace':
      return section('Substituir na URL',
        h('div', { class: 'row' }, h('div', { class: 'grow' }, text(rule, 'from', { placeholder: 'Trocar' })), h('span', {}, '→'), h('div', { class: 'grow' }, text(rule, 'to', { placeholder: 'Por' }))),
        check(rule, 'fromIsRegex', 'O texto a trocar é regex (pode usar $1 no "Por")'));
    case 'queryParam':
      return section('Parâmetros', listEditor(rule.actions, (a, remove) => {
        const row = h('div', { class: 'row' });
        const draw = () => {
          row.textContent = '';
          row.append(select(a, 'action', [['add', 'Adicionar/definir'], ['remove', 'Remover'], ['removeAll', 'Remover todos']], draw));
          if (a.action !== 'removeAll') row.append(h('div', { class: 'grow' }, text(a, 'name', { placeholder: 'Parâmetro' })));
          if (a.action === 'add') row.append(h('div', { class: 'grow' }, text(a, 'value', { placeholder: 'Valor' })));
          row.append(h('button', { class: 'danger', onclick: remove }, '✕'));
        };
        draw();
        return row;
      }, () => ({ action: 'add', name: '', value: '' }), '+ Ação'));
    case 'requestBody':
      return modSection(rule, false);
    case 'response':
      return modSection(rule, true);
    case 'headers':
      return [section('Headers da requisição', headerOps(rule.request)), section('Headers da resposta', headerOps(rule.response))];
    case 'userAgent': {
      const input = text(rule, 'userAgent', { placeholder: 'Mozilla/5.0 …' });
      const todas = [...USER_AGENTS, ...uaPresets.map((p) => [p.label, p.userAgent])];
      const proprias = h('div', { class: 'ua-proprias' }, uaPresets.length ? uaPresets.map((p) => h('div', { class: 'row' },
        h('span', { class: 'grow', title: p.userAgent }, p.label),
        h('button', {
          class: 'danger', title: 'Excluir a predefinição', 'aria-label': `Excluir ${p.label}`,
          onclick: async () => {
            uaPresets = uaPresets.filter((x) => x.id !== p.id);
            await browser.storage.local.set({ uaPresets });
            renderEditor();
          },
        }, '✕'))) : h('div', { class: 'muted' }, 'Nenhuma ainda.'));
      const nomeNovo = h('input', { type: 'text', placeholder: 'Nome (ex.: Meu Android)', 'aria-label': 'Nome da predefinição' });
      const msg = h('div', { class: 'muted' }, 'Aparecem no seletor de user-agent do popup e na lista Dispositivo.');
      const salvar = h('button', {
        onclick: async () => {
          const valor = String(rule.userAgent || '').trim();
          if (!valor) { msg.textContent = 'Preencha o Valor antes de salvar.'; return; }
          if (uaPresets.some((p) => p.userAgent === valor) || USER_AGENTS.some(([, v]) => v === valor)) { msg.textContent = 'Esse user-agent já está na lista.'; return; }
          uaPresets = uaPresets.concat([{ id: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()), label: nomeNovo.value.trim() || 'Personalizado', userAgent: valor }]);
          await browser.storage.local.set({ uaPresets });
          renderEditor();
        },
      }, 'Salvar o valor como predefinição');
      return [section('User-Agent',
        field('Dispositivo', select(rule, 'preset', [['', 'Personalizado'], ...todas.map(([n]) => [n, n])], () => {
          const found = todas.find(([n]) => n === rule.preset);
          if (found) { rule.userAgent = found[1]; input.value = found[1]; }
        })),
        field('Valor', input, 'Troca o header User-Agent e o navigator.userAgent, e deixa o resto coerente com o navegador do valor: navigator.platform, vendor e userAgentData, e os headers Sec-CH-UA (Client Hints). Com várias regras de user-agent, vale a primeira da lista que casa.'),
        rule.origem === 'seletor' ? h('div', { class: 'muted' }, 'Criada pelo seletor de user-agent do popup: para trocar ou voltar ao padrão, use o popup.') : null),
      section('Predefinições próprias', proprias, h('div', { class: 'row' }, nomeNovo, salvar), msg)];
    }
    case 'insertScript':
      return section('Scripts',
        check(rule, 'relaxCsp', 'Remover o CSP das páginas onde a regra casa (necessário para a maioria dos sites)'),
        listEditor(rule.scripts, (s, remove) => {
          const box = h('div', { class: 'item' });
          const draw = () => {
            box.textContent = '';
            box.append(
              h('div', { class: 'row' },
                select(s, 'kind', [['js', 'JavaScript'], ['css', 'CSS']]),
                select(s, 'source', [['code', 'Código'], ['url', 'URL']], draw),
                select(s, 'runAt', [['end', 'Após o DOM carregar'], ['start', 'Início do documento']]),
                h('div', { class: 'grow' }),
                h('button', { class: 'danger', onclick: remove }, '✕')),
              s.source === 'url' ? text(s, 'value', { placeholder: 'https://cdn.exemplo.com/script.js' }) : area(s, 'value', { rows: 8 }));
          };
          draw();
          return box;
        }, () => ({ kind: 'js', source: 'code', runAt: 'end', value: '' }), '+ Script'));
    case 'cancel':
      return section('Cancelar', h('div', { class: 'muted' }, 'Toda requisição que casar com a condição é bloqueada.'));
    case 'delay':
      return section('Atraso', field('Milissegundos (máx. 60000)', h('input', {
        type: 'number', min: 0, max: E.MAX_DELAY_MS, step: 100, value: rule.delayMs,
        oninput: (e) => { rule.delayMs = Number(e.target.value) || 0; touch(); },
      })));
    default:
      return section('Tipo desconhecido', h('div', {}, rule.type));
  }
}

let testerUrl = '';
let testerPage = '';
function testerSection() {
  return section('Testar',
    h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('input', { type: 'text', id: 'testerUrl', value: testerUrl, placeholder: 'URL da requisição', oninput: (e) => { testerUrl = e.target.value; refreshTester(); } })),
      h('div', { class: 'grow' }, h('input', { type: 'text', id: 'testerPage', value: testerPage, placeholder: 'URL da página (opcional; vazio = a mesma)', oninput: (e) => { testerPage = e.target.value; refreshTester(); } }))),
    h('div', { id: 'testerOut' }));
}

function describe(c) {
  const scope = (SCOPES.find(([v]) => v === c.scope) || SCOPES[0])[1];
  const key = (KEYS.find(([v]) => v === c.key) || KEYS[0])[1];
  const op = (OPERATORS.find(([v]) => v === c.operator) || OPERATORS[0])[1];
  return `${scope} · ${key} ${op} "${c.value}"`;
}

function refreshTester() {
  const out = document.getElementById('testerOut');
  if (!out || !draft) return;
  out.textContent = '';
  const url = testerUrl.trim();
  if (!url) return;
  const ctx = { url, pageUrl: testerPage.trim() || url };
  const ex = C.matchExclusion(draft, ctx);
  if (ex) {
    out.append(h('div', { class: 'result no' }, `Não vale aqui: a exceção ${describe(ex)} casou.`));
    return;
  }
  const m = C.matchRule(draft, ctx);
  if (!m) {
    out.append(h('div', { class: 'result no' }, 'Não casa.'));
    return;
  }
  let msg = 'Casa' + (m.groups.length ? ` (grupos: ${m.groups.map((g, i) => `$${i + 1}=${g}`).join(', ')})` : '') + '.';
  if (URL_TYPES.includes(draft.type)) {
    const r = E.evaluateRequest([Object.assign({}, draft, { enabled: true })], { url, documentUrl: ctx.pageUrl });
    msg += r.redirectUrl ? `\nNova URL: ${r.redirectUrl}` : '\nA URL não muda.';
  }
  out.append(h('div', { class: 'result ok', style: 'white-space: pre-wrap' }, msg));
}

function renderEditor() {
  const main = document.getElementById('editor');
  main.textContent = '';
  if (!draft) {
    main.append(h('div', { class: 'empty' }, h('p', {}, 'Selecione uma regra ou crie uma nova.'), h('button', { class: 'primary', onclick: openModal }, '+ Nova regra')));
    return;
  }
  const t = TYPES[draft.type] || { label: draft.type };
  main.append(...[
    h('div', { class: 'title-row' },
      text(draft, 'name'),
      h('label', { class: 'check', title: 'Ligar/desligar' }, h('input', { type: 'checkbox', class: 'switch', checked: draft.enabled !== false, onchange: (e) => { draft.enabled = e.target.checked; touch(); } }))),
    h('div', { class: 'type-tag' }, `${t.icon || ''} ${t.label}`),
    sourceSection(draft),
    typeSection(draft),
    platformSection(draft),
    testerSection(),
    h('div', { class: 'actions' },
      h('span', { class: 'dirty' }, dirty ? 'Alterações não salvas' : ''),
      h('button', { class: 'danger', onclick: removeRule }, 'Excluir'),
      h('button', { onclick: duplicateRule }, 'Duplicar'),
      h('button', { class: 'primary', onclick: saveDraft }, 'Salvar')),
  ].flat(Infinity).filter((x) => x != null && x !== false));
  refreshTester();
}

function regexError(c) {
  if (c.operator !== 'regex' || !c.value) return null;
  try {
    const m = /^\/(.*)\/([a-z]*)$/s.exec(c.value);
    new RegExp(m ? m[1] : c.value, m ? m[2].replace(/g/g, '') : '');
    return null;
  } catch (e) {
    return `Regex inválida em "${c.value}": ${e.message}`;
  }
}

function validate(rule) {
  if (!rule.conditions.some((c) => c.value)) return 'Preencha o valor de pelo menos uma condição.';
  for (const c of [...rule.conditions, ...rule.exclusions]) {
    const err = regexError(c);
    if (err) return err;
  }
  if (rule.type === 'redirect' && !rule.destination) return 'Preencha a URL de destino.';
  if (rule.type === 'replace' && rule.fromIsRegex) {
    try { new RegExp(rule.from); } catch (e) { return 'Regex inválida: ' + e.message; }
  }
  if (rule.mod && rule.mod.mode === 'jsonMerge') {
    try { JSON.parse(rule.mod.value || '{}'); } catch (e) { return 'JSON inválido: ' + e.message; }
  }
  if (rule.mod && rule.mod.mode === 'findReplace' && rule.mod.findIsRegex) {
    try { new RegExp(rule.mod.find); } catch (e) { return 'Regex inválida: ' + e.message; }
  }
  if (rule.type === 'userAgent' && !rule.userAgent) return 'Preencha o user-agent.';
  return null;
}

async function saveDraft() {
  const err = validate(draft);
  if (err) { alert(err); return; }
  const i = rules.findIndex((r) => r.id === draft.id);
  const copy = JSON.parse(JSON.stringify(draft));
  if (i >= 0) rules[i] = copy; else rules.push(copy);
  await saveRules();
  dirty = false;
  renderList();
  renderEditor();
}

async function removeRule() {
  if (!confirm(`Excluir "${draft.name}"?`)) return;
  rules = rules.filter((r) => r.id !== draft.id);
  await saveRules();
  dirty = false;
  selectedId = null;
  draft = null;
  renderList();
  renderEditor();
}

function duplicateRule() {
  const copy = JSON.parse(JSON.stringify(draft));
  copy.id = newRule(draft.type).id;
  copy.name = draft.name + ' (cópia)';
  rules.push(copy);
  saveRules().then(() => { dirty = false; select_(copy.id); });
}

// ---------- modal "Nova regra" ----------
function openModal() {
  if (dirty && !confirm('Descartar as alterações não salvas?')) return;
  document.getElementById('modal').hidden = false;
}
function closeModal() {
  document.getElementById('modal').hidden = true;
}

function renderTypeList() {
  const box = document.getElementById('typeList');
  const groups = {};
  for (const [key, t] of Object.entries(TYPES)) (groups[t.group] = groups[t.group] || []).push([key, t]);
  for (const [group, items] of Object.entries(groups)) {
    box.append(h('div', { class: 'group-title' }, group));
    for (const [key, t] of items) {
      box.append(h('button', {
        class: 'type-opt',
        onclick: () => {
          closeModal();
          const r = newRule(key);
          draft = r;
          selectedId = r.id;
          dirty = true;
          renderList();
          renderEditor();
        },
      }, h('span', { class: 'ic' }, t.icon), h('span', {}, h('b', {}, t.label), h('span', { class: 'muted' }, t.desc))));
    }
  }
}

// ---------- userscript ----------
/**
 * Userscript (Tampermonkey) → regra de Inserir scripts nova, aberta no editor sem salvar, para revisar. Os avisos
 * (GM_*, @require, @run-at) aparecem num alert, porque a regra não tem campo de notas.
 */
function regraDoUserscript(texto) {
  const { regra, avisos } = FRRUserScript.paraRegra(texto, newRule('insertScript'));
  draft = C.normalizeRule(regra);
  selectedId = draft.id;
  dirty = true;
  renderList();
  renderEditor();
  if (avisos.length) alert('Regra criada a partir do userscript. Revise e salve.\n\n' + avisos.map((a) => '• ' + a).join('\n'));
}

document.getElementById('usImportar').addEventListener('click', () => {
  const erro = document.getElementById('usErro');
  try {
    const texto = document.getElementById('usTexto').value;
    closeModal();
    erro.hidden = true;
    regraDoUserscript(texto);
    document.getElementById('usTexto').value = '';
  } catch (e) {
    document.getElementById('modal').hidden = false;
    erro.textContent = 'Não foi possível: ' + e.message;
    erro.hidden = false;
  }
});

// ---------- importar / exportar ----------
function exportRules() {
  const blob = new Blob([JSON.stringify({ version: 1, rules }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: 'regras-requisicao.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importRules(file) {
  try {
    const texto = await file.text();
    // Arquivo de userscript (.user.js): vira uma regra nova no editor, para revisar antes de salvar.
    if (FRRUserScript.ler(texto)) {
      if (dirty && !confirm('Descartar as alterações não salvas?')) return;
      regraDoUserscript(texto);
      return;
    }
    const data = JSON.parse(texto);
    const list = Array.isArray(data) ? data : data.rules;
    if (!Array.isArray(list)) throw new Error('o arquivo não tem uma lista de regras');
    const known = new Set(rules.map((r) => r.id));
    let added = 0;
    for (const r of list) {
      if (!r || !TYPES[r.type] || !(r.source || r.conditions)) continue;
      const base = newRule(r.type);
      // Regra antiga (com `source`) não pode herdar as condições vazias do modelo novo.
      if (r.source) {
        delete base.conditions;
        delete base.filters;
      }
      const rule = C.normalizeRule(Object.assign(base, r));
      if (known.has(rule.id)) rule.id = base.id;
      rules.push(rule);
      added++;
    }
    await saveRules();
    renderList();
    alert(`${added} regra(s) importada(s).`);
  } catch (e) {
    alert('Não foi possível importar: ' + e.message);
  }
}

// ---------- início ----------
document.getElementById('new').addEventListener('click', openModal);
document.getElementById('closeModal').addEventListener('click', closeModal);
document.getElementById('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeModal();
    const sm = document.getElementById('syncModal');
    if (sm) sm.hidden = true;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 's' && draft) { e.preventDefault(); saveDraft(); }
});
document.getElementById('enabled').addEventListener('change', (e) => browser.storage.local.set({ enabled: e.target.checked }));
document.getElementById('export').addEventListener('click', exportRules);
document.getElementById('import').addEventListener('click', () => document.getElementById('importFile').click());
document.getElementById('importFile').addEventListener('change', (e) => { if (e.target.files[0]) importRules(e.target.files[0]); e.target.value = ''; });
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if (changes.enabled) document.getElementById('enabled').checked = changes.enabled.newValue;
  if (changes.syncStatus || changes.syncConfig) renderSync();
  if (changes.chromeStatus) {
    platformStatus = changes.chromeStatus.newValue || {};
    if (draft && !dirty) renderEditor();
  }
  if (changes.rules) {
    rules = (changes.rules.newValue || []).map(C.normalizeRule);
    renderList();
  }
  if (changes.ruleDraft && changes.ruleDraft.newValue) abrirRascunho();
});

// ---------- sincronização (só Firefox: o background tem o sync.js) ----------
const SYNC_AVAILABLE = !PLATFORM && !!(browser.identity && browser.identity.getRedirectURL);

function syncDescribe(cfg, st) {
  if (!cfg.active) return { cls: '', line: 'Desligada', text: 'Desligada. Entre com o Google para sincronizar as regras entre computadores.' };
  const who = cfg.email || st.email || 'conta Google';
  const when = st.lastSync ? new Date(st.lastSync).toLocaleString('pt-BR') : 'ainda não';
  if (st.state === 'syncing') return { cls: 'syncing', line: 'Sincronizando…', text: `Conectado como ${who}. Sincronizando…` };
  if (st.state === 'login') return { cls: 'login', line: 'Entre de novo', text: `${st.error || 'É preciso entrar de novo.'} Clique em "Entrar com Google".` };
  if (st.state === 'error') return { cls: 'error', line: 'Erro', text: `Conectado como ${who}. Última sincronização: ${when}. Erro: ${st.error}` };
  return { cls: 'ok', line: who, text: `Conectado como ${who}. Última sincronização: ${when}.` };
}

async function renderSync() {
  if (!SYNC_AVAILABLE) return;
  const { syncConfig: cfg = {}, syncStatus: st = {} } = await browser.storage.local.get({ syncConfig: {}, syncStatus: {} });
  const d = syncDescribe(cfg, st);
  document.getElementById('syncOpen').hidden = false;
  document.getElementById('syncDot').className = 'sync-dot ' + d.cls;
  document.getElementById('syncLine').textContent = d.line;
  const state = document.getElementById('syncState');
  state.textContent = d.text;
  state.className = 'result ' + (d.cls === 'ok' || d.cls === 'syncing' ? 'ok' : cfg.active ? 'no' : '');
  const input = document.getElementById('syncServer');
  if (document.activeElement !== input) input.value = cfg.server || 'https://renoviana.com.br';
  document.getElementById('syncLogout').hidden = !cfg.active;
  document.getElementById('syncNow').hidden = !cfg.active;
  document.getElementById('syncLogin').textContent = cfg.active ? 'Trocar de conta' : 'Entrar com Google';
}

async function syncCall(type, extra, button) {
  if (button) button.disabled = true;
  try {
    const res = await browser.runtime.sendMessage(Object.assign({ type }, extra));
    if (res && !res.ok) alert(res.error);
  } finally {
    if (button) button.disabled = false;
    renderSync();
  }
}

// Consentimento para os dados da sincronização (data_collection opcional do manifest). Precisa ser pedido direto no
// clique. Firefox anterior ao 140 recusa a chave desconhecida: segue sem pedir.
function pedirConsentimentoSync() {
  const dados = { data_collection: ['authenticationInfo', 'personallyIdentifyingInfo'] };
  if (!browser.permissions || !browser.permissions.request) return Promise.resolve(true);
  try {
    return browser.permissions.request(dados).catch(() => true);
  } catch (e) {
    return Promise.resolve(true);
  }
}

function setupSync() {
  if (!SYNC_AVAILABLE) return;
  const modal = document.getElementById('syncModal');
  document.getElementById('syncOpen').addEventListener('click', () => { modal.hidden = false; });
  document.getElementById('syncClose').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  document.getElementById('syncRedirect').value = browser.identity.getRedirectURL();
  document.getElementById('syncCopy').addEventListener('click', () => {
    const input = document.getElementById('syncRedirect');
    input.select();
    navigator.clipboard.writeText(input.value).catch(() => document.execCommand('copy'));
  });
  document.getElementById('syncLogin').addEventListener('click', (e) => {
    const server = document.getElementById('syncServer').value.trim();
    if (!server) { alert('Informe o endereço do servidor.'); return; }
    const botao = e.currentTarget;
    pedirConsentimentoSync().then((ok) => {
      if (ok) syncCall('sync-login', { server }, botao);
      else alert('Sem a permissão, a sincronização não pode enviar o login ao servidor.');
    });
  });
  document.getElementById('syncNow').addEventListener('click', (e) => syncCall('sync-now', {}, e.currentTarget));
  document.getElementById('syncLogout').addEventListener('click', (e) => {
    if (confirm('Sair da sincronização? As regras continuam neste computador e no servidor.')) syncCall('sync-logout', {}, e.currentTarget);
  });
  renderSync();
}

function platformSection(rule) {
  if (!PLATFORM) return null;
  const notes = PLATFORM.notes(rule, platformStatus);
  if (!notes.length) return null;
  return h('section', { class: 'platform' }, h('h3', {}, 'No Chrome'), notes.map((n) => h('div', { class: 'note' }, n)));
}

(async () => {
  if (PLATFORM) {
    platformStatus = (await browser.storage.local.get({ chromeStatus: {} })).chromeStatus;
    browser.runtime.sendMessage({ type: 'frr-resync' }).catch(() => {});
  }
  renderTypeList();
  setupSync();
  uaPresets = (await browser.storage.local.get({ uaPresets: [] })).uaPresets || [];
  await loadRules();
  renderList();
  renderEditor();
  if (location.hash === '#novo') openModal();
  await abrirRascunho();
})();
