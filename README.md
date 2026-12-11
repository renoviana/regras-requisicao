# Regras de Requisição (Firefox)

Extensão do Firefox para criar regras sobre requisições HTTP, com os 10 tipos do Requestly:

| Tipo | Como funciona |
|---|---|
| Redirecionar requisição | `webRequest.onBeforeRequest` → `redirectUrl`; grupos do regex/wildcard viram `$1`, `$2`… |
| Substituir texto | Troca texto ou regex na URL e redireciona |
| Parâmetro de query | Adicionar/definir, remover, remover todos |
| Modificar corpo da requisição | Hook de `fetch`/`XMLHttpRequest` no mundo da página (`world: "MAIN"`) |
| Modificar resposta | `webRequest.filterResponseData` (só existe no Firefox), para qualquer tipo de requisição |
| Modificar headers | `onBeforeSendHeaders` / `onHeadersReceived`: definir, adicionar, remover |
| User-Agent | Header `User-Agent` + `navigator.userAgent`/`appVersion` na página, com predefinições, e o resto coerente com o navegador do valor (ver abaixo) |
| Inserir scripts | JS ou CSS, código ou URL, no início ou após o DOM; remove o CSP das páginas onde casa |
| Cancelar requisição | `{cancel: true}` |
| Atrasar requisições | Listener bloqueante que devolve uma Promise (até 60 s) |

## Bloqueador por listas de filtros (só Firefox)

Bloqueia anúncios e rastreadores com as listas do uBlock Origin e da EasyList, numa implementação própria (sem código
do uBO). Fica **desligado** até você ligar: no popup (seção **Bloqueador**) ou nas opções (**Bloqueador**, na barra
lateral).

- **Listas:** EasyList, EasyPrivacy, uBlock filters e a lista de Peter Lowe vêm ligadas; uBlock filters – Privacy e
  EasyList Portuguese, desligadas. Dá para adicionar qualquer lista pelo endereço. Elas se atualizam sozinhas a cada
  4 dias (ou no prazo do `! Expires:` da lista), e há **Atualizar** em cada uma.
- **Meus filtros:** filtros seus, na mesma sintaxe.
- **Sites liberados:** o bloqueador não age neles nem nos subdomínios. No popup, **Liberar** faz isso para o site da
  aba.
- **Popup:** quantos endereços foram bloqueados na aba desde a última navegação.
- **Painel Ferramentas:** a coluna Regras mostra a lista e o filtro que bloqueou cada requisição.

**Filtros de rede suportados:** `||dominio^`, `|` no início e no fim, `*`, `^`, `/regex/`, exceções `@@`, os tipos
(`$script`, `$image`, `$stylesheet`, `$xmlhttprequest`, `$subdocument`, `$font`, `$media`, `$websocket`, `$ping`,
`$object`, `$other` e as negações `~`), `$third-party`/`$first-party`, `$domain=`, `$method=`, `$important`,
`$match-case`, `$badfilter` e o formato hosts (`0.0.0.0 dominio`).

**Ocultar elementos:** `##seletor`, `site.com##seletor`, `exemplo.*##seletor`, exceções `#@#`, `$generichide`,
`$specifichide` e `$elemhide`. O CSS entra com origem de usuário, que a página não sobrescreve. Os seletores
genéricos são pedidos conforme as classes e ids que aparecem na página.

**Fora desta versão:**
- scriptlets (`##+js`), filtros procedurais (`:has-text`, `:upward`…), `#?#`, `#$#` e filtros de HTML (`##^`);
- `$redirect`, `$removeparam`, `$csp`, `$header`, `$popup` e o bloqueio da página principal (`$document`): o filtro
  com uma dessas opções é descartado inteiro, para não bloquear mais do que deveria. Cada lista mostra quantos filtros
  foram ignorados e por quê (passe o mouse sobre a contagem);
- o seletor de elemento.

**Como decide:**
- **Antes das regras:** o bloqueador roda antes das suas regras, e o que ele bloqueia não chega a elas. O aviso de
  bloqueio no canto da página continua só para as regras de *Cancelar requisição*.
- **Página principal:** a navegação da aba nunca é bloqueada, só os recursos da página e os frames.
- **Terceiros:** o domínio é comparado sem a Public Suffix List completa (os dois últimos rótulos, ou três em sufixos
  como `com.br`).
