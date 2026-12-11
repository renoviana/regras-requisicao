# assistant_api migra para o padrão de APIs REST (fase 5 do padrão de API)

**Data:** 2026-12-11
**Status:** Aprovado em 2026-12-11 ("aprovar"); implementado com os desvios da §10

## Projetos Afetados

- [ ] `assistant_api`: contrato inteiro (`/api/v1`), `flask-openapi3` + Pydantic, handler único de Problem Details,
  `/liveness` e `/readiness`, remoção das rotas sem consumidor, as páginas web que chamam a API (olx, posto, tv, amor,
  login, iot) e a página `/nike` reescrita.
- [ ] `assistant_ui`: os 6 services Angular (16 chamadas) e o build copiado para a API.
- [ ] `assistant_schedule`: `pessoal_schedule/jobs/daily_monitor.py` (tarefas do painel e fala da Alexa).
- [ ] `assistant_scrap`: `torrent.py` monta links para `/api/torrent/file|magnet` (vão nas mensagens do bot).
- [ ] `assistant_bot`: `requirementsBase`/`ImageDeps` ganham `flask-openapi3` (dependência nova da API, na base).
- [ ] Firmwares (fora do git do ecossistema, em `Desktop/projects`):
  - `esp32-7inch-esphome` (painel de 7"): **OTA feita por mim** depois do deploy;
  - `esp32-cyd-widget`, `esp32-kitchen-timer`, `esp32-kitchen-timer-cloud`: **você pluga no USB e eu gravo**.
- [ ] `alexa_service` (substituiu o Node-RED em 2026-11-26): `src/fluxo.js` chama `POST /alexa/status` e
  `POST /alexa/timers/{id}/encerrado` (`src/api.js`, base `ALEXA_SERVICE_API_BASE`). Repo com deploy próprio.
- O flow em `esp32-kitchen-timer/node-red/` está **morto** (o Node-RED saiu do Home Assistant): não é atualizado;
  o README do firmware passa a dizer isso.
- [ ] Clientes avulsos: `mi_remote` (app Flutter da TV), `travel-planner/app.js`, `amazon_extension(_chrome)`,
  `raspberry/sync.py` (porta-retrato).
- [ ] `regras-requisicao` (extensão publicada, **outras pessoas usam**): versão nova no contrato v1 enviada às lojas;
  as rotas antigas dela ficam como **exceção temporária** (§3.2) até a versão nova estar publicada.
- **Sem mudança:** `alexa-lambda-proxy` e o account linking (`/api/smarthome/`, `/api/oauth/*` são exceção §0.3);
  `alexa_service` (fala só com a Amazon); `assistant_model` e `assistant_util` (só comentários citam rotas).

### Busca de consumidores (2026-12-11)

Grep em `Desktop/assistant` e `Desktop/projects` (210 arquivos que citam `renoviana.com.br`, `api:5000` ou `/api/`),
mais os services do Angular (`api_url`) e o log do nginx (1,5 dia, desde a recriação de 09/12):

| Consumidor | Rotas |
|---|---|
| Painel de 7" (ESPHome) | `alexa/timers`, `alexa/lista` (+ `concluir`, `DELETE`), `alexa/` (falar), `widget/<id>/{painel,curiosidades,cinema,esportes,garagem,tasks,pomodoro,pomodoro/*,spotify/*}` |
| CYD (widget) | `widget/<id>/{status,tasks,notifs,flags,todo/*,daily/*,notif/*/dismiss,spotify/*,pomodoro/notify}`, `alexa/status` |
| Timers da cozinha | `alexa/` , `alexa/timers*`, `alexa/status`; o `-cloud` usa `iot/devices/*` |
| `alexa_service` | `alexa/timers/{id}/encerrado`, `alexa/status` (POST) |
| `assistant_schedule` | `widget/tasks`, `alexa/` |
| Angular (`assistant_ui`) | `assistant/{errors,ge_matches,clima}`, `travel/<aeroporto>`, `amor/*`, `beautiful/*`, `lua/cheia`, `sunrise/`, `feriado/?datas=true`, `service/`, `adorocinema/search/*`, `torrent/<q>`, `promocoes/<q>` |
| Páginas da API | olx (`olx/buscas`, `olx/ofertas`), posto (`posto/*`), tv (`tv/*`, `mistick/*`), amor (`amor/*`), login (`auth/login`, `auth/google*`), iot (`iot/*`, `oauth/authorize`), nike (`nike/history`, `nike/search`) |
| Mensagens do bot (links do scrap) | `torrent/file/*`, `torrent/magnet/*` |
| `mi_remote` | `tv/*` |
| `travel-planner` | `travel/<origem>` |
| Extensões | `amazon/<asin>`; `regras-requisicao`: `auth/google*`, `regras/` |
| `raspberry/sync.py` | `amor/*` |
| Alexa (Amazon) | `smarthome/`, `oauth/*` — exceção |
| Meta / Spotify | `wpp/` (webhook), `widget/spotify/login` e `callback` (OAuth) — exceção |

## 1. Objetivo

Fechar a migração do ecossistema (regra 9): a `assistant_api` passa a falar o mesmo contrato do Garimpo, do Viagens e
da Garagem — `/api/v1/<recurso-plural-kebab>`, Problem Details com `trace_id`, envelope, 201/204, enums em
UPPER_SNAKE_CASE, `Idempotency-Key` nos POSTs que gravam, OpenAPI gerado do código — e perde as ~95 rotas que ninguém
chama. Para quem usa, nada muda na tela nem nos dispositivos.

## 2. Competência

| Pedaço | Onde | Por quê |
|---|---|---|
| Rotas, validação Pydantic, Problem Details, envelope, enums | `assistant_api` | Exposição HTTP |
| Peças comuns (Problem Details, `trace_id`, paginação, `sort`, idempotência) | `assistant_util.http_api` (já existe) | Infra transversal |
| Links de torrent nas mensagens | `assistant_scrap` devolve o **id e o nome**; quem monta a URL é a API/bot | O scrap não deveria conhecer a URL da API (regra 7, achado) |
| Dados (Mongo) | CRUDs do `assistant_model` (sem mudança) | — |

## 3. Rotas

### 3.1 Ficam (migram para `/api/v1`)

| Antes | Depois |
|---|---|
| **Sessão e tokens** | |
| `POST /api/auth/login` `{token}` | `POST /api/v1/sessoes` `{provedor: TOKEN, token}` → 201 |
| `POST /api/auth/google` `{credential, destino}` | `POST /api/v1/sessoes` `{provedor: GOOGLE, credential, destino: WEB\|EXTENSAO}` → 201 |
| `GET /api/auth/google/config` | `GET /api/v1/configuracao-autenticacao` (pública) |
| `GET /api/auth/me`, `POST /api/auth/logout` | `GET /api/v1/sessoes/atual`, `DELETE /api/v1/sessoes/atual` → 204 |
| `POST /api/auth/token`, `DELETE /api/auth/token/<telegram_id>` | `POST /api/v1/tokens` `{telegram_id}` → 201, `DELETE /api/v1/tokens/{telegram_id}` → 204 (só o dono) |
| **Alexa (casa)** | |
| `POST /api/alexa/` `{texto, acao}` | `POST /api/v1/alexa/falas` `{texto, acao: FALAR\|ANUNCIAR}` → 202 |
| `GET`/`POST /api/alexa/timers` | `GET`/`POST /api/v1/alexa/timers` (201) |
| `DELETE /api/alexa/timers/<id>?motivo&origem` | `DELETE /api/v1/alexa/timers/{id}?motivo=&origem=` → 204 |
| `POST …/timers/<id>/pronto`, `POST …/timers/<id>/encerrado` | `PATCH /api/v1/alexa/timers/{id}` `{situacao: PRONTO\|ENCERRADO, lembrete?}` |
| `GET`/`POST /api/alexa/status` | `GET`/`PUT /api/v1/alexa/status` (o PUT é do Node-RED) |
| `GET`/`POST /api/alexa/lista` | `GET`/`POST /api/v1/alexa/itens-lista` (envelope; 201) |
| `POST …/lista/<id>/concluir`, `DELETE …/lista/<id>` | `PATCH /api/v1/alexa/itens-lista/{id}` `{comprado: true}`, `DELETE` → 204 |
| **Painel (widget ESP32)** — o dono vem do token; some a variante `/<telegram_id>/` e a sem dono | |
| `GET /api/widget/painel` | `GET /api/v1/painel` (ETag/304 mantidos) |
| `GET …/status`, `…/tasks`, `…/notifs` | `GET /api/v1/painel/situacao`, `…/tarefas`, `…/notificacoes` |
| `GET …/curiosidades`, `…/cinema`, `…/esportes`, `…/garagem` | `GET /api/v1/painel/curiosidades`, `…/filmes`, `…/esportes`, `…/garagem` |
| `GET`/`POST …/flags` | `GET`/`PATCH /api/v1/painel/configuracao` (merge patch) |
| `POST …/todo/<id>/done\|undone` | `PATCH /api/v1/painel/tarefas-tweek/{id}` `{concluida}` |
| `POST …/daily/<id>/done\|undone` | `PATCH /api/v1/painel/tarefas-diarias/{id}` `{concluida}` |
| `POST …/notif/<id>/dismiss` | `DELETE /api/v1/painel/notificacoes/{id}` → 204 |
| `GET …/pomodoro`, `POST …/pomodoro/<acao>`, `POST …/pomodoro/notify?phase` | `GET /api/v1/painel/pomodoro`, `POST …/pomodoro/comandos` `{acao: START\|PAUSE\|RESET\|SKIP}`, `POST …/pomodoro/avisos` `{fase}` |
| `GET …/spotify/status`, `POST …/spotify/<acao>` | `GET /api/v1/painel/spotify`, `POST …/spotify/comandos` `{acao: PLAY\|PAUSE\|NEXT\|PREV\|VOLUP\|VOLDOWN}` |
| `GET …/spotify/login`, `GET …/spotify/callback` | **sem mudança** (OAuth do Spotify, exceção §0.3; o callback está registrado no Spotify) |
| **Site (Angular)** | |
| `GET /api/assistant/errors`, `…/ge_matches`, `…/clima` | `GET /api/v1/erros` (envelope), `GET /api/v1/partidas-ge`, `GET /api/v1/clima` |
| `GET /api/travel/<aeroporto>?…` | `GET /api/v1/passagens?origem=` (+ os filtros de hoje na query) |
| `GET /api/lua/cheia`, `GET /api/sunrise/`, `GET /api/feriado/?datas=true` | `GET /api/v1/luas-cheias`, `GET /api/v1/horarios-sol`, `GET /api/v1/feriados` |
| `GET /api/service/` | `GET /api/v1/servicos` (envelope) |
| `GET /api/adorocinema/search/<nome>` | `GET /api/v1/filmes?q=` |
| `GET /api/torrent/<q>` | `GET /api/v1/torrents?q=&page=` |
| `GET /api/torrent/file/<id>/<sub>`, `…/magnet/<id>/<sub>` | `GET /api/v1/torrents/{id}/arquivo?nome=`, `GET /api/v1/torrents/{id}/magnet?nome=` |
| `GET /api/promocoes/<q>` | `GET /api/v1/promocoes?q=` |
| `POST /api/beautiful/`, `POST /api/beautiful/generate` | `POST /api/v1/extracoes` `{texto, url}`, `POST /api/v1/codigos-extracao` |
| **Galeria `amor`** (Angular, página e porta-retrato) | |
| `GET`/`POST /api/amor/` | `GET /api/v1/fotos` (envelope), `POST /api/v1/fotos` → 201 |
| `GET`/`DELETE /api/amor/image/<nome>` | `GET`/`DELETE /api/v1/fotos/{nome}` (204) |
| `PUT /api/amor/order`, `GET /api/amor/download` | `PUT /api/v1/ordem-fotos`, `GET /api/v1/fotos-zip` |
| **Páginas** | |
| `GET`/`POST /api/olx/buscas`, `PATCH …/buscas/<id>` | `/api/v1/buscas-olx` (envelope, 201), `PATCH /api/v1/buscas-olx/{id}` |
| `GET /api/olx/ofertas`, `PATCH …/ofertas/<id>` | `GET /api/v1/ofertas-olx` (envelope, filtros e `sort` com allowlist), `PATCH /api/v1/ofertas-olx/{id}` |
| `GET /api/posto/busca?q`, `/<cnpj>`, `/<cnpj>/abas`, `/<cnpj>/aba/<aba>` | `GET /api/v1/postos?q=` (envelope), `/api/v1/postos/{cnpj}`, `/api/v1/postos/{cnpj}/abas`, `/api/v1/postos/{cnpj}/abas/{aba}` |
| `GET /api/posto/mapa?bbox&zoom`, `GET /api/posto/stats` | `GET /api/v1/mapa-postos?bbox=&zoom=`, `GET /api/v1/progresso-postos` |
| `GET /api/tv/status`, `POST /api/tv/teclas`, `POST /api/tv/atalhos/<nome>` | `GET /api/v1/tv/status`, `POST /api/v1/tv/comandos` `{teclas?, atalho?}` |
| `POST`/`DELETE /api/tv/apps/<nome>` | `PUT`/`DELETE /api/v1/tv/apps-abertos/{nome}` |
| `POST /api/tv/pareamento/pin`, `POST /api/tv/pareamento` | `POST /api/v1/tv/pedidos-pareamento` → 201, `PUT /api/v1/tv/pareamento` `{pin}` |
| `/api/mistick/*` (mesmas cinco) | `/api/v1/mi-stick/*`, no mesmo formato da TV |
| `GET /api/nike/history`, `POST …/history`, `GET …/search/<t>`, `GET …/category`, `GET /api/nike/` | `GET /api/v1/produtos-nike?q=&categoria=` (envelope), `GET /api/v1/categorias-nike`, `GET`/`POST /api/v1/historico-nike` (a página é reescrita: §4) |
| `GET /api/amazon/<asin>` | `GET /api/v1/precos-amazon/{asin}` |
| `GET`/`PUT /api/regras/` | `GET`/`PUT /api/v1/regras-requisicao` (versão no corpo, 409 com a atual). A rota antiga **continua** como exceção temporária (§3.2) |
| **IoT (timer da cozinha na nuvem + painel `/iot`)** | |
| `POST /api/iot/account`, `…/account/login\|logout\|me` | `POST /api/v1/iot/contas` (201), `POST`/`DELETE`/`GET /api/v1/iot/sessoes[/atual]` |
| `POST /api/iot/devices/register`, `…/<id>/claim` | `POST /api/v1/iot/dispositivos` (201, PIN + `claim_secret`), `POST /api/v1/iot/dispositivos/{id}/tokens` (201 uma vez; 404 enquanto não pareado) |
| `POST …/<id>/events/timer`, `…/<id>/heartbeat` | `POST /api/v1/iot/dispositivos/{id}/eventos-timer` (202), `PUT /api/v1/iot/dispositivos/{id}/sinal-vida` (204) |
| `GET /api/iot/devices`, `POST …/pair`, `PUT`/`DELETE …/<id>` | `GET /api/v1/iot/dispositivos`, `POST /api/v1/iot/pareamentos` `{pin}` (201), `PATCH`/`DELETE /api/v1/iot/dispositivos/{id}` |
| **Infra** | |
| `GET /api/docs/`, `/api/apispec.json`, `/apidocs/` (flasgger) | `GET /api/v1/docs`, `/api/v1/openapi.json` (gerados; Basic Auth como hoje) |
| health no `app.py` | `GET /liveness`, `GET /readiness` (ping no Mongo; 503) |

### 3.2 Exceções (§0.3, ficam como estão e entram na lista do teste de contrato)

`POST /api/wpp/` e `GET /api/wpp/` (webhook da Meta), `/api/smarthome/` e `/api/oauth/*` (Alexa),
`/api/widget/spotify/login` e `/callback` (OAuth do Spotify), as páginas (`/`, `/login/`, `/amor/`, `/olx/`,
`/posto/`, `/tv/`, `/nike/`, `/painel/`, `/stalk/`, `/radio/`, `/travelmap/`, `/privacidade/`, `/assistant/`,
`/sidaum`, `/resetar/`) e `/static/*`.

**Exceção temporária (decisão de 2026-12-11):** `GET`/`PUT /api/regras/`, `POST /api/auth/google` (só com
`destino: extensao`) e `GET /api/auth/google/config`, no formato de hoje, para as instalações da extensão
`regras-requisicao` que ainda não atualizaram. A versão nova da extensão já usa o v1. Elas saem num plano curto
próprio quando a versão nova estiver publicada nas duas lojas (Chrome e Firefox) e o log do nginx mostrar só ela.
Até lá a sessão da extensão continua presa a `/api/regras/` e a `/api/v1/regras-requisicao` no `require_auth`.

### 3.3 Saem (sem consumidor na busca)

`/api/` (raiz), `adorocinema/` e `adorocinema/detail/*`, `airport/*`, `assistant/clima/<cidade>`,
`assistant/moedas`, `bingo/`, `brasileirao/*`, `cachoeira/*`, `compras/`, `consolegame/`, `feriado/<ano>`,
`feriado/hoje`, `flight/*` (inclusive `flight/monitor`), `flightaware/*`, `graph/`, `ipca/`, `lemon/`, `lua/`, `metro/*`,
`nba/*`, `notepad/*`, `olx/` e `olx/<produto>` (busca ao vivo), `onepiece/*`, `pomodoro/*` (o `flutter_pomodoro` não é
mais usado, 2026-12-11), `produto/`, `setup/` (não é mais usado, 2026-12-11),
`receita/*`, `strava/<grupo>`, `torrent/` e as variantes com caminho fixo (`cat/…`, `search/…`, `sort-search/…`,
`<q>/<pagina>`), `translate/*`, `travel/` e as duas `travel/<origem>/<destino>/…`, `twitch/*`, `widget/` (payload ASCII
legado) e toda a árvore `widget/<telegram_id>/…`.

Controllers, testes e itens do README dessas rotas saem junto. As funções do `assistant_scrap` que só elas usavam
ficam na lib (podem ter outro uso); o levantamento delas vira um plano próprio do scrap.

## 4. Arquivos

### `assistant_api`

| Arquivo | Mudança |
|---|---|
| `requirements.txt` | `flask-openapi3` (Pydantic 2); sai o `flasgger` |
| `app.py`, `routes.py` | `OpenAPI` do `flask-openapi3`; os `APIBlueprint` registrados com `url_prefix="/api/v1/..."` explícito (sai o autodiscovery por nome de arquivo); handler único de Problem Details (404/405 com `Allow`/415/400 de validação/500 sem detalhe interno) via `assistant_util.http_api`; `trace_id`; parâmetro de query desconhecido = 400; `/liveness` e `/readiness`; `require_auth` continua negando por padrão |
| `api_contrato.py` (novo) | `ENUMS` (provedor, ação da fala, situação do timer, comandos do pomodoro e do Spotify…), conversão de borda, `Idempotency-Key` (escopo `assistant_api:<telegram_id>`) |
| `router/*.py` | Reescritos com modelos Pydantic de entrada e saída, `summary`, `responses` de erro; os removidos saem |
| `controller/*.py` | Ajustes de assinatura (lançar erro de domínio em vez de montar resposta); `CustomError` vira Problem Details no handler |
| `swagger_spec.py` | **Sai** (o OpenAPI é gerado) |
| `templates/*`, `static/{olx,posto,tv}/app.js` | Chamadas novas, leitura de Problem Details e do envelope |
| `templates/nike/` + `static/nike/` | Página reescrita em HTML+JS simples (como olx/posto), sem o bundle Angular de 2024 |
| `raspberry/sync.py` | Rotas novas de `fotos` |
| `tests/` | `test_contrato.py` novo (percorre o `url_map`: tudo em `/api/v1` ou na lista de exceções, kebab, sem verbo, 201/204, Problem Details em todo erro e no OpenAPI, enums, envelope, idempotência); testes por feature reescritos; os das rotas removidas saem |
| `README.md`, `CLAUDE.md`/`AGENTS.md`, `docs/` | Rotas, exceções e as regras novas; o `swagger_spec.py` deixa de ser exigido |
| `.gitignore` | `pytest-cache-files-*` (e apagar as 11 pastas) |

### Consumidores

| Projeto | Mudança |
|---|---|
| `assistant_ui` | `assistant.service.ts`, `amor.service.ts`, `beautiful.service.ts`, `admin.service.ts`, `movies.service.ts` (+ spec), `promocoes.service.ts`: rotas novas, envelope e Problem Details; `build_version.sh` copia para a API (no commit da API) |
| `assistant_schedule` | `daily_monitor.py`: `GET /api/v1/painel/tarefas` e `POST /api/v1/alexa/falas`; testes |
| `alexa_service` | `src/fluxo.js`: `PUT /alexa/status` e `PATCH /alexa/timers/{id}` `{situacao: ENCERRADO, origem: VOZ}`; base `ALEXA_SERVICE_API_BASE` com `/api/v1`; testes |
| `assistant_scrap` | `torrent.py` devolve `id` e `nome` (sem URL da API); a API e o bot montam o link; testes |
| `assistant_bot` | Onde o `/torrent` mostra o link, monta a URL nova (`/api/v1/torrents/{id}/magnet?nome=`); `requirementsBase.txt` ganha `flask-openapi3` |
| `esp32-7inch-esphome` | `painel.yaml`, `tools/gerar_painel.py`, `secrets.yaml` (`widget_api_base`): rotas novas; OTA |
| `esp32-cyd-widget` | `src/api.cpp`, `config.h`: rotas novas (sem `WIDGET_OWNER_ID` no caminho); USB |
| `esp32-kitchen-timer(-cloud)` | `src/config.h`, `main.cpp`: rotas novas; USB |
| `esp32-kitchen-timer/node-red/` | Nada no código (flow morto); o README do firmware diz que o Node-RED saiu |
| `mi_remote` | `lib/samsung/api_tv.dart` (e o do Mi Stick): rotas novas; APK novo |
| `travel-planner` | `app.js`: `GET /api/v1/passagens` |
| `amazon_extension(_chrome)` | `content.js`: `GET /api/v1/precos-amazon/{asin}` |
| `regras-requisicao` | `src/background/sync.js`: `POST /api/v1/sessoes` (Google, destino `EXTENSAO`), `GET /api/v1/configuracao-autenticacao` e `/api/v1/regras-requisicao`; versão nova empacotada e enviada às lojas (o envio às lojas é seu) |
| `raspberry/sync.py` | No repo da API; no porta-retrato, eu copio por SSH se ele estiver acessível daqui, senão deixo o passo a passo |

## 5. Fluxo

```text
cliente → nginx → Waitress → flask-openapi3 (valida Pydantic → 400 Problem Details)
       → require_auth (Bearer/cookie; 401 + WWW-Authenticate) → APIBlueprint /api/v1/<recurso>
       → controller → CRUD (assistant_model) / scrap (assistant_scrap) → resposta (enums na borda, envelope)
erro em qualquer ponto → handler único → application/problem+json com trace_id
```

## 6. Decisões e riscos

| Item | Decisão / risco |
|---|---|
| Rotas sem consumidor | **Saem** (decisão do usuário, 2026-12-11). Risco: um consumidor que a busca não achou para de funcionar; o log do nginx da 1ª semana depois do deploy mostra 404 em rota antiga, e o plano prevê olhar esse log |
| Deploy | **Um só** (decisão de 2026-12-10, mantida em 2026-12-11): API e todos os consumidores trocam juntos |
| Firmwares | Painel de 7" por **OTA, feita por mim**; CYD e timers da cozinha **você pluga e eu gravo** (decisão de 2026-12-11). Janela: os dispositivos param entre o deploy e a gravação de cada um; os firmwares ficam compilados antes do push |
| Página `/nike` | **Reescrita** em HTML+JS simples (decisão de 2026-12-11); o bundle de 2024 sai |
| Painel sem `telegram_id` no caminho | O dono vem do token (já é assim no `require_auth`); some a duplicação de 23 rotas. A placa usa o token do dono |
| `flask-openapi3` | Dependência nova da API: entra no `ImageDeps` (a base de terceiros é refeita uma vez). Valida o corpo com Pydantic e gera o OpenAPI 3.1 |
| Busca de torrents com links | O scrap deixa de conhecer a URL da API (regra 7); a mudança na lib exige *Update Base Image* antes do deploy |
| Ordem de deploy | 1) push do `assistant_scrap` e do `assistant_bot` (requirements); 2) *Update Base Image* com `forcar` (dependência nova; os afetados sobem de novo, ainda no contrato antigo); 3) push da API (com o Angular), do `assistant_schedule`, do `alexa_service` e do bot; 4) OTA do 7", USB dos menores, APK do `mi_remote`, extensões, porta-retrato |
| Extensão `regras-requisicao` | Usada por outras pessoas (2026-12-11): rotas antigas dela como **exceção temporária**, com remoção em plano próprio depois da publicação |
| Node-RED | Saiu (o `alexa_service` assumiu em 2026-11-26); o flow na pasta do timer não é mais usado |
| Tamanho | ~95 rotas mantidas, ~95 removidas, 12 consumidores. Fica local até tudo passar; os commits saem juntos |

