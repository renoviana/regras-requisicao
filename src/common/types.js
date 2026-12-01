/* Tipos de regra: rótulos, grupos do menu "Nova regra" e o modelo inicial de cada um. */
(function (root) {
  'use strict';

  // Condições, exceções (whitelist) e filtros; `cond` sobrescreve a primeira condição.
  const source = (filters, cond) => ({
    conditions: [Object.assign({ scope: 'request', key: 'url', operator: 'contains', value: '' }, cond)],
    match: 'any',
    exclusions: [],
    filters: Object.assign({ resourceTypes: [], methods: [] }, filters),
  });

  const TYPES = {
    redirect: {
      group: 'Reescrita de URL', icon: '⤮', label: 'Redirecionar requisição',
      desc: 'Redireciona URLs que casam com o padrão para outra URL',
      make: () => Object.assign(source(), { destination: '' }),
    },
    replace: {
      group: 'Reescrita de URL', icon: '⇄', label: 'Substituir texto',
      desc: 'Troca partes da URL, como host ou valor de query',
      make: () => Object.assign(source(), { from: '', to: '', fromIsRegex: false }),
    },
    queryParam: {
      group: 'Reescrita de URL', icon: '?', label: 'Parâmetro de query',
      desc: 'Adiciona ou remove parâmetros de query',
      make: () => Object.assign(source(), { actions: [{ action: 'add', name: '', value: '' }] }),
    },
    requestBody: {
      group: 'Mock de API', icon: '▤', label: 'Modificar corpo da requisição',
      desc: 'Sobrescreve o corpo de POST/PUT enviados por fetch/XHR',
      make: () => Object.assign(source({ methods: ['POST', 'PUT', 'PATCH'] }), { mod: { mode: 'replace', value: '' } }),
    },
    response: {
      group: 'Mock de API', icon: '✎', label: 'Modificar resposta',
      desc: 'Altera o corpo da resposta de qualquer requisição',
      make: () => Object.assign(source({ resourceTypes: ['xmlhttprequest'] }), { mod: { mode: 'replace', value: '', contentType: '' } }),
    },
    headers: {
      group: 'Headers', icon: '☰', label: 'Modificar headers',
      desc: 'Altera headers da requisição e da resposta',
      make: () => Object.assign(source(), { request: [], response: [] }),
    },
    userAgent: {
      group: 'Headers', icon: '▯', label: 'User-Agent',
      desc: 'Emula outros dispositivos trocando o user-agent',
      make: () => Object.assign(source({}, { operator: 'wildcard', value: '*' }), { preset: '', userAgent: '' }),
    },
    insertScript: {
      group: 'Outros', icon: '↵', label: 'Inserir scripts',
      desc: 'Injeta JS ou CSS em qualquer site',
      make: () => Object.assign(source(), { relaxCsp: true, scripts: [{ kind: 'js', source: 'code', runAt: 'end', value: '' }] }),
    },
    cancel: {
      group: 'Outros', icon: '⊘', label: 'Cancelar requisição',
      desc: 'Bloqueia URLs por palavra-chave ou pela URL inteira',
      make: () => Object.assign(source(), { notify: true }),
    },
    delay: {
      group: 'Outros', icon: '◷', label: 'Atrasar requisições',
      desc: 'Adiciona atraso às requisições de URLs específicas',
      make: () => Object.assign(source(), { delayMs: 2000 }),
    },
  };

  const USER_AGENTS = [
    ['Android (Chrome)', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
    ['iPhone (Safari)', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'],
    ['iPad (Safari)', 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'],
    ['Windows (Chrome)', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['Windows (Edge)', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'],
    ['macOS (Safari)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'],
    ['Linux (Firefox)', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ];

  function newRule(type) {
    const t = TYPES[type];
    return Object.assign(
      { id: (crypto.randomUUID && crypto.randomUUID()) || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), type, name: t.label, enabled: true },
      t.make(),
    );
  }

  root.FRRTypes = { TYPES, USER_AGENTS, newRule };
})(globalThis);