- **Desempenho:** com as listas padrão são ~140 mil filtros, compilados em menos de meio segundo ao iniciar o
  navegador. Cada requisição custa dezenas de microssegundos (`node tests/filtros.bench.js` mede).

## Seletor de user-agent (popup)

No popup, a seção **User-Agent** troca o user-agent com um clique, sem montar regra:

- **Só este site** (o host da aba, com a porta) ou **Todos os sites**. A escolha do site vence a geral.
- A lista traz mais de 30 predefinições, em grupos:
  - **Desktop:** Windows (Chrome, Edge, Firefox, Opera), macOS (Safari, Chrome, Edge, Firefox), Linux (Chrome,
    Firefox) e ChromeOS;
  - **Celular e tablet:** Android (Chrome, Samsung Internet, Firefox, Edge), tablet Android, iPhone (Safari, Chrome,
    Firefox) e iPad;
  - **Robôs e ferramentas:** Googlebot (desktop e smartphone), Bingbot, as prévias de link do Facebook, do Twitter/X e
    do WhatsApp, curl, Wget e Python (requests);
  - **Outros:** Smart TV Samsung, PlayStation 5 e Internet Explorer 11;
  - **Próprias:** as criadas no editor de uma regra de User-Agent nas opções (**Salvar o valor como predefinição**).
- **Padrão do navegador** (ou "Como em todos os sites", no alcance do site) desfaz a escolha.
- Depois de trocar, **Recarregar a aba**: o `navigator` só muda numa página nova. O topo da seção diz o que vale na
  aba, inclusive uma regra de user-agent feita à mão, e o ícone mostra **UA** nas abas onde um user-agent trocado vale.
- Cada escolha vira uma regra comum de User-Agent, marcada **seletor** na lista das opções. Por isso ela vale no
  Firefox e no Chrome, aparece no painel do DevTools e sincroniza entre computadores como as outras.
- Com várias regras de user-agent que casam, vale a **primeira da lista** (no header, na página e no Chrome). As do
  seletor ficam no topo: as de site primeiro, depois a geral.

**Coerência:** trocar só o header e o `navigator.userAgent` entrega a troca. Toda regra de User-Agent (do seletor ou
manual) deduz do valor o navegador e o sistema e ajusta também:

- `navigator.platform`, `navigator.vendor` e, no Firefox, `navigator.oscpu`;
- Client Hints: posando de Chrome ou Edge, os headers `Sec-CH-UA`, `Sec-CH-UA-Mobile` e `Sec-CH-UA-Platform` e o
  `navigator.userAgentData` (com `getHighEntropyValues`) passam a ter a marca, a versão e a plataforma do valor; os
  Client Hints de alta entropia saem. Posando de Safari, Firefox ou de um robô, os headers `Sec-CH-UA*` saem e o
  `navigator.userAgentData` fica `undefined`.

Sites que detectam o navegador por outros meios (fontes, WebGL, comportamento de CSS) continuam sabendo o navegador
real: o seletor troca o que é declarado, não esconde o navegador. As versões das predefinições (`src/common/types.js`)
precisam ser conferidas a cada versão da extensão: versão velha vira sinal de robô em alguns sites.

## Condições, exceções e aviso

Toda regra tem uma ou mais **condições**, e vale quando *qualquer uma* (OU) ou *todas* (E) casarem. Cada condição
compara URL, host ou path com *é igual a*, *contém*, *regex* (`/padrão/flags`) ou *wildcard* (`*`), contra um alvo:

- **Requisição:** a URL pedida;
- **Página:** o site aberto na aba (o topo da cadeia de frames, também para requisições de iframes).

As **exceções** (whitelist) usam o mesmo formato: se qualquer uma casar, a regra não vale. Exemplo: bloquear `ads`
em todo lugar, menos no site xpto, é uma regra *Cancelar* com a condição *Requisição · URL contém `ads`* e a exceção
*Página · Host contém `xpto`*.

Há filtros opcionais de tipo de recurso e de método. O testador da página de edição aceita a URL da requisição e a da
página, e diz qual exceção impediu a regra. Regras salvas no formato antigo (uma condição só) são convertidas ao
carregar.

