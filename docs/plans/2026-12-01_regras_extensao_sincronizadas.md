# Login com Google na API e regras da extensão sincronizadas

**Data:** 2026-12-01
**Status:** Aprovado em 2026-12-01 e implementado (versão 3: o mesmo botão e o mesmo `GOOGLE_CLIENT_ID` do Garimpo)

## Projetos Afetados

- [x] `assistant_model`: Document `RegrasExtensao`, CRUD `crud/regras_extensao.py` e
  `crud.api_token.get_api_token_hash`
- [x] `assistant_api`:
  - login com Google (`POST /api/auth/google`), com o botão na tela `/login`;
  - sessão da extensão;
  - `GET`/`PUT /api/regras/`;
  - página de privacidade da extensão.
- [x] `regras-requisicao` (extensão do Firefox): "Entrar com Google" e sincronização pela API
- [ ] `carros_app`: não muda (só serviu de referência)
- [ ] `assistant_bot`, `assistant_schedule`, `assistant_ui`, `flutter_pomodoro`: não mudam

---

## 1. Objetivo

A tela `/login` da API ganha o botão "Entrar com Google", o mesmo do Garimpo, com o mesmo Client ID
(`GOOGLE_CLIENT_ID`, que já está no `.env` compartilhado). Ao entrar, a pessoa recebe a mesma sessão que as interfaces
web já usam, presa ao token que ela já tem: nenhum token novo é emitido. A extensão Regras de Requisição usa o mesmo
login para guardar as regras na API e sincronizá-las entre os computadores.

---

## 2. Escopo das Alterações

### 2.1 `assistant_model`

**Arquivos:**
- `src/assistant_model/model/me/RegrasExtensao.py` (novo)
- `src/assistant_model/crud/regras_extensao.py` (novo)
- `src/assistant_model/crud/api_token.py`: ganha `get_api_token_hash` (módulo existente só ganha)
- `scripts/manage_indexes.py`: sem mudança, porque ele descobre os Documents sozinho e cria o índice único a partir do `meta`
- `src/assistant_model/crud/chat_inalcancavel.py`: `regras_extensao` em `IGNORADAS` (tem `telegram_id`, mas nenhum job
  age por ela). O `test_chat_inalcancavel_crud.py` exige isso de toda coleção com `telegram_id`; achado na
  implementação
- `tests/test_regras_extensao_crud.py` (novo) e teste de `get_api_token_hash`
- `CLAUDE.md`

**Detalhamento:**
- `RegrasExtensao` (coleção `regras_extensao`, alias `assistant-db`, declarada só aqui): um documento por usuário.
  - `telegram_id`: `IntField(required)`, índice **único**.
  - `regras`: `ListField(DictField)`, default `[]`.
  - `datas`: `DictField`, default `{}` (id da regra → última alteração, em ms).
  - `exclusoes`: `DictField`, default `{}` (id excluído → quando).
  - `versao`: `IntField`, default `0`.
  - `atualizado_em`: `DateTimeField`, UTC naive.
- `crud.regras_extensao`:
  - `get_regras_extensao(telegram_id)`.
  - `salvar_regras_extensao(telegram_id, regras, datas, exclusoes, versao_esperada) -> Optional[int]`: grava só se a
    versão no banco ainda é a esperada. É um `update` condicional, numa ida só. Com versão 0 e sem documento, cria.
    Devolve a nova versão, ou `None` se outro computador gravou antes.
- `crud.api_token.get_api_token_hash(telegram_id) -> Optional[str]`: o hash do token atual (`.only("api_token")`).
  Serve para prender a sessão do login com Google ao token que já existe.
- Sem migração: coleção nova; `Usuario` não muda.

### 2.2 `assistant_api`

**Arquivos:**
- `config.py`: lê `GOOGLE_CLIENT_ID` (já existe no `.env` compartilhado) e `GOOGLE_LOGIN_USUARIOS` (nova)
- `requirements.txt`: `PyJWT[crypto]`, a mesma verificação do Garimpo
- `controller/auth_controller.py` (só ganha):
  - `verificar_google(credential)`: verificação copiada do `carros_app/backend/app/auth.py`;
  - `emitir_sessao_extensao`;
  - `resolver_sessao_extensao`.
- `router/auth_router.py` (só ganha):
  - `GET /api/auth/google/config`;
  - `POST /api/auth/google`.
- `router/regras_router.py` e `controller/regras_controller.py` (novos)
- `app.py`:
  - `/api/auth/google` em `AUTH_EXEMPT_PREFIXES`;
  - o gate aceita a sessão da extensão só em `/api/regras/`;
  - rota `privacidade/regras-requisicao`.
