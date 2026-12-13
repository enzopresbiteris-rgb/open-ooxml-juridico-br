# open-ooxml-juridico-br

[Read in English](README.en.md)

Audite arquivos DOCX antes de entregar ou protocolar uma peça. A CLI localiza falhas de integridade, resíduos de Markdown e diferenças de formatação. Use a saída JSON para automatizar a conferência e os achados por parágrafo ou seção para localizar o que revisar no documento.

```text
DOCX -> ZIP e CRC32 -> pacote OPC e XML -> texto e formatacao
                                              |
                                              v
                              perfil -> relatorio -> codigo de saida
```

## Primeira execução

Requer Node.js 22 ou superior. Quando a versão 2.0.0 estiver disponível no npm, execute com `npx` (`npx.cmd` no PowerShell do Windows).

```sh
npx --package=open-ooxml-juridico-br@2.0.0 -- ooxml-juridico-br sample amostra.docx
npx --package=open-ooxml-juridico-br@2.0.0 -- ooxml-juridico-br check amostra.docx --json
```

Em uma cópia do repositório, instale as dependências fixadas e use a CLI local (`npm.cmd` no PowerShell).

```sh
npm ci
node bin/cli.mjs sample amostra.docx
node bin/cli.mjs check amostra.docx --json
node bin/cli.mjs batch documentos --json
```

Substitua `documentos` pelo diretório dos DOCX. A instalação pode consultar o registro npm. A execução da auditoria é local e funciona offline com as dependências instaladas.

| Comando | Resultado |
| --- | --- |
| `check <arquivo.docx>` | Relatório com o perfil, a classe OOXML e o resultado por regra. |
| `batch <diretório>` | Auditoria dos arquivos DOCX da pasta, em ordem de nome, sem recursão. |
| `sample <saída.docx>` | Cria uma amostra fictícia aprovada pelo perfil padrão. Preserva qualquer arquivo existente no destino. |

`check` e `batch` aceitam `--profile sobrio-br`, `--config regras.json` e `--json`. O código **0** indica aprovação, **1** indica reprovação (incluindo `file-read` em `ooxml-structure` quando `check` recebe um arquivo ausente ou ilegível) e **2** indica uso inválido, configuração inválida ou falha de execução do comando (como diretório inexistente em `batch`). Avisos permitem aprovação. Um lote vazio retorna 0 com total zero.

## Entrada e saída sintéticas

Use o JSON de exemplo para gerar um DOCX com duas ocorrências intencionais.

```sh
node examples/gerar-e-auditar.mjs examples/entrada-sintetica.json amostra-sintetica.docx
```

A [entrada JSON](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/entrada-sintetica.json) define dois parágrafos e uma margem esquerda de 900 twips. A [saída JSON integral](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/saida-sintetica.json) registra dois erros e código de saída 1. O link literal está no segundo parágrafo e a margem fora da tolerância está na primeira seção.

```json
{
  "file": "amostra-sintetica.docx",
  "approved": false,
  "profile": "sobrio-br",
  "conformance": "transitional",
  "errors": 2,
  "warnings": 0
}
```

O relatório também inclui `profileHash` (SHA-256 canônico da configuração efetiva de regras e tipografia) e `rules` com `id`, `status`, `count` e até 100 achados por regra. A contagem inclui todos os achados, inclusive além dos 100 exibidos. `batch --json` devolve `profile`, `profileHash`, `summary` e `reports`. Os relatórios registram o nome do arquivo e localizam os achados sem reproduzir trechos do texto. Os índices de parágrafo, seção e estilo começam em 1 dentro da parte OOXML.

## Perfil `sobrio-br`

| Regra | O que verifica |
| --- | --- |
| `ooxml-structure` | Diretório e cabeçalhos ZIP, tamanhos, CRC32 de cada entrada, tipos de conteúdo, relacionamentos internos, partes obrigatórias, XML bem-formado e a estrutura básica do WordprocessingML. Sempre ativa. |
| `no-ai-dashes` | Travessão U+2014 e meia-risca U+2013 no texto. |
| `no-markdown-leak` | Links CommonMark e marcadores textuais como `**`, títulos iniciados com `#` e crases de código. |
| `no-placeholders` | `[INSERIR ...]`, `[PREENCHER ...]`, `[PLACEHOLDER]`, `{{...}}` e os tokens maiúsculos `TODO`, `TBD` e `XXXX`. |
| `monochrome-palette` | Cor de texto (`w:color`), sombreamento (`w:shd`), marca-texto (`w:highlight`) e cor de sublinhado (`w:u`). Aceita `auto` e RGB com R, G e B iguais. Para marca-texto, aceita `none`, `white`, `black`, `lightGray` e `darkGray`. |
| `typography-margins` | Arial 12 pt e margens superior, direita, inferior e esquerda de 850 twips (cerca de 1,5 cm), com tolerância inclusiva de 10 twips por lado. |
| `oab-ethics-text` | Triagem de expressões associadas a alegações de êxito, promessas de resultado e menções a símbolos oficiais. |