Quando uma regra *Cancelar* bloqueia algo, aparece um aviso por 5 s no canto superior direito da página (desligável
por regra). Bloqueios seguidos entram no mesmo aviso, e os que acontecem antes de a página carregar aparecem assim que
ela estiver pronta. O bloqueio da própria página (documento principal) não gera aviso, porque não há página onde
mostrar. O aviso usa um shadow root fechado, então o CSS do site não o afeta.

## Instalar para desenvolvimento

1. Firefox 128 ou mais novo.
2. `about:debugging#/runtime/this-firefox` → **Carregar extensão temporária** → escolha o `manifest.json`.

Ou, com Node:

```bash
npm install
```

```bash
npm start
```

A extensão temporária some quando o Firefox fecha. Para uso fixo, assine como *unlisted* no AMO (`web-ext sign`),
porque o Firefox comum só instala extensão assinada, ou use o Firefox Developer Edition/Nightly com
`xpinstall.signatures.required = false`.

## Testes

```bash
npm run test:setup   # uma vez por máquina: baixa o Chromium do Playwright
npm test
```

```bash
npm run lint
```

Os testes cobrem o motor (`src/common/core.js`, `src/common/engine.js`) e o hook de página (`src/page/hook.js`, num
`vm` com `fetch`/XHR falsos). O `tests/ui/options.ui.js` abre a página de opções no Chromium (Playwright) com um
`browser.*` falso e cria e salva uma regra de cada tipo, monta o caso "ads com exceção do xpto" e confere o aviso de bloqueio. O bloqueador tem um teste no Firefox de verdade, fora do `npm test`
(precisa do Selenium: `pip install selenium`):

```bash
python tests/firefox/e2e.py
```

As demais APIs do Firefox (filterResponseData, os content scripts das regras) não têm teste automático: confira no
navegador.

## Estrutura

```
manifest.json            MV2: webRequestBlocking + filterResponseData
src/common/core.js       casamento de URL e transformação de corpo (sem API do navegador)
src/common/engine.js     decide o que fazer com cada requisição/header (sem API do navegador)
src/common/types.js      tipos de regra, modelo inicial, predefinições de user-agent
src/common/useragent.js  seletor de user-agent do popup (regras marcadas "seletor")
src/common/syncmerge.js  junção das regras entre computadores (sem API do navegador)
src/background/          liga o motor ao webRequest e registra os scripts de página
src/background/sync.js   login com Google e sincronização pela assistant_api
src/content/boot.js      mundo isolado: user-agent da página, inserir scripts, passa regras ao hook
src/content/toast.js     aviso de bloqueio no canto da página
src/common/filtros.js    bloqueador: leitura das listas, índices e decisão (sem API do navegador)
src/common/listas.js     bloqueador: listas padrão e configuração inicial
src/background/bloqueador.js  bloqueador: baixa e atualiza as listas, compila, decide e injeta o CSS
src/content/cosmetico.js bloqueador: pede o CSS de ocultar elementos e acompanha classes e ids
src/common/cookies.js    editor de cookies: validação, importar/exportar e o serviço dos dois backgrounds
src/devtools/            painel "Ferramentas" do DevTools (requisições e cookies), nos dois navegadores
src/page/hook.js         mundo da página: troca o corpo de fetch/XHR
src/popup/, src/options/ interface
```

## Por que Manifest V2

No Firefox, o MV2 continua suportado e é o caminho mais simples para o `webRequestBlocking` com background
persistente: as regras ficam em memória e o atraso e o `filterResponseData` não dependem de acordar um event page.
O MV3 do Firefox também tem essas APIs; migrar é trocar o background por event page e recarregar as regras no
início de cada listener.

## Limitações conhecidas

- **Corpo da requisição:** só o que a página envia por `fetch`/XHR com corpo em texto. Submit de formulário HTML,
  `sendBeacon`, `FormData`, `Blob` e stream passam sem alteração: o `webRequest` não permite mudar o corpo.
- **Resposta:** o status HTTP não muda. *Procurar e trocar* e *mesclar JSON* leem a resposta como UTF-8. Respostas
  servidas por service worker não passam pelo `webRequest`.
