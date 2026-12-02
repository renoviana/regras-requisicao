# Seletor de user-agent no popup

**Data:** 2026-12-02
**Status:** Implementado em 2026-12-02 (versão 0.8.0)

## Projetos Afetados

- [x] `regras-requisicao`, Firefox e Chrome
- [ ] `assistant_api`, `assistant_model`: não mudam (a regra gerada sincroniza como qualquer outra)

---

## 1. Objetivo

Trocar o user-agent com um clique, como os "User-Agent Switcher", sem montar uma regra na página de opções:

- **No popup:** uma seção **User-Agent** com a lista de predefinições (Android, iPhone, iPad, Windows, macOS,
  Linux, Googlebot e as que você criar) e **Padrão do navegador**.
- **Alcance:** **Só este site** (o host da aba atual) ou **Todos os sites**. Um site com escolha própria vence a escolha
  geral.
- Depois de trocar, botão **Recarregar a aba** (o `navigator.userAgent` só muda numa página nova).
- O ícone da barra mostra que há um user-agent trocado na aba (badge "UA"), e o popup mostra qual.

Hoje a troca existe como tipo de regra (*User-Agent*): header `User-Agent` no background (Firefox) ou no
`declarativeNetRequest` (Chrome), e `navigator.userAgent`/`appVersion` na página (content script no Firefox,
`userScripts` no Chrome). O seletor reaproveita tudo isso.

---

## 2. Escopo das Alterações

**Arquivos:**
- `src/common/types.js`: predefinições atualizadas e com os dados de coerência (2.3)
- `src/common/useragent.js` (novo, sem API do navegador): monta e acha as regras do seletor
- `src/popup/*`: seção User-Agent
- `src/options/*`: predefinições próprias (criar, editar, excluir); as regras do seletor aparecem num grupo próprio
- `src/background/background.js`, `src/chrome/background.js`: badge "UA" por aba
- `src/content/boot.js`, `src/chrome/compile.js`: coerência do `navigator` (2.3)
- `src/common/engine.js`, `src/chrome/compile.js`: headers de Client Hints (2.3)
- `tests/useragent.test.js` (novo), `tests/engine.test.js`, `tests/chrome-compile.test.js`, `tests/ui/options.ui.js`,
  um teste de tela do popup e `tests/ui/chrome.e2e.js`
- `README.md`, `CLAUDE.md`

### 2.1 Como a escolha é guardada

- Cada escolha vira uma **regra comum do tipo `userAgent`**, marcada `origem: 'seletor'`:
  - todos os sites: condição *Página · URL wildcard `*`*;
  - um site: condição *Página · Host é igual a `<host>`*.
- Vantagens: o motor, a tradução do Chrome, o aviso de regra recusada, o painel do DevTools e a sincronização já
  funcionam com ela, sem caminho novo.
- **Prioridade:** a regra de site fica antes da geral na lista. No Firefox a primeira regra de user-agent que casa
  vence; no Chrome a ordem da lista já é a prioridade.
- **Padrão do navegador** apaga a regra do seletor daquele alcance (não cria regra "vazia").
- Regras de user-agent criadas à mão continuam valendo e aparecem no popup como "regra manual".

### 2.2 Popup

- Lista de predefinições com a atual marcada, o alcance (Só este site / Todos os sites) e o host da aba.
- Em páginas que não são http/https (`about:`, `chrome://`), só o alcance "Todos os sites".
- **Recarregar a aba** aparece depois de uma troca.
- O popup do Chrome hoje tem 340 px: a seção cabe dobrável, abaixo da lista de regras.

### 2.3 Coerência (o que entrega a troca)

Trocar só o header e o `navigator.userAgent` deixa rastros que muitos sites conferem:

- **`navigator.platform`, `navigator.vendor`, `navigator.oscpu`** (Firefox): passam a vir da predefinição.
- **Client Hints (Chrome e Edge reais):** os headers `Sec-CH-UA`, `Sec-CH-UA-Mobile`, `Sec-CH-UA-Platform` e o
  `navigator.userAgentData` dizem o navegador de verdade.
  - Predefinição de Chrome/Edge: os headers e o `userAgentData` passam a ter a marca, a versão e a plataforma dela.
  - Predefinição de Safari ou Firefox (que não mandam Client Hints): os headers `Sec-CH-UA*` saem e o
    `navigator.userAgentData` fica `undefined`.
  - No Firefox, que não manda Client Hints, isso só vale para o `navigator` (por coerência com o preset).
- Os campos novos (`platform`, `vendor`, `clientHints`) entram nas predefinições de `types.js` e numa seção
  **Avançado** do editor da regra de user-agent, então regras manuais também ganham a coerência.
- As versões das predefinições (hoje Chrome 131, Safari 18.1, Firefox 133) sobem para as atuais.