A regra de triagem textual pode sinalizar citações, negações e textos alheios à publicidade. A revisão humana deve considerar o contexto. O Provimento CFOAB nº 205/2021 trata dos símbolos oficiais no art. 5º, § 2º, e de promessa de resultados em publicidade ativa no art. 6º. [Texto oficial do CFOAB](https://www.oab.org.br/leisnormas/legislacao/provimentos/205-2021)

As seis regras configuráveis bloqueiam por padrão. Uma configuração parcial pode definir cada regra como `error`, `warn` ou `off`. Configure `marginTwips` com um número para os quatro lados ou com um objeto com as chaves `top`, `right`, `bottom` e `left`. Chaves omitidas conservam o padrão.

```sh
node bin/cli.mjs check amostra-sintetica.docx --config examples/perfil-aviso.json --json
```

O [perfil de exemplo](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/perfil-aviso.json) ajusta a margem esquerda para 900 twips e trata o link como aviso. Assim, a mesma amostra retorna código 0 com um aviso.

## Como a auditoria funciona

- **Integridade.** O leitor aceita arquivos ZIP de volume único com STORE ou DEFLATE e XML 1.0 UTF-8 ou UTF-16. Compara o CRC32 declarado de cada entrada ao CRC calculado após a descompressão. Em seguida valida tipos de conteúdo e alvos internos OPC. O perfil estrutural exige `[Content_Types].xml`, `_rels/.rels`, `word/document.xml` e `word/_rels/document.xml.rels`, inclusive para documentos cujo corpo não tenha relacionamentos. A classe Strict ou Transitional vem do namespace, com verificação do atributo `w:conformance` quando declarado. [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/) · [Especificação ZIP da PKWARE](https://support.pkware.com/pkzip/appnote) · [XML 1.0 do W3C](https://www.w3.org/TR/xml/)
- **Texto.** A extração percorre parágrafos WordprocessingML no corpo, tabelas, caixas de texto e em cabeçalhos, rodapés e notas relacionados. Reúne segmentos de texto do mesmo parágrafo, mantém quebras de linha explícitas e ignora texto excluído no controle de alterações.
- **Links.** O parser [micromark](https://github.com/micromark/micromark) analisa o texto de cada parte com uma linha em branco entre parágrafos Word. Reconhece links inline, inclusive destinos vazios, títulos opcionais e parênteses balanceados. Resolve referências completas, recolhidas e abreviadas na mesma parte, antes ou depois da definição. Também reconhece autolinks de URI absoluta e de e-mail entre `<` e `>`. O relatório registra um `markdown-link` por parágrafo com link, inclusive quando ele aparece na descrição de uma imagem. [CommonMark 0.31.2, links](https://spec.commonmark.org/0.31.2/#links) · [Autolinks](https://spec.commonmark.org/0.31.2/#autolinks)
- **Limites de links.** A análise exclui URLs simples, extensões GFM, âncoras em HTML bruto, imagens sem link na descrição, definições sem uso e referências sem definição. A análise respeita a interpretação de código e escapes do CommonMark. Os detectores de marcadores de negrito, título e crase operam por texto. A sintaxe de um link inline deve estar no mesmo parágrafo Word, inclusive quando contém uma quebra explícita. Uma parte com possíveis links acima de 500.000 unidades UTF-16 gera `markdown-input-limit` com a severidade da regra.
- **Formatação.** O leitor considera padrões do documento, formatação direta, estilos usados com suas bases e propriedades de temas reconhecidas. As regras examinam propriedades declaradas. A inspeção visual continua necessária para conferir o resultado renderizado. [Open XML, realce](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.highlight) · [Open XML, sublinhado](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.underline)

O escopo estrutural cobre um subconjunto de OOXML. Validação integral por XSD, renderização, formatação condicional de tabelas, resolução completa de fontes, imagens, comentários, gráficos, objetos incorporados e aceitação por portais ficam fora da auditoria. Os limites de arquivo e XML estão em [SECURITY.md](SECURITY.md).

## API JavaScript e exemplos

```js
import { buildDocx } from 'open-ooxml-juridico-br/builder';
import { validateDocx } from 'open-ooxml-juridico-br';

const bytes = buildDocx({ paragraphs: ['Pede deferimento.'] });
const report = validateDocx(bytes);
console.log(report.approved);
```

`validateFile` audita um caminho. `createProfile` em `open-ooxml-juridico-br/profile` cria a opção `{ profile }`. `readDocx` e `readDocxFile`, em `open-ooxml-juridico-br/reader`, extraem conteúdo e propriedades. O modelo do leitor contém o texto original.

| Exemplo | Como executar | Resultado |
| --- | --- | --- |
| [Gerar e auditar](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/gerar-e-auditar.mjs) | `node examples/gerar-e-auditar.mjs examples/entrada-sintetica.json amostra-sintetica.docx` | Cria o DOCX da entrada JSON e retorna o relatório do perfil padrão. |
| [Perfil personalizado](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/perfil-personalizado.mjs) | `node examples/perfil-personalizado.mjs` | Audita a amostra em memória com um aviso e zero erros. |
| [Auditoria em lote](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/auditar-lote.mjs) | `node examples/auditar-lote.mjs documentos` | Audita o diretório em JSON e propaga o código de saída da CLI. Aceita um arquivo de configuração como segundo argumento. |
| [Integração em Python](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/auditar_cli.py) | `python examples/auditar_cli.py` | Gera e audita um DOCX sintético pela CLI via biblioteca padrão do Python 3 (`py -3` no PowerShell). |

## Testes, benchmarks e contribuições

```sh
npm ci
npm test
npm run bench
```

A suíte usa DOCX sintéticos e cobre CRC32, relacionamentos OPC, realce, sublinhado, tipografia, margens, sintaxe CommonMark, benchmark e os exemplos executáveis. Os números medidos em hardware local constam em [docs/BENCHMARKS.md](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/docs/BENCHMARKS.md). Consulte [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) e [CHANGELOG.md](CHANGELOG.md).

## Autoria e licença

Enzo Bakker de Presbiteris, advogado, OAB/SP 511.579. Contato profissional `enzopresbiteris@adv.oabsp.org.br`. [Site de Enzo Presbiteris](https://enzo-presbiteris.web.app)

Código distribuído sob a [licença MIT](LICENSE). Metadados de citação em [CITATION.cff](CITATION.cff).
