# Bloqueador por listas de filtros (no estilo do uBlock Origin)

**Data:** 2026-12-02
**Status:** Implementado em 2026-12-02 (versão 0.11.0)

## Projetos Afetados

- [x] `regras-requisicao`, **só o Firefox** (decisão do usuário em 2026-12-02; ver 1.2)
- [ ] `assistant_api`, `assistant_model`: não mudam (a configuração do bloqueador não sincroniza nesta versão)

---

## 1. Objetivo

Trazer para a extensão as duas funções centrais do uBlock Origin, com código nosso:

- **Listas de filtros:** assinar EasyList, EasyPrivacy, os filtros do uBlock e a lista de Peter Lowe (e outras por
  URL), mais uma área **Meus filtros**. As requisições que casam com um filtro de rede são bloqueadas.
- **Ocultar elementos:** os filtros cosméticos das mesmas listas (`##.anuncio`, `site.com##.banner`, exceções `#@#`)
  escondem os elementos da página.

### 1.1 Decisões

| Decisão | Escolha |
|---|---|
| Escopo desta versão | Listas de filtros de rede e ocultar elementos. Seletor de elemento, scriptlets (`##+js`), filtros procedurais e interruptor por site completo ficam para depois (seção 8) |
| Navegadores | **Só o Firefox.** O Chrome não ganha o bloqueador (1.2) |
| Código do uBO | **Escrito do zero.** O uBO é GPLv3; não copiamos código dele, só seguimos a sintaxe pública dos filtros (ABP/uBO). As listas são baixadas pelo navegador, não vão no pacote |

### 1.2 Exceção à regra "toda melhoria vale para as duas extensões"

O usuário decidiu que o bloqueador é só do Firefox. No Chrome (MV3) as listas teriam de virar regras do
`declarativeNetRequest`, com limite de cerca de 30 mil regras dinâmicas (a EasyList sozinha passa disso) ou rulesets
compilados no build. Fica registrado:

- no `CLAUDE.md`, junto da pendência da sincronização (funcionalidades só do Firefox);
- no README, seção "Versão do Chrome";
- nas opções do Chrome, a seção do bloqueador não aparece.

---

## 2. Escopo das Alterações

**Arquivos novos:**
- `src/common/filtros.js` (sem API do navegador): lê as listas, monta os índices e responde "esta requisição é
  bloqueada por qual filtro?" e "que CSS esconder nesta página?"
- `src/background/bloqueador.js`: baixa e atualiza as listas, guarda no storage, recompila quando algo muda e atende os
  pedidos de CSS dos content scripts
- `src/content/cosmetico.js`: no `document_start`, pede o CSS da página ao background e acompanha as classes e ids que
  aparecem (filtros genéricos, 4.3)
- `tests/filtros.test.js`, `tests/fixtures/filtros-*.txt`
- `tests/firefox/e2e.py` (opcional, fora do `npm test`): o primeiro teste automático no Firefox real (6)

**Arquivos alterados:**
- `manifest.json`: permissões `alarms`, `unlimitedStorage`, `webNavigation`; `bloqueador.js` no background; versão
- `src/background/background.js`: consulta o bloqueador no `onBeforeRequest`; avisa o painel do DevTools
- `src/options/*`: seção **Bloqueador** (5.1)
- `src/popup/*`: seção **Bloqueador** (5.2)
- `src/devtools/panel.js`: a coluna Regras mostra o filtro que bloqueou
- `scripts/build-chrome.js`: não copia `bloqueador.js` nem `cosmetico.js`
- `README.md`, `PRIVACY.md` (os servidores das listas recebem o download), `CLAUDE.md`

---

## 3. Filtros de rede

### 3.1 Sintaxe suportada

