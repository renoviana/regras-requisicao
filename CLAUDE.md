# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Extensão de navegador (Firefox MV2 como alvo principal, Chrome MV3 gerado a partir do mesmo código) que aplica regras
sobre requisições HTTP: os 10 tipos do Requestly. O código, os comentários, a interface e os commits são em português.
Não há bundler nem dependências de runtime: os arquivos de `src/` são carregados como estão.

## Comandos

```bash
npm start              # web-ext run: abre o Firefox com a extensão temporária
npm run lint           # web-ext lint (só o pacote do Firefox)
npm run build          # web-ext build → web-ext-artifacts/
npm run build:chrome   # gera dist/chrome e dist/regras-requisicao-chrome.zip (usa o `zip` do sistema)
npm test               # suíte completa: unitários + UI das opções + UI do DevTools + build do Chrome + e2e do Chrome
```

Testes isolados (prefira estes enquanto ajusta):

```bash
node --test tests/engine.test.js                       # um arquivo
node --test --test-name-pattern="matchSource" tests/engine.test.js
node tests/ui/options.ui.js                            # página de opções no Chromium, com browser.* falso
node tests/ui/devtools.ui.js                           # painel do DevTools, com a API de DevTools simulada
node tests/ui/popup.ui.js                              # popup (seletor de user-agent), com browser.* falso
node scripts/build-chrome.js && node tests/ui/chrome.e2e.js   # e2e do Chrome contra um servidor local
node --test tests/filtros.test.js                      # bloqueador: leitura e decisão dos filtros
node tests/filtros.bench.js                            # bloqueador: desempenho com as listas reais (baixa da rede)
python tests/firefox/e2e.py                            # bloqueador no Firefox real (Selenium; fora do npm test)
```

Os testes de UI usam o `playwright`, fixo nas `devDependencies` (2026-12-11). Numa máquina nova, rode
`npm run test:setup` uma vez antes do `npm test`: ele baixa o Chromium do Playwright (~120 MB), que não vem no
`npm install` de propósito. No Windows a área de transferência grava `\r\n`: teste que lê o que foi copiado normaliza
as quebras de linha. O `build-chrome.js` usa o `tar.exe` do Windows para gerar o zip (o sistema não tem `zip`, e o
`tar` do Git Bash é o GNU, que não grava zip). O
`tests/firefox/e2e.py` instala a extensão num Firefox real pelo Selenium (`--allow-system-access` para achar o
endereço `moz-extension://` e mexer no storage pela página de opções); dá para usar o mesmo método para conferir outras
APIs do Firefox (`filterResponseData`, content scripts), que não têm teste automático.

As listas de `--ignore-files` de `lint`, `start` e `build` são iguais e precisam continuar iguais: tudo o que não é da
extensão (testes, `scripts/`, `src/chrome/`, `store/`, `docs/`, `dist/`) fica de fora do pacote do Firefox. Pasta nova
fora de `src/` deve entrar nas três.

## Arquitetura

### Módulos comuns sem API do navegador

`src/common/core.js` (casamento de condições/exceções, transformação de corpo), `engine.js` (dado o `details` do
`webRequest`, decide a ação), `syncmerge.js` (junção das regras entre computadores), `userscript.js` (userscript do Tampermonkey → regra de
Inserir scripts) e `types.js` (tipos de regra e
modelo inicial de cada um) usam o padrão IIFE que publica num global (`FRRCore`, `FRREngine`, `FRRSyncMerge`,
`FRRTypes`) e também em `module.exports`. Assim o mesmo arquivo roda no background, nas páginas da extensão, nos
content scripts, no mundo da página e no Node dos testes. Dependências entre eles: `root.FRRCore || require(...)`. A
ordem de carga é a do `manifest.json` (background) e das tags `<script>` dos HTML. Mantenha esses módulos sem
`browser.*`; o que precisa do navegador recebe as dependências por parâmetro (ex.: `createSync` em
`src/background/sync.js` recebe `browser`, `fetch` e o relógio, para o `tests/sync.test.js` rodar sem rede).

