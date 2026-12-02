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

  // Predefinições de user-agent (do seletor do popup, em grupos, e do editor da regra). Conferir as versões a cada
  // versão da extensão: versão velha vira sinal de robô em alguns sites. O Chrome usa o UA reduzido (Android 10; K,
  // x.0.0.0); o Safari 26 congela a versão do sistema em 18_6 / 10_15_7. Opera e Samsung Internet levam a versão
  // própria e a do Chromium em que se baseiam.
  const D = 'Desktop';
  const M = 'Celular e tablet';
  const R = 'Robôs e ferramentas';
  const O = 'Outros';
  const UA_PRESETS = [
    { grupo: D, id: 'windows-chrome', label: 'Windows (Chrome)', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
    { grupo: D, id: 'windows-edge', label: 'Windows (Edge)', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0' },
    { grupo: D, id: 'windows-firefox', label: 'Windows (Firefox)', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0' },
    { grupo: D, id: 'windows-opera', label: 'Windows (Opera)', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 OPR/127.0.0.0' },
    { grupo: D, id: 'macos-safari', label: 'macOS (Safari)', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' },
    { grupo: D, id: 'macos-chrome', label: 'macOS (Chrome)', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
    { grupo: D, id: 'macos-edge', label: 'macOS (Edge)', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0' },
    { grupo: D, id: 'macos-firefox', label: 'macOS (Firefox)', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0' },
    { grupo: D, id: 'linux-chrome', label: 'Linux (Chrome)', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
    { grupo: D, id: 'linux-firefox', label: 'Linux (Firefox)', userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0' },
    { grupo: D, id: 'chromeos-chrome', label: 'ChromeOS (Chrome)', userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },

    { grupo: M, id: 'android-chrome', label: 'Android (Chrome)', userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' },
    { grupo: M, id: 'android-samsung', label: 'Android (Samsung Internet)', userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36' },
    { grupo: M, id: 'android-firefox', label: 'Android (Firefox)', userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0' },
    { grupo: M, id: 'android-edge', label: 'Android (Edge)', userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0' },
    { grupo: M, id: 'android-tablet', label: 'Tablet Android (Chrome)', userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
    { grupo: M, id: 'iphone-safari', label: 'iPhone (Safari)', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' },
    { grupo: M, id: 'iphone-chrome', label: 'iPhone (Chrome)', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1' },
    { grupo: M, id: 'iphone-firefox', label: 'iPhone (Firefox)', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15' },
    { grupo: M, id: 'ipad-safari', label: 'iPad (Safari)', userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' },

    { grupo: R, id: 'googlebot', label: 'Googlebot', userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
    { grupo: R, id: 'googlebot-smartphone', label: 'Googlebot (smartphone)', userAgent: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
    { grupo: R, id: 'bingbot', label: 'Bingbot', userAgent: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' },
    { grupo: R, id: 'facebook', label: 'Facebook (prévia de link)', userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
    { grupo: R, id: 'twitterbot', label: 'Twitter/X (prévia de link)', userAgent: 'Twitterbot/1.0' },
    { grupo: R, id: 'whatsapp', label: 'WhatsApp (prévia de link)', userAgent: 'WhatsApp/2.24.25.80 A' },
    { grupo: R, id: 'curl', label: 'curl', userAgent: 'curl/8.11.1' },
    { grupo: R, id: 'wget', label: 'Wget', userAgent: 'Wget/1.25.0' },
    { grupo: R, id: 'python-requests', label: 'Python (requests)', userAgent: 'python-requests/2.32.3' },

    { grupo: O, id: 'smart-tv-samsung', label: 'Smart TV Samsung (Tizen)', userAgent: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/8.0 TV Safari/537.36' },
    { grupo: O, id: 'playstation-5', label: 'PlayStation 5', userAgent: 'Mozilla/5.0 (PlayStation; PlayStation 5/2.26) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0 Safari/605.1.15' },
    { grupo: O, id: 'ie11', label: 'Internet Explorer 11', userAgent: 'Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko' },
  ];
  const USER_AGENTS = UA_PRESETS.map((p) => [p.label, p.userAgent]);

  function newRule(type) {
    const t = TYPES[type];
    return Object.assign(
      { id: (crypto.randomUUID && crypto.randomUUID()) || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), type, name: t.label, enabled: true },
      t.make(),
    );
  }

  root.FRRTypes = { TYPES, USER_AGENTS, UA_PRESETS, newRule };
})(globalThis);