- **Inserir scripts:** o CSP do header é removido, mas o CSP de `<meta http-equiv>` continua valendo.
- **Userscripts (Tampermonkey):** cole o script em **Nova regra** → **Userscript**, ou escolha o arquivo `.user.js`
  em **Importar**. O cabeçalho `==UserScript==` vira uma regra de Inserir scripts, aberta no editor para revisar antes
  de salvar, nos dois navegadores:
  - `@name` → nome; `@match` e `@include` → condições (match pattern, glob ou `/regex/`); `@exclude` e
    `@exclude-match` → exceções; `@run-at document-start` → início do documento, os demais → após o DOM;
  - `@require` → scripts por URL antes do código, sem ordem garantida;
  - não há as funções `GM_*`: o script roda na própria página, como um `@grant none`. Se ele pede alguma, a importação
    avisa. `@resource` e `@connect` são ignorados.
- **Map Local** (arquivo local) não existe: use *Modificar resposta* com o conteúdo do arquivo.
- Redirecionamentos encadeados param em 10 por requisição, para uma regra que reescreve a própria saída não laçar.

## Versão do Chrome

```bash
npm run build:chrome
```

O **bloqueador por listas de filtros** não existe no Chrome, por decisão: no Manifest V3 as listas teriam de virar
regras do `declarativeNetRequest`, que tem limite de regras (a EasyList sozinha passa dele). A sincronização também é
só do Firefox.

Gera `dist/chrome` (pasta para carregar) e `dist/regras-requisicao-chrome.zip`. No Chrome: `chrome://extensions` →
ligue o **Modo do desenvolvedor** → **Carregar sem compactação** → escolha `dist/chrome`. Para **Inserir scripts**,
abra **Detalhes** da extensão e ligue **Permitir scripts do usuário**.

O código é o mesmo; o que muda fica em `src/chrome/`. O Chrome só aceita Manifest V3, que não deixa a extensão decidir
cada requisição em JavaScript, então as regras são traduzidas:

| Tipo | No Chrome |
|---|---|
| Cancelar, redirecionar, parâmetro de query, headers, user-agent (header) | Regras de sessão do `declarativeNetRequest` (`src/chrome/compile.js`) |
| Substituir texto | `declarativeNetRequest`, mas vale em toda URL que contém o texto (as condições de requisição não restringem) e troca só a 1ª ocorrência |
| Modificar resposta, corpo da requisição, atraso | Hook de `fetch`/XHR na página (`src/chrome/hook.js`): só o que a página pede por JavaScript |
| Inserir scripts, `navigator` do user-agent (`userAgent`, `platform`, `vendor`, `userAgentData`) | API `userScripts` (precisa do interruptor acima); o CSP sai pelo `declarativeNetRequest` |
| Aviso de bloqueio | `webRequest.onErrorOccurred` (`ERR_BLOCKED_BY_CLIENT`), confirmado contra as nossas regras |
| Coluna **Regras** do painel do DevTools | Bloqueios confirmados como acima; as demais regras o motor prevê (`webRequest` só observando) e aparecem com borda tracejada, como "prevista" |

- **Condição e exceção de página:** o background acompanha a URL de cada aba e recompila as regras com `tabIds` /
  `excludedTabIds`. Requisições fora de abas (service workers) não veem a página, e as primeiras requisições logo depois
  de trocar de página podem escapar.
- **Exceção de requisição:** vira uma regra `allow` logo acima da regra. Como o Chrome aplica uma ação por requisição,
  ela também libera as regras abaixo desta na lista.
- **Uma ação por requisição:** regras de URL não se encadeiam; vale a mais alta da lista (a ordem da lista é a
  prioridade).
- **E com duas condições de requisição** não existe no `declarativeNetRequest`: a regra fica sem efeito.
- **Regex:** o Chrome usa RE2 (sem lookahead, lookbehind e `\1`).
- **Painel do DevTools:** o `declarativeNetRequest` não conta à extensão publicada qual regra agiu numa requisição.
  Fora os bloqueios, a coluna **Regras** mostra o que o motor prevê, sem confirmação. O service worker dorme quando
  fica parado; o painel reconecta a porta sozinho.
- Uma regra que o Chrome recusa não derruba as outras: o erro aparece na página de opções, na seção **No Chrome**, junto
  com os avisos acima que valem para a regra.

`tests/chrome-compile.test.js` confere a tradução. `tests/ui/chrome.e2e.js` carrega `dist/chrome` no Chromium, liga
"Permitir scripts do usuário" pela tela de extensões e confere cada tipo de regra contra um servidor local.

## Painel "Ferramentas" no DevTools (Firefox e Chrome)

