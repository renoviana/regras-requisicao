/* Registra a aba "Ferramentas" no DevTools. A lógica fica em panel.js. O Chrome (MV3) não mostra SVG ali: usa o PNG. */
'use strict';
const icone = browser.runtime.getManifest().manifest_version === 3 ? '/icons/icon-32.png' : '/icons/icon.svg';
browser.devtools.panels.create('Ferramentas', icone, '/src/devtools/panel.html');