### Firefox (MV2, background persistente)

- `src/background/background.js` liga o motor aos eventos do `webRequest` (bloqueante), anexa `filterResponseData`
  para *Modificar resposta*, e registra dinamicamente os scripts de página quando as regras mudam
  (`storage.onChanged`).
- Regras de corpo da requisição, user-agent da página e inserir scripts vão para a página: `src/content/boot.js`
  (mundo isolado, recebe a configuração embutida por `frrBoot({rules})`) passa as regras de corpo ao
  `src/page/hook.js` (mundo `MAIN`) por `window.wrappedJSObject.__frrCfg` com `cloneInto`. O hook lê de forma
  preguiçosa porque a ordem entre os dois no `document_start` não é garantida.
- `src/content/toast.js`: aviso de bloqueio (shadow root fechado).
- Estado em `browser.storage.local`: `enabled`, `rules`, `ruleDraft` e os dados da sincronização. As páginas
  (opções, popup) só escrevem no storage; o background reage ao `onChanged`.
- Painel **Ferramentas** do DevTools (`src/devtools/`), com as visões Requisições (`panel.js`) e Cookies
  (`cookies.js`, carregado depois e usando os auxiliares do `panel.js`). Recebe do background as regras que agiram por
  uma porta (`frr-devtools`), que também leva o aviso `cookies-mudaram`. A página de DevTools não tem a API `cookies`:
  a visão manda `frr-cookies` ao background, atendida por `FRRCookies.criarServico` (`src/common/cookies.js`, com as
  APIs injetadas), o mesmo serviço nos dois navegadores. Para
  criar regra a partir de uma requisição manda `frr-abrir-rascunho`; o background grava `ruleDraft` e abre as opções,
  que o mostram como regra nova não salva. `converters.js` gera o código (Python, JS, cURL, PHP, Go) da requisição.

### Bloqueador por listas de filtros (só Firefox)

- `src/common/filtros.js` (`FRRFiltros`, sem API do navegador) lê as listas (sintaxe ABP/uBO, escrita do zero, sem
  código do uBO, que é GPLv3) e monta os índices: hosts das âncoras `||dominio^`, tokens da URL para os demais
  padrões, exceções à parte; cosméticos por host, por classe/id (genéricos) e entidades `exemplo.*`.
- `src/background/bloqueador.js` (`FRRBloqueador`) guarda `bloqueador` (configuração, escrita pelas opções e pelo
  popup), `bloqueadorEstado` (escrito só por ele) e o texto de cada lista em `lista:<id>`; atualiza por `alarms`. O
  `background.js` chama `FRRBloqueador.decidir(details)` no `onBeforeRequest`, antes das regras.
- `src/content/cosmetico.js` fica registrado (`contentScripts.register`) só com o bloqueador ligado e pede o CSS por
  `frr-cosmetico`; o background injeta com `tabs.insertCSS` (`cssOrigin: 'user'`) no frame que pediu.
- O build do Chrome não leva o `filtros.js`; as opções e o popup escondem a seção fora do Firefox.

### Chrome (MV3), gerado por `scripts/build-chrome.js`

O Chrome não decide cada requisição em JS, então `src/chrome/` substitui o background e os scripts de página:

- `compile.js` traduz as regras em regras de sessão do `declarativeNetRequest` (condição → `regexFilter` RE2, página →
  `tabIds`/`excludedTabIds`, exceção de requisição → regra `allow` acima, ordem da lista → prioridade). Também é
  carregado na página de opções do Chrome para mostrar os avisos de cada regra.
- `hook.js` (mundo `MAIN`) cobre corpo, resposta e atraso via `fetch`/XHR; `bridge.js` (mundo isolado) lê o storage e
  entrega as regras ao hook por eventos DOM (`frr:cfg` / `frr:need`).