- `templates/login/index.html`: botão do Google acima do campo de token (só aparece com `GOOGLE_CLIENT_ID`)
- `templates/privacidade/regras-requisicao.html` (novo), no visual da `/privacidade` da extensão da Amazon
- `swagger_spec.py`, `README.md`, `CLAUDE.md` e testes novos `tests/test_auth_google.py` e `tests/test_regras.py`
- `tests/conftest.py`:
  - o `jwt` sai da lista de stubs (o PyJWT virou dependência real, e os testes conferem a assinatura de verdade);
  - CRUDs novos em memória.
- `tests/test_rotas_sem_teste.py`: duas linhas acima de 120 colunas, que já existiam, quebradas para o `flake8` passar
  (regra 8)
  - No `CLAUDE.md`, as chaves públicas do Google entram em "HTTP que fica aqui", como o LWA da Alexa.

**Detalhamento:**
- **`GET /api/auth/google/config`:** devolve `{"client_id": ...}`, ou `404` sem `GOOGLE_CLIENT_ID`, como o
  `/auth/config` do Garimpo. A tela de login e a extensão leem o Client ID daqui, sem cópia no código.
- **`POST /api/auth/google`** com `{"credential": <id_token>, "destino": "web" | "extensao"}`:
  - Confere o token como o Garimpo:
    - assinatura pelas chaves públicas do Google, com cache de 1 h;
    - `aud` igual ao `GOOGLE_CLIENT_ID`, `iss`, `exp` e `iat`;
    - token emitido há no máximo 10 min;
    - `email_verified`.
  - Acha o `telegram_id` pelo e-mail em `GOOGLE_LOGIN_USUARIOS` (`email=telegram_id`, separados por vírgula). E-mail
    fora da lista dá `403`.
  - O usuário precisa ter token cadastrado (`get_api_token_hash`); sem ele, `403`.
  - **Web:** grava o cookie de sessão de hoje (`telegram_id` + hash do token, igual ao `/api/auth/login`). Revogar o
    token derruba a sessão.
  - **Extensão:** devolve `{"sessao": ..., "email": ...}`.
- **Sessão da extensão:**
  - texto assinado com a `FLASK_SECRET_KEY` (o mesmo mecanismo do cookie), com `telegram_id` e hash do token;
  - vale 180 dias e enquanto o token não mudar;
  - vai em `Authorization: Bearer`;
  - o gate só a aceita em `/api/regras/`: se vazar, não abre o resto da API;
  - nada é gravado no Mongo.
- **Regras:**
  - `GET /api/regras/` devolve `{"regras", "datas", "exclusoes", "versao"}`.
  - `PUT /api/regras/` com a versão lida devolve `200 {"versao"}`, ou `409 {"versao": atual}` quando outro computador
    gravou antes.
  - `401` sem usuário.
  - `400` (`CustomError`) com corpo inválido, regra sem `id`, mais de 1.000 regras ou mais de 1 MB.
  - A junção fica na extensão: a API só guarda e controla a versão.
- **Privacidade:** a política da extensão fica em `https://renoviana.com.br/privacidade/regras-requisicao`, ao lado
  da `/privacidade` da extensão da Amazon. É essa URL que vai para a Chrome Web Store.

### 2.3 `regras-requisicao` (extensão do Firefox)

**Arquivos:**
- `src/background/sync.js`: troca o Drive pela API
- `background.js`, `src/options/*`
- `tests/sync.test.js`, `tests/ui/options.ui.js`
- `README.md`, `PRIVACY.md`, `store/chrome-web-store.md` (URL nova da política)

**Detalhamento:**
- **Janela de sincronização:**
  - Campo **Servidor**, com padrão `https://renoviana.com.br`.
  - Botão **Entrar com Google**:
    - lê o Client ID em `/api/auth/google/config`;
    - abre o login do Google por `identity.launchWebAuthFlow` (`response_type=id_token`, `nonce` aleatório
      conferido na volta);
    - manda o `id_token` para `POST /api/auth/google` com `destino: "extensao"`;
    - guarda a sessão.
  - A janela mostra a URL de redirecionamento da extensão. Ela é a mesma em todo computador.
- **Ciclo:**
  - `GET`, junta (`syncmerge.js`, sem mudança), grava no local o que mudou e faz `PUT` com a versão.
  - Com `409`, repete até 3 vezes.
  - Roda ao entrar, ao abrir o navegador, a cada 5 min e 2 s depois de uma alteração.
  - Com `401`, mostra "Entre de novo com o Google".
- Sai o código do Google Drive (não commitado). O interruptor geral (Ativo) continua sem sincronizar.

---

## 3. Fluxo

```
Tela /login (web):  botão do Google ─▶ id_token ─▶ POST /api/auth/google {destino: web} ─▶ cookie de sessão

Extensão:           launchWebAuthFlow (Google, mesmo Client ID) ─▶ id_token
                    POST /api/auth/google {destino: extensao} ─▶ confere com as chaves do Google
                       e-mail → telegram_id (GOOGLE_LOGIN_USUARIOS) → get_api_token_hash
                    ◀─ {sessao}  (assinada: telegram_id + hash do token)
                    GET/PUT /api/regras/ (Bearer sessão) ─▶ gate: só /api/regras/ ─▶ get/salvar_regras_extensao
```

