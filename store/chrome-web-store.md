# Publicação na Chrome Web Store

Tudo o que o painel do desenvolvedor (https://chrome.google.com/webstore/devconsole) pede, na ordem das abas.
Os nomes das abas e dos campos podem variar um pouco conforme o idioma e a versão do painel.

## 0. Antes: conta de desenvolvedor (uma vez só)

| Campo | O que pôr |
|---|---|
| Taxa de registro | US$ 5, paga uma vez no cartão |
| Verificação em duas etapas | Obrigatória na conta Google |
| Nome do editor (publisher) | O nome que aparece na loja como autor (seu nome ou marca) |
| E-mail de contato | Precisa ser verificado; aparece para os usuários |
| Status de comerciante (trader, exigência da UE) | **Não comerciante**, se a extensão é gratuita e você não age como empresa. Se declarar comerciante, a loja exige endereço e telefone públicos |

## 1. Pacote

| Campo | O que pôr |
|---|---|
| Arquivo | `dist/regras-requisicao-chrome.zip` (gere com `npm run build:chrome`) |

A versão do manifest precisa subir a cada envio novo. Ela vem do `manifest.json` da raiz.

## 2. Página na loja (Store listing)

| Campo | O que pôr |
|---|---|
| Nome | Vem do manifest: **Regras de Requisição** |
| Resumo | Vem do manifest (125 de 132 caracteres): *Bloqueie, redirecione e modifique requisições, headers, respostas e user-agent, injete scripts e inspecione tudo no DevTools.* |
| Descrição | Texto abaixo |
| Categoria | **Ferramentas do desenvolvedor** (Developer Tools) |
| Idioma | **Português (Brasil)** |
| Ícone da loja (128×128) | `icons/icon-128.png` |
| Capturas de tela (1280×800, de 1 a 5) | `store/captura-1-regra-com-excecao.jpg` … `store/captura-5-popup.jpg`, nessa ordem |
| Bloco promocional pequeno (440×280) | `store/promo-pequeno-440x280.jpg` (obrigatório) |
| Marquise (1400×560) | `store/promo-marquise-1400x560.jpg` (opcional; só é usada se a loja destacar a extensão) |
| Vídeo do YouTube | Opcional; deixe em branco |
| Site oficial | Opcional; deixe em branco (exige verificar o domínio no Search Console) |
| URL da página inicial | Opcional: o repositório ou a página do projeto, se for público |
| URL de suporte | Opcional: página de issues ou um e-mail de contato |
| Conteúdo adulto | **Não** |

### Descrição

```
Crie regras para controlar as requisições HTTP do navegador, sem mexer no código do site. Feito para desenvolvimento, testes e depuração.

O QUE DÁ PARA FAZER
• Redirecionar requisições: mande a API de produção para o servidor local, com grupos do regex ($1, $2) no destino.
• Substituir texto na URL: troque host, caminho ou valor de query.
• Parâmetros de query: adicione, troque ou remova.
• Modificar headers da requisição e da resposta: Authorization, CORS, cache, o que precisar.
• Trocar o User-Agent: emule iPhone, Android, iPad e outros (header e navigator.userAgent).
• Seletor de user-agent no ícone da barra: 32 predefinições em grupos (navegadores, celulares, robôs), para o site atual ou para todo o navegador, com navigator e Client Hints coerentes. Salve as suas também.
• Simular respostas de API: substitua o corpo inteiro, procure e troque, ou mescle JSON numa resposta de fetch/XHR.
• Modificar o corpo de POST/PUT enviados pela página.
• Cancelar requisições por palavra-chave ou URL, com um aviso no canto da página mostrando o que foi bloqueado.
• Atrasar requisições para simular rede lenta.
• Inserir JavaScript ou CSS em qualquer site, ou importar userscripts do Tampermonkey.

PAINEL "FERRAMENTAS" NO DEVTOOLS
• Lista as requisições da aba e mostra quais regras agiram em cada uma.
• Detalhes da requisição: headers, corpo e resposta formatada (em árvore ou texto puro).
• Gera o código da requisição em Python, JavaScript, cURL, PHP e Go.
• Cria uma regra a partir de uma requisição, pelo menu de contexto.
• Editor de cookies do site: ver, criar, editar, apagar, importar e exportar.

CONDIÇÕES FLEXÍVEIS
• Compare URL, host ou caminho com "igual a", "contém", regex ou wildcard.
• Várias condições por regra, combinadas com OU ou com E.
• Condições pela URL pedida ou pelo site aberto na aba.
• Exceções (whitelist): por exemplo, bloquear "ads" em todo lugar, menos no seu site.
• Filtros por tipo de recurso e por método HTTP.
• Testador embutido: cole uma URL e veja se a regra vale e qual será o resultado.

PRÁTICO
• Liga e desliga cada regra, ou tudo de uma vez, pelo ícone na barra.
• Importa e exporta as regras em JSON.

PRIVACIDADE
Tudo fica no seu navegador. A extensão não tem servidor, não coleta dados e não envia nada a ninguém.

OBSERVAÇÕES
• "Inserir scripts" usa a API de scripts do usuário do Chrome: ligue "Permitir scripts do usuário" em chrome://extensions → Detalhes desta extensão.
• No Chrome, simular resposta, modificar o corpo e atrasar valem para requisições fetch/XMLHttpRequest feitas pela página.
```

## 3. Práticas de privacidade (Privacy practices)

### Finalidade única (single purpose)

```
Permitir que o usuário crie regras para inspecionar e modificar as requisições HTTP do próprio navegador (bloquear, redirecionar, alterar URL, headers, corpo e resposta, atrasar e injetar scripts) para desenvolvimento e testes de sites.
```

### Justificativa de cada permissão

| Permissão | Justificativa (cole no campo) |
|---|---|
| `declarativeNetRequest` | `Aplica as regras do usuário de bloquear, redirecionar e alterar parâmetros de query e headers das requisições, por meio de regras declarativas.` |
| `declarativeNetRequestWithHostAccess` | `Os redirecionamentos e as alterações de headers precisam de acesso aos sites onde as regras do usuário valem.` |
| `storage` | `Guarda localmente as regras criadas pelo usuário e o estado de ligado/desligado.` |
| `webRequest` | `Só observa (não bloqueia) os erros de requisição para identificar quando uma regra de cancelamento do usuário barrou algo e mostrar o aviso na página.` |
| `webNavigation` | `Acompanha a URL da página de cada aba para aplicar as condições e exceções baseadas no site aberto (ex.: "bloquear em todo lugar, menos no meu site").` |
| `cookies` | `Editor de cookies no painel do DevTools da extensão: lista, cria, edita, exclui, importa e exporta os cookies do site que o usuário está inspecionando, a pedido dele. Os cookies não saem do navegador.` |
| `userScripts` | `Executa o JavaScript e o CSS que o próprio usuário escreve nas regras de "Inserir scripts", só nas páginas que ele escolheu. É a API indicada pelo Chrome para scripts fornecidos pelo usuário.` |
| Permissão de host (`<all_urls>`) | `As regras são criadas pelo usuário e podem valer para qualquer site que ele escolher; a extensão não sabe de antemão quais. Nada é lido ou enviado fora do navegador.` |

### Código remoto

O painel pergunta: **"Você está usando código remoto?"**

- **Recomendo responder "Sim"**, com a justificativa abaixo. Pode ser que um revisor considere a regra "Inserir scripts" com a opção **URL** (que coloca um `<script src>` na página) como código remoto. Declarar e explicar é mais seguro do que ter a extensão rejeitada por omissão.
- A alternativa é responder "Não" e tirar a opção de script por URL antes de publicar. Os scripts por código continuam, porque código escrito pelo usuário pela API `userScripts` não conta como código remoto.

```
A extensão não baixa nem executa código próprio de servidores. Todo o código dela está no pacote. A única exceção é escolha do usuário: na regra "Inserir scripts", ele pode indicar a URL de um script ou CSS para carregar nas páginas que escolher, e o código que ele escreve é executado pela API userScripts. Nada é injetado sem uma regra criada e ligada pelo próprio usuário.
```

### Uso de dados

| Pergunta | Resposta |
|---|---|
| Que dados do usuário você coleta? | **Nenhum** (não marque nenhuma caixa). "Coletar" é transmitir para fora do dispositivo, e a extensão não envia nada |
| Não vendo nem transfiro dados a terceiros fora dos casos permitidos | Marque |
| Não uso nem transfiro dados para fins não relacionados à finalidade única | Marque |
| Não uso nem transfiro dados para avaliar crédito ou conceder empréstimos | Marque |
| URL da política de privacidade | `https://renoviana.com.br/privacidade/regras-requisicao`, ao lado da política da extensão da Amazon (`/privacidade`). Ela entra no ar com o deploy da `assistant_api` |

## 4. Distribuição

| Campo | O que pôr |
|---|---|
| Visibilidade | **Pública**; ou **Não listada**, para só quem tiver o link instalar (mesma revisão) |
| Regiões | Todas |
| Preço | Gratuita (a loja não processa mais pagamentos) |

## 5. Instruções de teste (para o revisor; opcional)

```
Não há login nem servidor. Para testar:
1. Abra as opções da extensão (ícone na barra → Gerenciar).
2. Nova regra → Cancelar requisição → condição "Requisição · URL · contém · /ads/" → Salvar. Abra um site com anúncios: os pedidos com "/ads/" são bloqueados e aparece um aviso no canto superior direito.
3. Nova regra → Modificar headers → "Definir X-Teste = ok" nos headers da requisição → Salvar. Em https://httpbin.org/headers o header aparece na resposta.
4. Abra o DevTools (F12) → aba "Ferramentas": aparecem as requisições da aba e a visão Cookies.
5. Inserir scripts exige ligar "Permitir scripts do usuário" em chrome://extensions → Detalhes desta extensão.
```

## Depois do envio

- A revisão leva de algumas horas a alguns dias. Acesso a todos os sites, `webRequest` e `userScripts` costumam levar a uma revisão mais demorada.
- Cada atualização passa por revisão de novo. Lembre de subir a versão do manifest.