| Sintaxe | Exemplo |
|---|---|
| Âncora de domínio e separador | `\|\|ads.exemplo.com^` |
| Início e fim da URL | `\|https://`, `.js\|` |
| Curinga | `/banner/*/img` |
| Regex | `/^https:\/\/[a-z]+\.ads\./` |
| Exceção | `@@\|\|exemplo.com/anuncios.js` |
| Tipo | `$script`, `$image`, `$stylesheet`, `$xmlhttprequest`, `$subdocument`, `$font`, `$media`, `$websocket`, `$ping`, `$object`, `$other` (e as negações `~script`) |
| Terceiros | `$third-party` / `$3p`, `$first-party` / `$1p` |
| Domínio da página | `$domain=a.com\|~b.a.com` |
| Prioridade | `$important` (vence as exceções) |
| Maiúsculas | `$match-case` |
| Hosts | linhas `0.0.0.0 dominio` e `127.0.0.1 dominio` (lista de Peter Lowe) |

**Ignorados nesta versão** (contados e mostrados nas opções): `$redirect`, `$removeparam`, `$csp`, `$header`,
`$permissions`, `$replace`, `$popup`, `$badfilter`, `$document` (3.3) e qualquer opção desconhecida. Um filtro com
opção desconhecida é descartado inteiro, como faz o uBO, para não bloquear mais do que deveria.

### 3.2 Casamento rápido

As listas padrão somam ~100 mil filtros de rede; percorrer todos a cada requisição, como o `engine.js` faz com as
regras, não serve. O índice:

- **Domínios puros** (`||dominio^` sem opções, a maioria): um `Set` de hosts; a consulta sobe os rótulos do host da
  requisição (`a.b.ads.com` → `b.ads.com` → `ads.com`).
- **Demais filtros:** indexados por um *token* do padrão (a sequência de letras e dígitos mais rara entre as do
  padrão). A URL da requisição é quebrada em tokens e só os filtros desses tokens são testados. Filtros sem token
  (só curingas) ficam numa lista à parte, que é pequena.
- **Exceções** num índice igual, consultado só quando um filtro bloqueia.

Meta: compilar EasyList + EasyPrivacy em menos de 1 s ao iniciar o navegador, e menos de 0,05 ms por requisição em
média (medido num teste de desempenho com as listas reais, fora do `npm test`).

### 3.3 Terceiros e documento principal

- **Terceiros:** a requisição é de terceiros quando o domínio registrável dela difere do da página. Sem a Public
  Suffix List completa, usamos os dois últimos rótulos mais uma lista curta de sufixos compostos comuns (`com.br`,
  `co.uk`, `com.au`…). Erro possível em sufixos raros; documentado.
- **Documento principal:** nesta versão os filtros não bloqueiam a navegação da aba (`main_frame`), só os recursos da
  página e os frames. O uBO mostra uma página de aviso nesses casos; fica para depois.

### 3.4 Ordem com as regras

O bloqueador roda no `onBeforeRequest` **antes** das regras do usuário: requisição bloqueada por filtro não chega às
regras. As regras de *Cancelar requisição* continuam funcionando como hoje, e o aviso (toast) continua só para elas,
porque os filtros bloqueiam dezenas de coisas por página.

---

## 4. Ocultar elementos

### 4.1 Sintaxe suportada

| Sintaxe | Exemplo |
|---|---|
| Genérico | `##.anuncio`, `###banner-topo` |
| Por site | `exemplo.com,m.exemplo.com##.lateral` |
| Exceção | `exemplo.com#@#.anuncio` |
| Desligar na página | `@@\|\|exemplo.com^$generichide`, `$elemhide` |
| `:has()`, `:is()`, `:not()` | CSS nativo do Firefox |

**Ignorados nesta versão:** scriptlets (`##+js(...)`), procedurais (`:has-text`, `:upward`, `:xpath`, `:remove`…), HTML
(`##^`), e `#?#` / `#$#`.

### 4.2 Por site

Na navegação (`webNavigation.onCommitted`, ou no pedido do content script), o background junta os seletores do host
e dos domínios acima dele, tira as exceções e insere o CSS com `tabs.insertCSS({frameId, cssOrigin: 'user',
runAt: 'document_start'})`, como `display: none !important`. Origem `user` para a página não conseguir sobrescrever.

### 4.3 Genéricos

A EasyList tem ~20 mil seletores genéricos; injetar todos em toda página pesa. Como o uBO:

- **Seletores simples** (`.classe`, `#id`): `cosmetico.js` coleta as classes e ids da página (e os novos, por
  `MutationObserver`, em lotes) e pede ao background só os seletores dessas classes e ids.
