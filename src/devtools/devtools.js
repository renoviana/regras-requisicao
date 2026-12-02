/* Registra a aba "Regras" no DevTools. A lógica fica em panel.js. */
'use strict';
browser.devtools.panels.create('Regras', '/icons/icon.svg', '/src/devtools/panel.html');
