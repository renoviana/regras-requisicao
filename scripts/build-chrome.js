'use strict';
/*
 * Monta a versão do Chrome em dist/chrome (e o zip em dist/regras-requisicao-chrome.zip).
 * Reaproveita o código comum, a interface e o aviso; troca o background e os scripts de página
 * pelos de src/chrome e acrescenta o shim browser = chrome nas páginas.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'chrome');
const ZIP = path.join(ROOT, 'dist', 'regras-requisicao-chrome.zip');

const COPY = [
  'src/common',
  'src/popup',
  'src/options',
  'src/content/toast.js',
  'src/chrome/background.js',
  'src/chrome/bridge.js',
  'src/chrome/compile.js',
  'src/chrome/hook.js',
  'src/chrome/shim.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
];

fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(ZIP, { force: true });
for (const rel of COPY) fs.cpSync(path.join(ROOT, rel), path.join(OUT, rel), { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/chrome/manifest.json'), 'utf8'));
manifest.version = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// Páginas: o shim antes de tudo; a de opções também carrega o compile.js para mostrar os avisos do Chrome.
const TYPES_TAG = '<script src="../common/types.js"></script>';
function patch(rel, extra) {
  const file = path.join(OUT, rel);
  const html = fs.readFileSync(file, 'utf8');
  if (!html.includes(TYPES_TAG)) throw new Error(`${rel}: não achei a tag do types.js`);
  fs.writeFileSync(file, html.replace(TYPES_TAG, '<script src="../chrome/shim.js"></script>\n  ' + extra + TYPES_TAG));
}
patch('src/popup/popup.html', '');
patch('src/options/options.html', '<script src="../chrome/compile.js"></script>\n  ');

// O Chrome injeta um mesmo arquivo uma vez só por frame, mesmo em entradas com mundos diferentes:
// o core.js do mundo isolado (ponte) impediria o do mundo da página. O hook vai num arquivo só.
fs.writeFileSync(
  path.join(OUT, 'src/chrome/hook.bundle.js'),
  fs.readFileSync(path.join(ROOT, 'src/common/core.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'src/chrome/hook.js'), 'utf8'),
);
fs.rmSync(path.join(OUT, 'src/chrome/hook.js'));

execFileSync('zip', ['-qr', ZIP, '.'], { cwd: OUT });
console.log(`Chrome: ${path.relative(ROOT, OUT)} e ${path.relative(ROOT, ZIP)}`);