- **Os demais** (`a[href*="ads"]`, `div > .x`): poucos; vão juntos com o CSS do site.

---

## 5. Interface

### 5.1 Opções

Uma seção **Bloqueador** (botão no topo, ao lado de Exportar e Importar):

- interruptor geral do bloqueador, separado do interruptor *Ativo* das regras;
- as listas com caixa de marcar, quantidade de filtros usados e ignorados, data da última atualização e erro, se
  houver; **Atualizar agora**; **Adicionar lista por URL**; excluir as listas adicionadas;
- **Meus filtros:** área de texto com a mesma sintaxe, aplicada ao salvar;
- **Sites liberados:** hosts onde o bloqueador não age (rede nem ocultação).

Padrão na primeira instalação: EasyList, EasyPrivacy, uBlock filters e Peter Lowe ligadas; o bloqueador **desligado**
até a pessoa ligar (a extensão já instalada não deve mudar de comportamento numa atualização).

### 5.2 Popup

- **Bloqueados nesta aba:** contador, zerado a cada navegação.
- **Liberar este site:** acrescenta o host aos sites liberados (e recarrega a aba).

O badge do ícone continua como hoje (número de regras / "UA").

### 5.3 Painel Ferramentas (DevTools)

A coluna Regras mostra `Filtro: ||ads.exemplo.com^ (EasyList)` nas requisições bloqueadas por filtro, pela mesma
porta `frr-devtools`.

---

## 6. Armazenamento e atualização

- `storage.local.bloqueador`: `{ligado, listas: [{id, nome, url, ativa, propria, atualizadaEm, erro, usados,
  ignorados}], meusFiltros, sitesLiberados}`.
- O texto de cada lista em `storage.local['lista:' + id]` (por isso `unlimitedStorage`: as padrão somam ~5 MB).
- Atualização a cada 4 dias, ou no prazo do `! Expires:` da lista, por `alarms`; com `If-Modified-Since`/`ETag`.
  Falha no download mantém a versão anterior e mostra o erro.
- Ao iniciar, o background compila a partir do texto guardado, sem rede.
- Não sincroniza nesta versão (a sincronização é regra a regra; daria para incluir `meusFiltros` e a escolha das
  listas depois).

---

## 7. Testes

- `tests/filtros.test.js`: leitura de cada sintaxe da tabela 3.1 e 4.1, filtros ignorados, terceiros, `$domain`,
  exceção e `$important`, hosts, genéricos por classe/id e exceções cosméticas. Listas de exemplo em
  `tests/fixtures/`.
- Desempenho (`node tests/filtros.bench.js`, fora do `npm test`): baixa as listas reais e mede compilação e consulta.
- **Firefox real** (`python tests/firefox/e2e.py`, com Selenium e o Firefox instalado, fora do `npm test`): instala a
  extensão, liga o bloqueador com uma lista local servida por um servidor de teste e confere o bloqueio, a exceção, a
  ocultação de elemento e o site liberado. O mesmo método já foi usado para conferir o painel e os userscripts.
- `tests/ui/options.ui.js` e `tests/ui/popup.ui.js`: as seções novas.

---

## 8. Fora desta versão (próximos passos)

- Seletor de elemento (criar filtro clicando no elemento).
- Scriptlets (`##+js`) escritos do zero: `set-constant`, `abort-on-property-read`, `json-prune`, `no-setTimeout-if`.
- Procedurais (`:has-text`, `:upward`, `:remove`) e `$redirect` / `$removeparam`.
- Página de aviso para documento bloqueado.
- Sincronizar `meusFiltros` e a escolha das listas.
- Chrome (se a decisão mudar): rulesets estáticos gerados no build, como o uBO Lite.

---

## 9. Ordem dos commits

1. `filtros.js` (leitura, índices, consulta) com os testes unitários e o teste de desempenho.
2. Bloqueio de rede: `bloqueador.js` (download, atualização, storage, compilação), integração no `onBeforeRequest`,
   painel do DevTools, e o e2e do Firefox.
3. Ocultar elementos: CSS por site, genéricos por classe/id, exceções.
4. Interface (opções e popup), README, PRIVACY, `CLAUDE.md`, versão.
