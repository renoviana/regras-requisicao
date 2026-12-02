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
| User-Agent | Header `User-Agent` + `navigator.userAgent`/`appVersion` na página, com predefinições |
| Inserir scripts | JS ou CSS, código ou URL, no início ou após o DOM; remove o CSP das páginas onde casa |
| Cancelar requisição | `{cancel: true}` |
| Atrasar requisições | Listener bloqueante que devolve uma Promise (até 60 s) |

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
npm test
```

```bash
npm run lint
```

Os testes cobrem o motor (`src/common/core.js`, `src/common/engine.js`) e o hook de página (`src/page/hook.js`, num
`vm` com `fetch`/XHR falsos). O `tests/ui/options.ui.js` abre a página de opções no Chromium (Playwright) com um
`browser.*` falso e cria e salva uma regra de cada tipo, monta o caso "ads com exceção do xpto" e confere o aviso de bloqueio. As APIs do navegador (webRequest, filterResponseData, content scripts) não têm teste
automático: confira no Firefox.

## Estrutura

```
manifest.json            MV2: webRequestBlocking + filterResponseData
src/common/core.js       casamento de URL e transformação de corpo (sem API do navegador)
src/common/engine.js     decide o que fazer com cada requisição/header (sem API do navegador)
src/common/types.js      tipos de regra, modelo inicial, user-agents
src/common/syncmerge.js  junção das regras entre computadores (sem API do navegador)
src/background/          liga o motor ao webRequest e registra os scripts de página
src/background/sync.js   login com Google e sincronização pela assistant_api
src/content/boot.js      mundo isolado: user-agent da página, inserir scripts, passa regras ao hook
src/content/toast.js     aviso de bloqueio no canto da página
src/devtools/            painel "Regras" do DevTools (lista de requisições e menu de contexto), nos dois navegadores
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
- **Map Local** (arquivo local) não existe: use *Modificar resposta* com o conteúdo do arquivo.
- Redirecionamentos encadeados param em 10 por requisição, para uma regra que reescreve a própria saída não laçar.

## Versão do Chrome

```bash
npm run build:chrome
```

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
| Inserir scripts, `navigator.userAgent` | API `userScripts` (precisa do interruptor acima); o CSP sai pelo `declarativeNetRequest` |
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

## Painel "Regras" no DevTools (Firefox e Chrome)

Abra o DevTools (F12) e a aba **Regras**, ao lado de Network. O Firefox e o Chrome não deixam extensões
acrescentarem itens ao menu de contexto da aba Network, por isso o painel é próprio:

- **Lista de requisições:** mostra as requisições da aba inspecionada (`devtools.network.onRequestFinished`), com
  método, status, tipo, URL, tamanho e tempo, e um filtro por URL. Ela limpa ao navegar, como a aba Network, a não
  ser com **Preservar ao navegar**.
- **Coluna Regras:** mostra as regras que agiram em cada requisição. O background as avisa por uma porta
  (`frr-devtools`), só para abas com o painel aberto. As requisições **bloqueadas** não chegam ao HAR do DevTools e
  entram na lista só por esse aviso, em vermelho.
- **Botão direito numa requisição:**
  - **Bloquear esta URL** (casa a URL com qualquer query) e **Bloquear o domínio** criam a regra na hora;
  - **Editar resposta** abre o editor já com o corpo que veio (JSON formatado) e o Content-Type;
  - **Redirecionar**, **Modificar headers**, **Editar corpo da requisição** (só com corpo: POST, PUT, PATCH,
    DELETE) e **Atrasar** abrem o editor com a regra montada;
  - **Copiar URL**.
- **Revisão no editor:** o painel manda o rascunho ao background (`frr-abrir-rascunho`), que o guarda em `ruleDraft` e
  abre as opções. Ali a regra aparece como nova, ainda não salva, para você revisar.
- **Detalhes da requisição** (o que era o request2code): clicar numa requisição abre, ao lado da lista, as abas:
  - **Código:** a requisição pronta em **Python** (`requests`), **JS** (`fetch`), **cURL**, **PHP** (`curl_*`) e **Go**
    (`net/http`), com realce e Copiar. Trata JSON, form-urlencoded, multipart e texto, e põe os cookies à parte
    (`cookies=` no Python, `-b` no cURL). Os conversores ficam em `src/devtools/converters.js`.
  - **Resposta:** status, tipo e a resposta em **Formatado**, **Árvore** (JSON, com nós que abrem e fecham) ou **Raw**,
    com Copiar. Para uma requisição bloqueada, diz qual regra a bloqueou.
  - A linguagem, o modo da resposta e a largura da lista (o divisor arrasta) ficam lembrados neste navegador.
- **Filtro por tipo:** Tudo, XHR/Fetch, JS, CSS, Img, Doc e Outro, somado ao filtro por URL.
- **Diferenças em relação ao request2code:**
  - os headers do HTTP/2 (`:authority`…) e o `Content-Length` não vão para o código;
  - o fetch lê a resposta como texto e só tenta JSON depois;
  - o realce acha o comentário mesmo quando o mesmo símbolo aparece antes dentro de uma string;
  - a interface é só em português.

`tests/ui/devtools.ui.js` testa o painel e o rascunho nas opções, com a API de DevTools simulada.

## Sincronização entre computadores (Firefox)

Opcional, pela janela **Sincronização** da página de opções. As regras ficam na `assistant_api`
(`https://renoviana.com.br`, plano `2026-12-01_regras_extensao_sincronizadas.md` lá e no `assistant_model`).

- **Login:** "Entrar com Google".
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
