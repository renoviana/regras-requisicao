# Política de privacidade: Regras de Requisição

Versão publicada: https://renoviana.com.br/privacidade/regras-requisicao

Última atualização: 2 de dezembro de 2026.

A extensão Regras de Requisição (Firefox e Chrome) aplica regras que você mesmo cria sobre as requisições do
navegador: bloquear, redirecionar, alterar headers, corpo e resposta, atrasar e inserir scripts.

## O que a extensão acessa

Para aplicar as regras que você cria, a extensão vê as URLs, os headers e, quando há regra para isso, o corpo das
requisições feitas pelo navegador. Ela também vê a URL da página aberta em cada aba. Esse acesso acontece só dentro do
seu navegador, no momento da requisição, e serve só para decidir se uma regra se aplica. A extensão não coleta nem envia
o seu histórico de navegação, o conteúdo das requisições e respostas, senhas, cookies ou dados de formulários.

O editor de cookies do painel do DevTools lê e altera os cookies do site que você está inspecionando, só quando você
abre a visão Cookies e só dentro do navegador. Os cookies não entram na sincronização e não são enviados a nenhum
servidor. A exportação copia os cookies para a sua área de transferência, por ação sua.

O bloqueador (versão do Firefox, desligado até você ligar) baixa as listas de filtros que você marcar dos endereços
delas (por exemplo `easylist.to`, `ublockorigin.github.io`, `pgl.yoyo.org`), sem cookies. Esses servidores veem só
o pedido da lista, como qualquer download. A decisão do que bloquear e esconder acontece toda dentro do navegador.

## O que fica guardado

As regras que você cria ficam no armazenamento local da extensão, no seu computador. Elas só saem dali em dois casos,
ambos por escolha sua: quando você usa **Exportar**, que gera um arquivo que você mesmo salva, e quando você liga a
sincronização.

## Sincronização entre computadores (opcional)

Se você entrar com o Google na janela de sincronização (na versão do Firefox), as suas regras passam a ser guardadas no
servidor `renoviana.com.br`, operado por nós, para aparecer nos seus outros computadores. São enviadas as regras, como
você as criou (elas podem conter o que você mesmo escreveu, como valores de headers), e as datas de alteração e de
exclusão de cada regra. Do login com o Google, a extensão usa só o seu e-mail, para identificar a sua conta. A
sincronização usa HTTPS, e só a sua conta lê as suas regras. O Firefox pede a sua permissão para esse envio antes do login, e você pode retirá-la quando quiser no gerenciador de extensões. Ao sair, nada mais é enviado.

## Compartilhamento

Nenhum dado é vendido ou compartilhado com terceiros. Sem a sincronização ligada, a extensão não envia nada a nenhum
servidor. Os únicos pedidos de rede que ela causa são os que as suas regras definem, como um redirecionamento para uma
URL que você escolheu, e o download das listas de filtros do bloqueador, quando ele está ligado.

## Código remoto

Todo o código da extensão está incluído no pacote instalado. A extensão só executa código que você mesmo escreve, ou
indica por URL, nas regras de "Inserir scripts", e apenas nas páginas que você escolheu.

## Contato

Dúvidas sobre esta política: renotviana@gmail.com.
