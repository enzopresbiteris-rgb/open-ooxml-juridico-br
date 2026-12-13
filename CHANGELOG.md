# Histórico de alterações | open-ooxml-juridico-br

Registro das entregas públicas do auditor `open-ooxml-juridico-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579). O pacote adota versionamento semântico (`MAJOR.MINOR.PATCH`) e preserva códigos de saída estáveis (`0`, `1` e `2`) e saída JSON determinística em Node.js 22 ou superior.

## 2.0.0 (2026-12-12)

Esta edição consolida a prontidão de lançamento com cobertura integral das regras OOXML, benchmarks reproduzíveis, integração em Python e matriz de CI multiplataforma.

- **Benchmarks locais reproduzíveis:** novo script [scripts/bench.mjs](scripts/bench.mjs) acionado via `npm run bench` (ou `npm.cmd run bench` no PowerShell), medindo criação em memória (`buildDocx`), leitura OPC/XML (`readDocx`) e validação (`validateDocx`) em documentos STORE e DEFLATE de 20 e 200 parágrafos. Os resultados medidos estão registrados em [docs/BENCHMARKS.md](docs/BENCHMARKS.md).
- **Exemplo executável em Python:** novo script [examples/auditar_cli.py](examples/auditar_cli.py) escrito apenas com biblioteca padrão do Python 3.12+, gerando e auditando um DOCX sintético via `bin/cli.mjs` com validação do relatório JSON.
- **Matriz de CI Node e Python:** `.github/workflows/ci.yml` executa testes, smoke test de benchmark, higiene e conferência de empacotamento em `ubuntu-latest` e `windows-latest` (Node.js 22 e 24), além de validar `examples/auditar_cli.py` em Python 3.12 e 3.13.
- **Cobertura de 100% em `src/`:** incorpora regressões para herança de fonte e cor em `tblStyle`, sinalização de `margins-missing` sem `sectPr`, validações de raiz XML, instruções de processamento, encoding inválido, nomes ZIP sem flag UTF-8 e cabeçalhos ZIP64 truncados.
- **Documentação de prontidão:** atualização de `CITATION.cff`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` e READMEs bilíngues para a linha `2.0.0`.

## 1.0.0

Primeira edição pública da CLI `ooxml-juridico-br` e da API modular para auditoria determinística de arquivos DOCX no padrão jurídico brasileiro.

- Comandos `check`, `batch` e `sample` e API JavaScript com perfil padrão `sobrio-br`, configuração JSON parcial e relatório estruturado sem vazamento de trechos do texto.
- Verificação de integridade ZIP com CRC32 após descompressão, relacionamentos OPC, XML 1.0 (UTF-8 e UTF-16) e partes obrigatórias em arquivos STORE e DEFLATE.
- Triagem monocromática de texto (`w:color`), sombreamento (`w:shd`), realce (`w:highlight`) e sublinhado (`w:u`), com resolução de estilos usados e cores temáticas.
- Detecção CommonMark via `micromark` de links inline, referências na mesma parte e autolinks (`markdown-link`), respeitando o teto de 500.000 unidades UTF-16 (`markdown-input-limit`).
- Verificação de Arial 12 pt e margens de 850 twips nos quatro lados (tolerância de 10 twips), além de triagem textual ligada ao Provimento CFOAB 205/2021.

## 0.1.0 (2026-12-03)

Versão fundacional do leitor OOXML/OPC local com construtor sintético `buildDocx`, suíte nativa `node --test` e portão determinístico de higiene `scripts/hygiene.mjs`.