## 7. Decisões do usuário (2026-12-11)

| Pergunta | Decisão |
|---|---|
| Rotas sem consumidor | Removidas |
| Fatiamento | Um deploy só |
| Firmwares | OTA no painel de 7"; os menores, você pluga e eu gravo |
| Página `/nike` | Reescrita |
| Extensão `regras-requisicao` | Outras pessoas usam: exceção temporária para as rotas dela |
| `flutter_pomodoro` | Não é mais usado: `/api/pomodoro/*` sai |
| Node-RED | Não existe mais; o `alexa_service` é o consumidor |
| `/api/setup/` | Não é mais usado: sai |

## 8. Testes

- `assistant_api`: `test_contrato.py` (novo), testes por feature reescritos, suíte inteira e `flake8`.
- `assistant_ui`: `ng test` e o build.
- `assistant_schedule`, `assistant_scrap`, `assistant_bot`: suíte inteira e `flake8` (o `test_nao_reacoplar` do
  schedule continua passando).
- Firmwares: compilação (`pio run`, `esphome compile`) antes do push; depois da gravação, cada dispositivo conferido
  (tela do painel, timer da cozinha soando, CYD com tarefas).
- Depois do deploy: `/readiness`, uma chamada de cada consumidor e o log do nginx (404 em rota antiga).

