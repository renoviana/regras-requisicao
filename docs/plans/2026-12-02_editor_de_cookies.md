# Painel Ferramentas no Chrome e editor de cookies

**Data:** 2026-12-02
**Status:** Proposto, aguardando aprovação

## Projetos Afetados

- [x] `regras-requisicao`, Firefox e Chrome (regra do `CLAUDE.md`: toda melhoria vale para as duas extensões)
- [ ] `assistant_api`, `assistant_model`: não mudam (cookies não sincronizam)

---

## 1. Objetivo

Ver, criar, editar, excluir, importar e exportar os cookies da aba inspecionada, como o Cookie-Editor/EditThisCookie,
dentro do painel do DevTools da extensão. Com isso o painel deixa de ser só sobre regras e passa a ser uma caixa de
ferramentas (requisições, código, resposta, cookies), então ganha outro nome.

Hoje o painel só existe no Firefox: o build do Chrome não copia `src/devtools`. Como o editor mora no painel, o plano
leva primeiro o painel atual ao Chrome e depois põe os cookies nos dois.

- **Nome novo do painel:** **Ferramentas** (proposta). A coluna **Regras** da lista e o menu de contexto que cria
  regras continuam como estão.
- **Navegação no painel:** botões **Requisições | Cookies** na barra de cima, com a última escolha lembrada (como já
  acontece com a linguagem e o modo da resposta).
- **Nos detalhes da requisição:** uma terceira aba, **Cookies**, ao lado de Código e Resposta. Ela mostra os cookies
  que a requisição enviou e os `Set-Cookie` da resposta, com **Editar** em cada um, que abre a visão Cookies filtrada
  por ele.

---

## 2. Escopo das Alterações

**Arquivos novos:**
- `src/common/cookies.js`: lógica sem API do navegador (padrão `FRRCookies` + `module.exports`)
- `src/devtools/cookies.js`: a visão Cookies do painel (tabela, formulário, importar/exportar)
- `tests/cookies.test.js`

**Arquivos alterados:**
- `manifest.json`, `src/chrome/manifest.json`: permissão `cookies`; no Chrome também `devtools_page`; `version` 0.6.0
  no commit 1 e 0.7.0 no commit 2
- `src/background/background.js`, `src/chrome/background.js`: porta `frr-devtools`, rascunho e mensagens de cookies
- `src/devtools/devtools.js` (nome da aba), `panel.html`, `panel.css`, `panel.js`
- `scripts/build-chrome.js`: copiar `src/devtools` e pôr o `shim.js` no `devtools.html` e no `panel.html`
- `tests/ui/devtools.ui.js`, `tests/ui/chrome.e2e.js`
- `README.md` (seção do painel renomeada, sem "(Firefox)"; diferenças na seção do Chrome), `PRIVACY.md`,
  `store/chrome-web-store.md` (justificativa da permissão `cookies`), `CLAUDE.md` (tirar o painel das pendências)

### 2.1 Painel no Chrome (o que já existe no Firefox)

- `devtools_page` no manifest do Chrome; o build copia `src/devtools` e injeta o `shim.js` (`browser = chrome`) nas
  duas páginas, como já faz no popup e nas opções. `browser.devtools.panels.create` e
  `devtools.network.onRequestFinished`/`getContent` existem iguais no Chrome.
- **`src/chrome/background.js` ganha o que o painel usa do background do Firefox:**
  - porta `frr-devtools`, por aba inspecionada;
  - `frr-criar-regra` e `frr-abrir-rascunho` (grava `ruleDraft` e abre as opções; as opções já tratam o rascunho).
- **Coluna Regras no Chrome:** o `declarativeNetRequest` não diz ao JS, em extensão publicada, qual regra agiu em
  cada requisição.
  - Bloqueios: já são detectados pelo `webRequest.onErrorOccurred` (`ERR_BLOCKED_BY_CLIENT`) e conferidos com o
    motor, como no aviso; vão também para a porta do painel.
  - Demais regras: o background avalia a requisição com o `engine.js` em listeners do `webRequest` que só observam
    (`onBeforeRequest`, `onSendHeaders`, `onResponseStarted`) e manda as que casam, marcadas como "prevista" (inclui
    as do hook: corpo, resposta e atraso).
  - A diferença fica no README, na seção "Versão do Chrome".
- **Service worker:** a porta aberta mantém o worker vivo enquanto o painel está aberto; ao reconectar, o painel pede
  de novo o estado (`inspecionar`), como já faz ao abrir.