Abra o DevTools (F12) e a aba **Ferramentas**, ao lado de Network. No alto, **Requisições** e **Cookies** trocam a
ferramenta (a última escolha fica lembrada). O Firefox e o Chrome não deixam extensões acrescentarem itens ao menu de
contexto da aba Network, por isso o painel é próprio.

### Requisições

- **Lista de requisições:** mostra as requisições da aba inspecionada (`devtools.network.onRequestFinished`), com
  método, status, tipo, URL, tamanho e tempo, e um filtro por URL. Ela limpa ao navegar, como a aba Network, a não
  ser com **Preservar ao navegar**.
- **Filtro da aba Rede (Firefox):** o filtro de texto ou de tipo da aba Rede do DevTools também esconde as requisições
  deste painel, e a extensão não consegue ler esse filtro. Com a lista vazia, o painel lembra disso.
- **Coluna Regras:** mostra as regras que agiram em cada requisição. O background as avisa por uma porta
  (`frr-devtools`), só para abas com o painel aberto. As requisições **bloqueadas** não chegam ao HAR do DevTools e
  entram na lista só por esse aviso, em vermelho.
- **Botão direito numa requisição:**
  - **Bloquear esta URL** (casa a URL com qualquer query) e **Bloquear o domínio** criam a regra na hora;
  - **Editar resposta** abre o editor já com o corpo que veio (JSON formatado) e o Content-Type;
  - **Redirecionar**, **Modificar headers**, **Editar corpo da requisição** (só com corpo: POST, PUT, PATCH,
    DELETE) e **Atrasar** abrem o editor com a regra montada;
  - **Ver cookies desta requisição** (abre a aba Cookies dos detalhes);
  - **Copiar URL**.
- **Revisão no editor:** o painel manda o rascunho ao background (`frr-abrir-rascunho`), que o guarda em `ruleDraft` e
  abre as opções. Ali a regra aparece como nova, ainda não salva, para você revisar.
- **Detalhes da requisição** (o que era o request2code): clicar numa requisição abre, ao lado da lista, as abas:
  - **Código:** a requisição pronta em **Python** (`requests`), **JS** (`fetch`), **cURL**, **PHP** (`curl_*`) e **Go**
    (`net/http`), com realce e Copiar. Trata JSON, form-urlencoded, multipart e texto, e põe os cookies à parte
    (`cookies=` no Python, `-b` no cURL). Os conversores ficam em `src/devtools/converters.js`.
  - **Resposta:** status, tipo e a resposta em **Formatado**, **Árvore** (JSON, com nós que abrem e fecham) ou **Raw**,
    com Copiar. Para uma requisição bloqueada, diz qual regra a bloqueou.
  - **Cookies:** os cookies que a requisição enviou (header `Cookie`) e os que a resposta mandou gravar
    (`Set-Cookie`, com os atributos). **Editar** abre o cookie na visão Cookies; se ele não existir no navegador,
    abre um cookie novo já preenchido.
  - A linguagem, o modo da resposta e a largura da lista (o divisor arrasta) ficam lembrados neste navegador.
- **Filtro por tipo:** Tudo, XHR/Fetch, JS, CSS, Img, Doc e Outro, somado ao filtro por URL.
- **Diferenças em relação ao request2code:**
  - os headers do HTTP/2 (`:authority`…) e o `Content-Length` não vão para o código;
  - o fetch lê a resposta como texto e só tenta JSON depois;
  - o realce acha o comentário mesmo quando o mesmo símbolo aparece antes dentro de uma string;
  - a interface é só em português.

### Cookies

Um editor de cookies como o Cookie-Editor/EditThisCookie, para a aba inspecionada:

- **Lista:** nome, valor, domínio, path, expiração, tamanho e atributos (HttpOnly, Secure, SameSite, Particionado),
  com filtro por nome, valor ou domínio. Mostra os cookies do site da aba e dos subdomínios; **Incluir terceiros**
  soma os dos outros sites que aparecem na lista de requisições. Atualiza sozinha quando um cookie muda.
- **Editar e criar:** clicar num cookie abre o formulário (nome, valor, domínio e "só este host", path, expiração ou
  sessão, SameSite, Secure, HttpOnly). O valor aparece também decodificado (URL, JSON formatado, JWT). A validação
  pega os erros comuns antes de gravar (`SameSite=None` sem Secure, prefixos `__Secure-` e `__Host-`, nome com
  espaço). Mudar nome, domínio ou path cria o cookie novo e só depois tira o antigo.