## 9. Problemas encontrados (regra 8)

| Problema | Ajuste |
|---|---|
| Três formatos de erro e o 500 com a mensagem da exceção | Handler único (§4) |
| `ler_paginacao` dá 500 com valor não numérico | `assistant_util.http_api.paginacao` (§4) |
| `/sidaum/lista` chama `list_sets()` duas vezes | Uma chamada só, neste plano |
| O comando de empacotar dos READMEs das extensões da Amazon deixava de fora `options.html`/`options.js` (o pacote sairia sem a tela do token) | Corrigido nos dois READMEs; pacotes gerados com os arquivos |
| 11 pastas `pytest-cache-files-*` na raiz | Apagar e pôr no `.gitignore` |
| O `assistant_scrap` monta URL da própria API (`torrent.py`) | Devolve id e nome (§3.1) |
| README diz que `/api/beautiful` "roda código" | Não roda (só gera e extrai); o texto sai com a reescrita |
| O plano mestre listava "30 services" no Angular | São 6 services, 16 chamadas |
| `datetime.now()` cru na API | Fica para plano próprio (padrão transversal 6), já listado no CLAUDE.md da raiz |
| O card `days_off` do Angular recebia objetos e nunca mostrava folga | Corrigido: `/feriados` vira lista de datas no `admin.service` |
| O porta-retrato (`raspberry/sync.py`) não mandava token e levava 401 desde o gate de auth | `AMOR_API_TOKEN` opcional no serviço systemd |
| `esp32-cyd-widget` e `esp32-kitchen-timer-cloud` sem plataforma fixa: o core 3 do Arduino removeu `ledcSetup` e o build quebrava | `platform = espressif32@6.13.0`, como o `esp32-kitchen-timer` |
| `assistant_model.crud.pomodoro` ficou sem consumidor com a saída do `/api/pomodoro` | Plano próprio no `assistant_model` (remoção com a regra 4: busca de consumidores primeiro) |
| Teste do `travel-planner` desatualizado: o `RESPONSE_SCHEMA` não tem `informacoes_destino` | Plano próprio no `travel-planner` (ajustar o teste ao schema) |
| Os testes de UI da `regras-requisicao` exigem o navegador do Playwright, ausente na máquina | `npx playwright install chromium` antes do `npm test`; documentar no README da extensão |
| O `ng test` não faz checagem de tipos dos templates: o build quebrou num `never[]` do `amor` com a suíte verde | Corrigido o tipo; plano próprio para pôr `ng build` no `test:ci` do `assistant_ui` |
| `config.py` da API ainda tem como default de `ALEXA_API_URL` o IP do Node-RED antigo, e docstrings do `alexa_controller` falam em Node-RED | Plano próprio: default `http://alexa_service:1880/endpoint/alexa` e textos atualizados (o `.env` de produção já aponta para o `alexa_service`) |
| 11 pastas `pytest-cache-files-*` não saem nem com `rm -rf` (permissão do Windows) | Ficam no `.gitignore`; apagar à mão como administrador |