- `shim.js` faz `browser = chrome`; o build o injeta antes do `types.js` no popup e nas opções (e quebra se a tag do
  `types.js` mudar).
- O build concatena `core.js` + `hook.js` em `hook.bundle.js` (o Chrome injeta um arquivo uma vez só por frame) e copia
  a `version` do `manifest.json` raiz para o manifest do Chrome.
- Inserir scripts e o `navigator` do user-agent usam a API `userScripts`. Sincronização ainda não existe no Chrome.

### User-agent

- `C.perfilDoUA` (`core.js`) deduz da string do user-agent o `platform`, `vendor`, `oscpu` e os Client Hints; o motor
  (`uaHeaderOps`), o `compile.js` (DNR e userScript) e o `boot.js` usam o mesmo perfil. A primeira regra de
  user-agent da lista que casa vence nos três caminhos (no userScript do Chrome, cada regra recebe as de cima em
  `antes`).
- O seletor do popup (`src/common/useragent.js`) só cria e apaga regras comuns de user-agent marcadas
  `origem: 'seletor'` (`uaAlcance`, `uaHost`); não há estado próprio. O host do alcance "site" inclui a porta, como o
  campo `host` das condições. Predefinições próprias ficam em `storage.local.uaPresets` (não sincronizam).
- O painel do DevTools é o mesmo nos dois. No Chrome, `src/chrome/background.js` atende a porta `frr-devtools` e os
  pedidos do painel; como o DNR não diz qual regra agiu, só os bloqueios (pelo `onErrorOccurred`) são confirmados e
  as demais regras vão com `prevista: true`. O `getContent` do HAR no Chrome só tem callback (`lerConteudo` no
  `panel.js` trata os dois).

### Regra: toda melhoria vale para as duas extensões

Toda funcionalidade, correção ou melhoria entra **no Firefox e no Chrome no mesmo trabalho**, com testes nos dois
(`tests/ui/chrome.e2e.js` para o Chrome). Planos em `docs/plans/` cobrem as duas versões. Ao mudar um tipo de regra,
o comportamento precisa ser mantido nos dois caminhos (`engine.js`/`background.js` e `compile.js`/`hook.js`).

Quando a API do Chrome não permite fazer igual, faça o mais próximo possível e documente a diferença no README (seção
"Versão do Chrome") e, para regras, nos avisos do `compile.js`. Não deixe uma versão sem a funcionalidade sem
perguntar antes.

Funcionalidades só do Firefox:
- a sincronização (`src/background/sync.js`): pendência antiga da regra;
- o bloqueador por listas de filtros (plano em `docs/plans/2026-12-02_bloqueador_listas_de_filtros.md`): só no
  Firefox por decisão do usuário (2026-12-02). Não replicar no Chrome sem ele pedir.

### Sincronização (Firefox)

`src/background/sync.js` faz login com Google (`identity.launchWebAuthFlow`, troca do ID token em
`POST /api/v1/sessoes` da `assistant_api`, com `provedor: GOOGLE` e `destino: EXTENSAO`; client id em
`GET /api/v1/configuracao-autenticacao`) e o ciclo `GET`/`PUT /api/v1/regras-requisicao` com versão e até 3 tentativas
em `409` (Problem Details `VERSAO_DESATUALIZADA`). Contrato v1 desde 2026-12-11 (versão 0.12.0 nas duas lojas); a API
mantém as rotas antigas (`/api/auth/google*`, `/api/regras/`) como exceção temporária até as lojas publicarem esta versão.
A junção é regra a regra em `syncmerge.js` (a mais nova vence, exclusões deixam registro). O interruptor `enabled` não
é sincronizado. O plano da integração com a API está em `docs/plans/`.

## Convenções

- Funcionalidade nova costuma subir a `version` do `manifest.json` (a do `package.json` não é usada) e atualizar o
  README, que documenta comportamento e limitações de cada tipo de regra.
- Mensagens de commit em português, no formato `tipo: descrição` (`feat:`, `build:`, `docs:`).