### 2.2 Nome do painel

- `browser.devtools.panels.create('Ferramentas', ...)` e o `<title>` do `panel.html`; o ícone usa um PNG no Chrome
  (o SVG fica no Firefox).
- README, `CLAUDE.md` e comentários passam de "painel Regras" para "painel Ferramentas". Os nomes internos
  (`frr-devtools`, `frr-abrir-rascunho`) não mudam.

### 2.3 `src/common/cookies.js` (testável no Node)

- **Do formulário para a API:** monta os parâmetros de `cookies.set`:
  - `url` a partir de domínio, path e `secure` (`https://` + domínio sem o ponto inicial + path);
  - cookie *host-only* sai sem `domain`; o de domínio sai com o ponto;
  - `expirationDate` em segundos; sem data = cookie de sessão;
  - `sameSite`: `no_restriction` / `lax` / `strict` / `unspecified`; `SameSite=None` exige `secure`;
  - prefixos `__Secure-` e `__Host-` validados (o `__Host-` exige `secure`, path `/` e host-only).
- **Identidade de um cookie:** nome + domínio + path + `storeId` + `partitionKey`. Renomear ou mudar domínio/path cria o
  novo e só depois exclui o antigo, para não perder o cookie se o navegador recusar o novo.
- **Filtro e ordenação** da lista (nome, valor, domínio), e quais cookies valem para uma URL (domínio, path,
  `secure`), para a aba Cookies dos detalhes.
- **Importar/exportar:**
  - JSON no formato do Cookie-Editor/EditThisCookie;
  - Netscape `cookies.txt` (o que `curl -b`, `yt-dlp` e `wget` leem);
  - header `Cookie:` (`a=1; b=2`), só exportação.
- **`Set-Cookie`** lido em campos (atributos, `Expires` vs `Max-Age`), para a aba de detalhes.

### 2.4 Cookies nos backgrounds

As páginas de DevTools não têm a API `cookies`, então tudo passa pelo background, nos dois navegadores:

- Mensagens `frr-cookies` com `acao`: `listar`, `gravar`, `excluir`, `excluirTodos`, `importar`, sempre com o `tabId`
  inspecionado. Os parâmetros saem do `FRRCookies`; cada background só resolve o store e chama a API.
- **Store da aba:**
  - Firefox: `tab.cookieStoreId` (abas de contêiner e janela privativa têm o seu);
  - Chrome: `cookies.getAllCookieStores()` acha o store que contém a aba (a anônima tem outro).
- **Particionamento:**
  - Firefox: com *First-Party Isolation*, `getAll` exige `firstPartyDomain` (passar `null` traz todos); com *Total
    Cookie Protection*, `partitionKey: {}` traz também os particionados;
  - Chrome: `partitionKey` (CHIPS) existe desde a 119, e o mínimo do manifest é 120.
- A lista mostra os cookies do site da aba e, com **Incluir terceiros**, os dos hosts que aparecem nas requisições da
  lista.
- `cookies.onChanged` vai pela porta `frr-devtools` só para as abas com o painel aberto, e a visão recarrega.

### 2.5 Visão Cookies (`src/devtools/cookies.js`, a mesma nos dois)

- Tabela: nome, valor (cortado), domínio, path, expira, tamanho, `HttpOnly`, `Secure`, `SameSite`, partição; filtro
  por texto, no mesmo estilo da lista de requisições.
- Clicar numa linha abre o formulário no lugar dos detalhes (mesmo divisor e largura lembrada).
- **Novo cookie**; excluir um, os filtrados ou todos, com confirmação no próprio painel (sem `confirm()`).
- Valor: decodificado de URL e, se for JSON ou JWT, mostrado formatado só para leitura; grava o texto como está.
- **Exportar** copia para a área de transferência; **Importar** recebe o texto colado e mostra o resultado de cada
  cookie (gravado ou recusado, com o motivo).
- Menu de contexto da lista de requisições ganha **Ver cookies desta requisição**.

### 2.6 Fora do escopo (proposto para depois)

- **Tipo de regra "Cookies"** (definir/remover cookie nas requisições que casam). Hoje dá para fazer com *Modificar
  headers*; vale um plano próprio se for usado.
- **Sincronização no Chrome:** continua pendente (está no `CLAUDE.md`); cookies não entram na sincronização em nenhum.

---

## 3. Fluxo

