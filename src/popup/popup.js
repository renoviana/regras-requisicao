'use strict';

const { TYPES, UA_PRESETS } = globalThis.FRRTypes;
const U = globalThis.FRRUserAgent;

async function render() {
  const { enabled, rules } = await browser.storage.local.get({ enabled: true, rules: [] });
  document.getElementById('enabled').checked = enabled;
  const list = document.getElementById('list');
  list.textContent = '';
  if (!rules.length) {
    const li = document.createElement('li');
    li.className = 'muted empty';
    li.textContent = 'Nenhuma regra ainda.';
    list.append(li);
    return;
  }
  for (const rule of rules) {
    const li = document.createElement('li');
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.textContent = (TYPES[rule.type] || {}).icon || '•';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = rule.name;
    name.title = (TYPES[rule.type] || {}).label || rule.type;
    const sw = document.createElement('input');
    sw.type = 'checkbox';
    sw.className = 'switch';
    sw.checked = rule.enabled !== false;
    sw.addEventListener('change', async () => {
      const data = await browser.storage.local.get({ rules: [] });
      const r = data.rules.find((x) => x.id === rule.id);
      if (r) r.enabled = sw.checked;
      await browser.storage.local.set({ rules: data.rules });
    });
    li.append(icon, name, sw);
    list.append(li);
  }
}

// ---------- seletor de user-agent (src/common/useragent.js) ----------
const $ = (id) => document.getElementById(id);
let aba = null; // {id, url, host}
let alcance = null;

async function abaAtual() {
  const [t] = await browser.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try {
    const u = new URL(t.url);
    // Com a porta (localhost:3000), como o campo "host" das condições.
    if (/^https?:$/.test(u.protocol)) host = u.host;
  } catch (e) {
    /* aba sem URL */
  }
  return { id: t && t.id, url: (t && t.url) || '', host };
}

async function renderUA() {
  const { rules, enabled, uaPresets, chromeStatus } = await browser.storage.local.get({ rules: [], enabled: true, uaPresets: [], chromeStatus: null });
  // Abre no alcance que já tem escolha: o do site, senão o geral; sem nenhuma, "só este site".
  if (!alcance) alcance = !U.regraDoAlcance(rules, 'site', aba.host) && U.regraDoAlcance(rules, 'todos') ? 'todos' : 'site';
  if (!aba.host) alcance = 'todos';
  $('uaSite').disabled = !aba.host;
  $('uaSite').title = aba.host ? aba.host : 'Esta página não é http/https';
  for (const b of document.querySelectorAll('.ua-alcance button')) b.classList.toggle('ativo', b.dataset.alcance === alcance);

  const lista = U.predefinicoes(UA_PRESETS, uaPresets);
  const atual = U.regraDoAlcance(rules, alcance, aba.host);
  const sel = $('uaPreset');
  sel.textContent = '';
  const opcao = (valor, rotulo) => {
    const o = document.createElement('option');
    o.value = valor;
    o.textContent = rotulo;
    return o;
  };
  sel.append(opcao('', alcance === 'site' ? 'Como em todos os sites' : 'Padrão do navegador'));
  // Em grupos (Desktop, Celular e tablet, Robôs e ferramentas, Outros, Próprias), na ordem da lista.
  const grupos = new Map();
  for (const p of lista) {
    const nome = p.propria ? 'Próprias' : p.grupo || 'Outros';
    if (!grupos.has(nome)) {
      const g = document.createElement('optgroup');
      g.label = nome;
      grupos.set(nome, g);
      sel.append(g);
    }
    grupos.get(nome).append(opcao(p.userAgent, p.label));
  }
  if (atual && !lista.some((p) => p.userAgent === atual.userAgent)) sel.append(opcao(atual.userAgent, atual.preset || 'Personalizado'));
  sel.value = atual ? atual.userAgent : '';

  // O que vale agora nesta aba (inclui regras manuais).
  const vale = enabled ? U.efetiva(rules, aba.url) : null;
  $('uaAtual').textContent = !aba.host ? '' : vale ? (U.doSeletor(vale) ? vale.preset : `regra "${vale.name}"`) : 'padrão';
  $('uaAtual').title = vale ? vale.userAgent : '';

  const avisos = [];
  if (!enabled) avisos.push('A extensão está desligada (Ativo).');
  if (chromeStatus && chromeStatus.userScripts === false) {
    avisos.push('Sem "Permitir scripts do usuário" (Detalhes da extensão), o navigator só muda depois dos primeiros scripts da página. O header muda sempre.');
  }
  $('uaAviso').textContent = avisos.join(' ');
  $('uaAviso').hidden = !avisos.length;
}

$('uaPreset').addEventListener('change', async (e) => {
  const { rules, uaPresets } = await browser.storage.local.get({ rules: [], uaPresets: [] });
  const preset = U.predefinicoes(UA_PRESETS, uaPresets).find((p) => p.userAgent === e.target.value)
    || (e.target.value ? { label: 'Personalizado', userAgent: e.target.value } : null);
  await browser.storage.local.set({ rules: U.aplicar(rules, { alcance, host: aba.host, preset }) });
  $('uaRecarregar').hidden = !/^https?:/.test(aba.url);
  await render();
  await renderUA();
});
document.querySelector('.ua-alcance').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-alcance]');
  if (!b || b.disabled) return;
  alcance = b.dataset.alcance;
  renderUA();
});
$('uaRecarregar').addEventListener('click', async () => {
  await browser.tabs.reload(aba.id);
  window.close();
});

document.getElementById('enabled').addEventListener('change', (e) => browser.storage.local.set({ enabled: e.target.checked }));
document.getElementById('manage').addEventListener('click', () => { browser.runtime.openOptionsPage(); window.close(); });
document.getElementById('new').addEventListener('click', () => {
  browser.tabs.create({ url: browser.runtime.getURL('src/options/options.html#novo') });
  window.close();
});

render();
abaAtual().then((a) => {
  aba = a;
  return renderUA();
});