## 10. Desvios na implementação

| Previsto | Feito | Por quê |
|---|---|---|
| `api_contrato.py` | `nucleo_http.py` | Nome do núcleo, igual ao das outras APIs migradas |
| Campos de payload de terceiros em snake_case português | Mantidos como vêm (Nike, torrents, filmes) | Renomear não traz ganho e o `assistant_scrap` é o dono do formato |
| `/erros` (lista de erros da API) | Removida | Sem consumidor (o `getErrors` do Angular não era chamado) |
| Filtro de categoria da Nike | Removido; categorias planas em `/categorias-nike` | A página nova não usa o filtro; datas do Mongo (extended JSON) viram ISO |
| Torrents com `total_items` | Envelope com `has_next` | A fonte não informa o total |
| CORS | Restrito a `ORIGENS_CORS` (site, amazon.com.br, `null` do `travel-planner` aberto do disco, localhost) | §17 do padrão |
| Spotify desligado: 409 | `GET /painel/spotify` responde `{"active": false}`; só os comandos dão 409 | O firmware já esconde a tela com `active:false` |
| Claim do IoT antes do pareamento | 409 `AGUARDANDO_PAREAMENTO` com `Retry-After` | Era 200 com estado no corpo |
| Erros da extração (`/extracoes`) | 422 (página sem o dado) e 502 (fonte fora) | Antes, 200 com erro |
| Download da extração | Arquivo `extracao.py` | Nome estável |
| `POST /fotos` | 201 com o nome gravado e `Location` | Padrão |
| `get_widget_data` e `pomodoro_controller` | Removidos | Sem consumidor depois da migração |
| Mensagens do Pydantic | Em pt-BR (`_MENSAGENS`) | Problem Details legível para o usuário |
| `/feriados` | Envelope de `{data, nome, tipo}` | snake_case português |
| Hora do servidor | `agora_utc()` nas rotas novas | Padrão transversal 6 |
| nginx da rede local | `/api/v1/alexa/` e `/api/v1/painel` no lugar de `/api/alexa/` e `/api/widget/` | O painel de 7" fala pelo IP do Pi; teste `test_nginx_rede_local.py` |
| Requisições do painel de 7" | Texto `"<caminho>|<corpo JSON>"` montado em `painel_mesa.h` e separado pelo `w_envio` do `gerar_painel.py` | Um só gerador para POST, PATCH e DELETE no ESPHome |
| `flask-openapi3` só no `requirements.txt` da API | Também no `requirementsBase.txt` do `assistant_bot` | A base precisa ter a dependência antes do push da API (ordem de deploy) |