### 2.4 Badge

- Firefox: `browserAction.setBadgeText({tabId})` com "UA" quando uma regra de user-agent casa com a página da aba
  (recalculado ao navegar e ao mudar as regras).
- Chrome: o badge global hoje mostra o número de regras; o "UA" por aba tem prioridade sobre ele na aba onde vale.

---

## 3. Fluxo

```
Popup ─▶ FRRUserAgent.aplicar(rules, {alcance, host, preset}) ─▶ storage.local.rules (regra origem: 'seletor')
          ─▶ Firefox: background reage ao onChanged (webRequest + content script com navigator coerente)
          ─▶ Chrome:  recompila o DNR (User-Agent + Client Hints) e os userScripts (navigator coerente)
Popup ─▶ "Recarregar a aba" ─▶ tabs.reload
```

---

## 4. Competência

| Pedaço | Onde mora |
|---|---|
| Predefinições e seus dados de coerência | `src/common/types.js` |
| Criar, trocar e achar a regra do seletor por alcance | `src/common/useragent.js` |
| Headers (User-Agent e Client Hints) | `engine.js` (Firefox) e `compile.js` (Chrome) |
| `navigator` coerente | `boot.js` (Firefox) e `compile.js`/userScripts (Chrome) |
| Badge por aba | os dois backgrounds |

---

## 5. Decisões e Riscos

- **Regra comum em vez de estado próprio:** menos código e sincroniza de graça. O custo é a regra aparecer na lista
  de regras; ela fica num grupo "Seletor de user-agent" nas opções, para não misturar.
- **Sincronizar ou não:** a escolha "todos os sites" sincroniza com os outros computadores, como qualquer regra. Se
  isso incomodar, a regra do seletor pode ficar fora da sincronização (decisão sua; proponho sincronizar).
- **Chrome sem "Permitir scripts do usuário":** o header muda, mas o `navigator` só muda depois dos primeiros scripts
  da página. O aviso já existe nas opções e passa a aparecer também no popup.
- **Sites que detectam por outros meios** (fontes, WebGL, comportamento de CSS) continuam sabendo o navegador real.
  O seletor não promete esconder o navegador, só trocar o que é declarado.
- **Predefinições envelhecem:** versões antigas viram sinal de robô em alguns sites. Fica no checklist de cada versão
  da extensão conferir as versões.

---

### Mudanças em relação ao plano (na implementação)

- **Sem seção Avançado:** `platform`, `vendor`, `oscpu` e Client Hints saem da própria string do user-agent
  (`C.perfilDoUA`), para toda regra de user-agent, manual ou do seletor, e para as predefinições próprias. Nada de
  campo novo na regra.
- **A primeira regra de user-agent que casa vence** também no header do Firefox (antes valia a última ali e a
  primeira na página e no Chrome).
- **Host com porta:** o alcance "Só este site" usa o host com a porta (`localhost:3000`), como o campo `host` das
  condições.
- Em vez de um grupo próprio, as regras do seletor aparecem na lista das opções com a marca **seletor**.

## 6. Testes

- **`tests/useragent.test.js`:** aplicar por site e geral, site vencendo a geral, voltar ao padrão apagando a regra,
  trocar de predefinição sem duplicar, regra manual preservada.
- **`tests/engine.test.js`:** Client Hints reescritos para preset de Chrome e removidos para Safari/Firefox.
- **`tests/chrome-compile.test.js`:** a regra vira `modifyHeaders` com `User-Agent` e `Sec-CH-UA*`; o userScript leva
  `platform`, `vendor` e `userAgentData`.
- **Tela:** o popup com `browser.*` falso (trocar, alcance, padrão, página não-web, recarregar); as opções com o grupo
  do seletor e a seção Avançado.
- **`tests/ui/chrome.e2e.js`:** trocar pelo popup e conferir no servidor local o `User-Agent` e os `Sec-CH-UA*`, e na
  página o `navigator.userAgent`, `platform` e `userAgentData`.
- **Manual no Firefox:** trocar pelo popup e conferir header, `navigator` e badge.
- Durante o trabalho, só os testes acima; `npm test` e `npm run lint` uma vez no fim, antes do commit.

---

## 7. Checklist

- [x] `useragent.js`, predefinições atualizadas e testes
- [x] Popup com a seção User-Agent e recarregar
- [x] Coerência: `navigator` e Client Hints nos dois navegadores
- [x] Opções: marca "seletor" na lista e predefinições próprias (a seção Avançado virou dedução automática, ver abaixo)
- [x] Badge "UA" nos dois navegadores
- [x] README e `CLAUDE.md`
- [ ] Conferência manual no Firefox e no Chrome
- [ ] `npm test` e `npm run lint` passando
- [ ] Um commit na `main`, depois do editor de cookies
