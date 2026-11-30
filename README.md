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

Condição de toda regra: URL, host ou path, comparado com *é igual a*, *contém*, *regex* (`/padrão/flags`) ou *wildcard*
(`*`). Há filtros opcionais de tipo de recurso e de método. A página de edição tem um campo para testar a regra contra
uma URL, além de importação e exportação em JSON.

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
`browser.*` falso e cria e salva uma regra de cada tipo. As APIs do navegador (webRequest, filterResponseData, content scripts) não têm teste
automático: confira no Firefox.

## Estrutura

```
manifest.json            MV2: webRequestBlocking + filterResponseData
src/common/core.js       casamento de URL e transformação de corpo (sem API do navegador)
src/common/engine.js     decide o que fazer com cada requisição/header (sem API do navegador)
src/common/types.js      tipos de regra, modelo inicial, user-agents
src/background/          liga o motor ao webRequest e registra os scripts de página
src/content/boot.js      mundo isolado: user-agent da página, inserir scripts, passa regras ao hook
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