## 11. Pendências para retomar (estado em 2026-12-11, depois do deploy)

**Já feito:** deploy na ordem (scrap e bot → *Update Base Image* → API, schedule e `alexa_service`), `/readiness`
200, v1 respondendo pelo domínio e pela rede local, OTA do painel de 7" (192.168.0.127) lendo as rotas v1.

**Dispositivos e clientes (estão sem funcionar até serem atualizados):**
- [x] **CYD da mesa**: não será gravado agora; o S7 faz o papel dele (decisão do usuário, 2026-12-11). Gravar quando voltar a ser usado.
- [x] **Timer da cozinha, rede local** (`Desktop/projects/esp32-kitchen-timer`): gravado em 2026-12-11 pela USB; `GET timers` e `GET itens-lista` com 200.
- [ ] **Timer da cozinha comercial** (`Desktop/projects/esp32-kitchen-timer-cloud`): plugar e gravar. Já compila.
- [x] **`mi_remote`**: APK de release gerado e instalado no celular em 2026-12-11 (falta conferir a TV pelo app).
- [x] **Extensões da Amazon**: versões novas enviadas às lojas (2026-12-11).
- [x] **Regras de Requisição**: 0.12.0 enviada às duas lojas (2026-12-11). Quando as lojas publicarem, plano curto para remover `/api/regras/` e `/api/auth/google*`.
- [x] **Porta-retrato**: não existe mais (usuário, 2026-12-11). O `raspberry/sync.py` ficou sem consumidor: plano próprio para removê-lo.
- [ ] Conferir cada dispositivo depois de gravado: tarefas no CYD, timer soando na cozinha, TV pelo app.

