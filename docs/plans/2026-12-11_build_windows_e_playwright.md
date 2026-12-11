# Build do Chrome e testes de interface funcionando no Windows

**Data:** 2026-12-11
**Status:** Aprovado em 2026-12-11; implementado
**Origem:** §9 e §11 do plano `assistant_api/docs/plans/2026-12-11_padrao_api.md` (regra 8)

## Projetos Afetados

- [x] `regras-requisicao`: `scripts/build-chrome.js`, `package.json`, `README.md`/`CLAUDE.md`.
- Sem consumidor afetado.

## 1. Objetivo

Dois problemas apareceram ao preparar a 0.12.0:
1. `npm run build:chrome` monta `dist/chrome` mas quebra no fim: chama o `zip` do sistema, que não existe no Windows.
   O zip da loja teve de ser feito à mão.
2. `npm test` quebra nos testes de interface: o `playwright` está instalado fora do projeto (em `C:\Users\renov\node_modules`)
   e sem o navegador baixado. O `CLAUDE.md` já avisa que ele não está no `package.json`.

## 2. Arquivos

- `scripts/build-chrome.js`: no lugar de `execFileSync('zip', ...)`:
  - usa o `zip` quando existir (Linux/macOS, como hoje);
  - no Windows, usa o `tar -a -c -f <zip> .` que vem com o Windows 10+ (bsdtar grava zip com `/` nos caminhos, que é o
    que a Chrome Web Store exige; o `Compress-Archive` do PowerShell 5.1 grava `\` e não serve).
- `package.json`: `playwright` entra em `devDependencies` (versão fixa) e um script `postinstall`/`test:setup` roda
  `playwright install chromium`. Assim `npm ci && npm test` funciona numa máquina nova.
- `CLAUDE.md` e `README.md`: comando de preparo dos testes e o porquê do `tar` no Windows.

## 3. Decisões e riscos

- **Alternativa ao `tar`:** uma dependência de zip em Node (`adm-zip`, `archiver`). Rejeitada: dependência nova só
  para o build, quando o sistema já tem a ferramenta.
- **`postinstall` baixando navegador:** pesa uns 150 MB na primeira vez. Se preferir, fica só como script
  `npm run test:setup`, chamado uma vez à mão. **Decisão:** script à mão (`npm run test:setup`), sem resposta do usuário à pergunta: fica a opção que não baixa nada sozinha.

## 4. Testes

- `npm run build:chrome` no Windows gera o zip, e o conteúdo bate com o zip feito à mão da 0.12.0 (mesma lista de
  arquivos, caminhos com `/`).
- `npm test` inteiro passando (unidade, interface e o e2e do Chrome).

## 5. Na implementação

- O teste "copiar código" do painel do DevTools falhava no Windows: a área de transferência devolve `\r\n`. O teste
  passou a normalizar as quebras de linha (a cópia em si estava certa).
- Zip do Chrome conferido: caminhos com `/`, mesmos arquivos do pacote da 0.12.0.

## Checklist

- [x] Plano aprovado e arquivado
- [x] Script, `package.json`, docs
- [x] `npm test` e `npm run build:chrome`
- [x] Commit e push (sem deploy)