- **Excluir** um cookie ou **os listados** (o filtro define quais), com confirmação no próprio botão.
- **Exportar** copia os cookies listados como JSON (formato do Cookie-Editor), `cookies.txt` (Netscape, o que
  `curl -b`, `wget` e `yt-dlp` leem) ou header `Cookie`. **Importar** aceita esses formatos; o header vai para o site
  da aba. O resultado aparece cookie a cookie.
- **Store da aba:** abas de contêiner e janela privativa (Firefox) e janela anônima (Chrome) têm cookies próprios: o
  editor sempre usa os da aba inspecionada.
- **Partição:** no Firefox aparecem também os cookies particionados (Total Cookie Protection) e os de First-Party
  Isolation. No Chrome, os particionados (CHIPS) da partição do site da aba.
- O painel não tem a API `cookies`: tudo passa pelo background (mensagem `frr-cookies`), com a mesma lógica nos dois
  navegadores (`src/common/cookies.js`). Os cookies nunca saem do navegador.

`tests/ui/devtools.ui.js` testa o painel, a visão Cookies e o rascunho nas opções, com as APIs de DevTools e de cookies
simuladas. `tests/cookies.test.js` testa a validação, a importação/exportação e o serviço do background;
`tests/ui/chrome.e2e.js` grava, renomeia, importa e exclui cookies com a API real do Chrome.

## Sincronização entre computadores (Firefox)

Opcional, pela janela **Sincronização** da página de opções. As regras ficam na `assistant_api`
(`https://renoviana.com.br`, plano `2026-12-01_regras_extensao_sincronizadas.md` lá e no `assistant_model`).

- **Login:** "Entrar com Google".
  - Antes do login, o Firefox (140 ou mais novo) pede a permissão de envio de dados: o manifest declara como
    opcionais em `data_collection_permissions` as categorias `authenticationInfo` (o login do Google) e
    `personallyIdentifyingInfo` (o e-mail que vem nele). Sem ela, o login não acontece. Se ela for retirada em
    `about:addons`, a sincronização para de falar com o servidor e pede para entrar de novo.
  - A extensão lê o client id em `<servidor>/api/auth/google/config`. É o mesmo client do botão do Garimpo e do
    `/login` da API.
  - Ela pede um ID token ao Google por `identity.launchWebAuthFlow` e confere o `nonce` na volta.
  - Depois troca o ID token em `POST /api/auth/google` pela **sessão da extensão**. Essa sessão só abre
    `/api/regras/` e fica presa ao token da API que você já tem; nenhum token novo é emitido.
- **Antes do primeiro login:**
  - No Google Cloud, cadastre no client do Garimpo, em *URIs de redirecionamento autorizados*, a URL mostrada na
    janela (`https://<id>.extensions.allizom.org/`). Ela vem do id da extensão e é a mesma em todo computador.
  - No servidor, o seu e-mail precisa estar em `GOOGLE_LOGIN_USUARIOS`.
- **Junção regra por regra** (`syncmerge.js`):
  - cada regra guarda a hora da última alteração, e a mais nova vence;
  - uma regra excluída deixa um registro de exclusão, para não voltar de outro computador;
  - duas máquinas editando regras diferentes não perdem nada.
- **Ciclo:**
  - `GET /api/regras/`, junta com o local, grava no local o que mudou e faz `PUT` com a versão lida.
  - Com `409` (outro computador gravou no meio), baixa de novo e junta, até 3 vezes.
  - Roda ao entrar, ao abrir o navegador, a cada 5 min e 2 s depois de cada alteração.
- **Sessão recusada (`401`):** a sessão some, e a janela pede "Entre de novo com o Google". Isso acontece depois de
  180 dias, ou se o token da API foi trocado.
- O interruptor geral (**Ativo**) não sincroniza: pausar num computador não pausa nos outros.
- A versão do Chrome ainda não tem sincronização.

`tests/sync.test.js` simula dois computadores contra uma API falsa, com a mesma regra de versão do servidor.

## Privacidade

Sem a sincronização, a extensão não envia nada. Com ela, as regras vão para a sua `assistant_api`. Política completa:
https://renoviana.com.br/privacidade/regras-requisicao (o mesmo texto está em [PRIVACY.md](PRIVACY.md)).