---

## 4. Competência

| Pedaço | Onde mora |
|---|---|
| Document, índice, gravação condicional, hash do token | `assistant_model` |
| Verificação do `id_token`, sessão assinada, gate, validação, 401/409 | `assistant_api` (controller + router) |
| Junção regra por regra, agendamento, login na janela do Google | extensão |

Buscar as chaves públicas do Google é autenticação, não extração. Isso fica na API, como no Garimpo, e entra na lista
de exceções do `CLAUDE.md`. Não há `.objects()` na API.

---

## 5. Decisões e Riscos

- **Mesmo Client ID do Garimpo (`GOOGLE_CLIENT_ID`)**, sem segredo. No Google Cloud você só acrescenta, nesse
  cliente:
  - `https://renoviana.com.br` em **Origens JavaScript autorizadas** (para o botão da tela `/login`);
  - a URL de redirecionamento da extensão (`https://<id>.extensions.allizom.org/`, mostrada na janela) em **URIs de
    redirecionamento autorizados**.
- **Nenhum token novo.** `POST /api/auth/token` substitui o token atual e derrubaria o widget ESP32, o Node-RED, o
  painel de 7" e o `assistant_schedule`. O login com Google cria uma sessão presa ao token que já existe.
- **Quem pode entrar:** só os e-mails de `GOOGLE_LOGIN_USUARIOS`. Hoje, o seu, ligado ao seu `telegram_id`.
- **Sessão da extensão vazada** só lê e grava as suas regras, por até 180 dias. Trocar o token derruba todas.
- **Regras podem conter segredos** (por exemplo, um header `Authorization` numa regra). Elas vão para o seu Mongo,
  por HTTPS.
- **Verificação duplicada:** a mesma conferência de `id_token` já existe no Garimpo. Agora ela fica copiada na API, e o
  `viagem_app` e o `pedal_app` provavelmente têm outra cópia. Levanto num plano próprio levá-la para uma função do
  `assistant_util`; não entra aqui, para não mexer no login de três apps em produção.
- **Dependência:** `PyJWT[crypto]` entra no `requirements.txt` da API e vai para a base no *Update Base Image*. Se a
  base já a tiver por causa do Garimpo, nada muda.
- **Deploy:**
  - antes de tudo, rode `manage_indexes.py --apply`;
  - ordem: `assistant_model` → *Update Base Image* → confirmar a base → push da `assistant_api`;
  - ponha `GOOGLE_LOGIN_USUARIOS` no `assistant_project/.env` e no `assistant_bot/.env.example`;
  - push e deploy só quando você pedir.
- **A versão do Chrome não entra neste plano.** O mesmo login funciona lá com `chrome.identity`; fica para depois.

---

## 6. Testes

- **`assistant_model`** (mongomock):
  - criar e ler;
  - versão certa grava e versão errada devolve `None`;
  - duas criações simultâneas: só uma grava;
  - isolamento por usuário;
  - `get_api_token_hash` com e sem token.
- **`assistant_api`** (chaves do Google e CRUD mockados, tokens assinados no teste com uma chave RSA própria):
  - `config` com e sem Client ID;
  - `id_token` válido (web grava sessão, extensão recebe a sessão);
  - recusas: assinatura errada, `aud` errado, vencido, velho demais, e-mail não verificado, e-mail fora da lista e
    usuário sem token;
  - a sessão da extensão abre `/api/regras/` e **não** abre outra rota;
  - a sessão morre quando o token muda;
  - regras: `GET`/`PUT`, `409`, `401` e `400`;
  - `/login` com o botão e página de privacidade pública.
- **Extensão** (API e Google falsos):
  - dois computadores com edições ao mesmo tempo e exclusão;
  - `409`;
  - sessão recusada;
  - desconectada não chama a rede;
  - login com `nonce` conferido;
  - teste de tela.
- Suítes inteiras e `flake8`/lint dos três projetos.

---

## 7. Checklist

- [ ] `assistant_model`: Document, CRUDs, índice, testes, `CLAUDE.md`, plano em `docs/plans/`
- [ ] `assistant_api`:
  - login Google, sessão da extensão, gate e regras;
  - botão no `/login` e página de privacidade;
  - `requirements.txt`, swagger, README, `CLAUDE.md` e testes;
  - plano em `docs/plans/`.
- [ ] Extensão:
  - login e transporte pela API, interface e testes;
  - README e `PRIVACY.md`;
  - URL da política no guia da loja.
- [ ] Suítes e lint passando
- [ ] Um commit por repositório, na `main`
- [ ] Plano próprio proposto: verificação do `id_token` do Google num lugar só (`assistant_util`)
- [ ] Push/deploy só quando você pedir, na ordem model → base → API