**Commits que ficaram para decidir:**
- [ ] `esp32-cyd-widget`: as mudanças do v1 estão por cima de mudanças de agosto nunca commitadas (status da Alexa,
  flag `kitchen`). Revisar e commitar junto ou separar.
- [ ] `regras-requisicao`: havia mudanças anteriores sem commit (versão 0.11.2) além das do v1.
- Os demais clientes (timers, painel de 7", `mi_remote`, extensões da Amazon, `travel-planner`) não são repositórios
  git ou não têm nada commitado: o painel tem backup em `Desktop/projects/esp32-7inch-esphome.bak-2026-12-11`.

**Fechamento:**
- [ ] Marcar a fase 5 como concluída no `2026-12-10_padrao_api.md` quando todos os dispositivos estiverem gravados.

**Planos próprios a propor (regra 8, detalhes na §9):**
- [ ] Default de `ALEXA_API_URL` no `config.py` e textos do `alexa_controller` ainda falam do Node-RED.
- [ ] `assistant_model.crud.pomodoro` sem consumidor.
- [ ] Teste do `travel-planner` desatualizado (`informacoes_destino` no `RESPONSE_SCHEMA`).
- [ ] `ng build` no `test:ci` do `assistant_ui` (o `ng test` não checa tipos dos templates).
- [ ] Navegador do Playwright para os testes de interface da `regras-requisicao`.
- [ ] `datetime.now()` cru na API.
- [ ] Remover o `raspberry/sync.py` da API (o porta-retrato não existe mais) e a linha dele na tabela de consumidores.
- [ ] `scripts/build-chrome.js` da `regras-requisicao` chama o `zip` do sistema, que não existe no Windows (usar `zipfile` do Node ou do Python).

**Documentação da API:** `https://renoviana.com.br/api/v1/docs` (Swagger UI) e `/api/v1/openapi.json`, com Basic
Auth `SWAGGER_USER` (padrão `admin`) e `SWAGGER_PASS`, do `.env` do servidor. Local: `http://localhost:5001/api/v1/docs`.

## Checklist

- [x] Plano aprovado e arquivado aqui e nos repos afetados (`assistant_ui`, `assistant_schedule`, `assistant_scrap`,
  `assistant_bot`, `alexa_service`)
- [ ] Checklist de §20 do padrão
- [ ] Código, suítes, `flake8`, `ng test`, compilação dos firmwares
- [x] Docs
- [ ] Um commit por repositório
- [ ] Deploy na ordem da §6, dispositivos gravados e conferidos
- [ ] Plano mestre: fase 5 marcada
