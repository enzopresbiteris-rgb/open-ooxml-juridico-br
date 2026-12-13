# Como contribuir | open-ooxml-juridico-br

Este guia orienta contribuições de código, casos de teste e documentação para o `open-ooxml-juridico-br`, projeto MIT mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579). Para vulnerabilidades de segurança ou exposição de dados, utilize o canal privado em [SECURITY.md](SECURITY.md).

## Ambiente e verificação local

O projeto requer Node.js 22 ou superior com instalação das dependências fixadas pelo lockfile (`micromark` como única dependência de produção) e Python 3.12 ou superior para executar a suíte completa de testes (`npm test`, incluindo a integração por linha de comando em `examples/auditar_cli.py`). No PowerShell do Windows, use `npm.cmd` e `py -3`.

```sh
npm ci
npm test
npm run bench -- --iterations 20 --json
node scripts/hygiene.mjs
npm pack --dry-run --ignore-scripts --json | node scripts/check-package.mjs
python examples/auditar_cli.py
```

Não adicione `devDependencies`, `optionalDependencies` ou dependências sem justificativa verificada; o teste de higiene trava a lista de dependências contra o `package-lock.json`.

## Regras OOXML e testes de regressão

Toda correção de bug ou nova checagem deve acompanhar o menor arquivo DOCX sintético capaz de reproduzir a diferença. A função `buildDocx` em `src/docx-builder.mjs` constrói documentos válidos em memória, e a suíte em `test/audit.test.mjs` mostra como alterar partes XML específicas e reempacotar o ZIP.

- **Estabilidade de contrato:** preserve os códigos de saída da CLI (`0`, `1` e `2`), a ordenação determinística das regras e o esquema JSON dos relatórios, que nunca reproduzem trechos literais do documento auditado.
- **Referências normativas:** cite a seção da especificação ECMA-376, da nota ZIP da PKWARE, do W3C XML 1.0, do CommonMark 0.31.2 ou do Provimento CFOAB 205/2021 quando alterar a semântica de uma regra.
- **Escrita e codificação:** use UTF-8 com fim de linha LF, sem travessões tipográficos (U+2013 ou U+2014) nem aspas curvas em documentação ou código-fonte. Escapes Unicode desses caracteres só entram em `test/`.

## Privacidade e dados sintéticos

Nunca anexe ou copie peças reais de clientes, documentos de processos judiciais, números CNJ reais, CPFs, caminhos locais de máquina ou credenciais em issues, pull requests ou fixtures. Todos os exemplos e testes da árvore devem permanecer 100% sintéticos e compatíveis com a Lei 13.709/2018 (LGPD).

## Fluxo de pull request e inglês

Informe no pull request a motivação, o impacto nas regras do perfil `sobrio-br` e os resultados dos comandos acima. In English: use Node.js 22+, run `npm ci`, `npm test`, `npm run bench -- --iterations 20 --json`, and `node scripts/hygiene.mjs`, keep CLI exit codes and JSON ordering stable, use synthetic DOCX fixtures only, and follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
