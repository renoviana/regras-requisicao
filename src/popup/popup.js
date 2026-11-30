'use strict';

const { TYPES } = globalThis.FRRTypes;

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

document.getElementById('enabled').addEventListener('change', (e) => browser.storage.local.set({ enabled: e.target.checked }));
document.getElementById('manage').addEventListener('click', () => { browser.runtime.openOptionsPage(); window.close(); });
document.getElementById('new').addEventListener('click', () => {
  browser.tabs.create({ url: browser.runtime.getURL('src/options/options.html#novo') });
  window.close();
});

render();