```
Painel (visão Cookies / aba Cookies) ─▶ runtime.sendMessage({type: 'frr-cookies', acao, tabId, ...})
                                         background (Firefox ou Chrome): URL da aba + store (+ partição)
                                         ─▶ cookies.getAll / set / remove  (FRRCookies monta e valida)
                                      ◀─ {cookies} ou {erro por cookie}
cookies.onChanged ─▶ background ─▶ porta frr-devtools (abas com o painel aberto) ─▶ visão recarrega
```

---

## 4. Competência

| Pedaço | Onde mora |
|---|---|
| Validação, conversão para `cookies.set`, import/export, `Set-Cookie` | `src/common/cookies.js` |
| Store da aba, particionamento, API `cookies`, `onChanged`, porta do painel | os dois backgrounds |
| Regras que agiram em cada requisição no Chrome | `src/chrome/background.js` (com o `engine.js`) |
| Tabela, formulário, filtro, aba Cookies dos detalhes | `src/devtools/cookies.js` e `panel.js` |

---

## 5. Decisões e Riscos

- **Ordem:** primeiro o painel atual no Chrome (um commit), depois renomear e os cookies nos dois (outro commit). Assim
  o porte é testado sozinho antes de crescer.
- **Coluna Regras no Chrome é aproximada** para as regras de DNR (o motor prevê, o Chrome não confirma). Os bloqueios
  são confirmados. Fica escrito no README.
- **Nome "Ferramentas":** em português, como o resto da interface. Alternativas: "Dev", "Toolkit".
- **Permissão `cookies` obrigatória, não opcional.** Já temos `<all_urls>`, e nem o Firefox nem o Chrome mostram aviso
  novo por `cookies`; conferir na atualização da extensão instalada. Se aparecer pedido de permissão, troco para
  `optional_permissions`, pedida no primeiro uso da visão Cookies.
- **Privacidade:** cookies são lidos e gravados só no navegador, nunca enviados, nem pela sincronização. O
  `PRIVACY.md` e a justificativa da loja do Chrome dizem isso.
- **Exportar expõe sessões de login:** vai só para a área de transferência, com um aviso curto.
- **`HttpOnly` é editável** pela extensão (a API permite); o formulário mostra o campo normalmente.
- **Cookie recusado pelo navegador:** a validação local pega o comum; o erro da API aparece no cookie, sem derrubar
  os outros na importação.
- **Contêineres, janela privativa e anônima** têm stores próprios: o editor sempre usa o da aba inspecionada.

---

## 6. Testes

- **`tests/cookies.test.js`:**
  - formulário → parâmetros de `cookies.set` (host-only, domínio, sessão, `sameSite`, prefixos);
  - validação dos erros comuns;
  - ida e volta de JSON e `cookies.txt`; exportação do header `Cookie`;
  - leitura de `Set-Cookie`;
  - quais cookies valem para uma URL.
- **`tests/ui/devtools.ui.js`** (o `browser.*` falso ganha cookies em memória):
  - nome da aba;
  - visão Cookies: listar, criar, editar (inclusive renomear), excluir, filtrar, importar com um cookie recusado;
  - aba Cookies dos detalhes e o atalho Editar;
  - recarga com um `onChanged` simulado.
- **`tests/ui/chrome.e2e.js`:**
  - o `dist/chrome` tem o painel registrado e o background responde à porta `frr-devtools` e ao rascunho;
  - `frr-cookies`: gravar um cookie e conferir que o servidor local o recebe; excluir e conferir que some.
- **Manual:**
  - Firefox: aba de contêiner, janela privativa, cookie particionado de iframe de terceiro e FPI ligado;
  - Chrome: painel aberto (lista, coluna Regras, menu, detalhes, cookies) e janela anônima.
- Durante o trabalho, só os testes acima; `npm test` e `npm run lint` uma vez no fim, antes de cada commit.

---

## 7. Checklist

- [x] **Commit 1, painel no Chrome:** manifest, build, porta e rascunho no background, coluna Regras, README, testes
- [x] **Commit 2, cookies:**
  - painel renomeado para Ferramentas (aba, título, README, `CLAUDE.md`);
  - `src/common/cookies.js` e testes;
  - mensagens de cookies e `onChanged` nos dois backgrounds;
  - visão Cookies, aba Cookies nos detalhes e item no menu de contexto;
  - permissão `cookies` nos dois manifests; `version` 0.7.0;
  - README, `PRIVACY.md`, guia da loja e `CLAUDE.md` (painel sai das pendências).
- [ ] Conferência manual no Firefox e no Chrome
- [ ] `npm test` e `npm run lint` passando
- [ ] Commits na `main`
