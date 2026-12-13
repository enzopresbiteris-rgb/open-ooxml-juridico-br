# Textos de lançamento | open-ooxml-juridico-br

Use estes textos depois que o repositório e a versão 2.0.0 estiverem acessíveis. Os exemplos são sintéticos. [Provimento 205/2021 do Conselho Federal da OAB](https://www.oab.org.br/leisnormas/legislacao/provimentos/205-2021).

## LinkedIn (PT-BR)

Um DOCX pode abrir normalmente e ainda carregar um link Markdown como texto ou uma marca de revisão em amarelo. O open-ooxml-juridico-br lê a estrutura do arquivo para apontar onde esses resíduos ficaram.

O relatório identifica a parte OOXML e, quando disponível, o parágrafo ou a seção. O perfil fornecido também verifica margens e propriedades de fonte, como Arial 12 pt. A conferência complementar continua sendo visual, sobretudo quando o editor resolve estilos ou monta a página.

O código roda localmente com Node.js e está sob licença MIT. No GitHub há uma amostra fictícia e um exemplo de auditoria em lote. [Repositório](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br).

Enzo Bakker de Presbiteris | OAB/SP 511.579

## X (PT-BR)

1/4 O arquivo abriu. Ainda pode sobrar um link Markdown repartido em trechos de texto dentro do DOCX. Escrevi um auditor local que indica onde procurar.

---

2/4 A leitura começa pelo ZIP e confere o CRC32. Depois segue os relacionamentos internos do pacote OOXML para localizar o documento e as partes relevantes.

---

3/4 O perfil fornecido também examina realce, cor de sublinhado, margens e fonte Arial 12 pt. O relatório informa a regra e a localização quando ela está disponível.

---

4/4 O código é MIT. A CLI gera uma amostra, verifica um arquivo ou audita uma pasta em lote. O README mostra os formatos de saída. https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br

## TabNews (PT-BR)

### Por que ler os relacionamentos de um DOCX antes de procurar texto

Um DOCX usa ZIP como contêiner. O leitor confere o CRC32 de cada entrada e interpreta os relacionamentos OPC para achar as partes do documento. Um relacionamento que aponta para uma parte ausente gera um achado mesmo quando todos os CRCs conferem. [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/).

Dentro de um parágrafo, o texto pode vir em vários segmentos XML por causa de mudanças de estilo. O auditor reúne esses segmentos antes de procurar links Markdown. A suíte inclui destinos com parênteses e títulos opcionais. [CommonMark](https://spec.commonmark.org/0.31.2/#links).

A CLI permite gerar um DOCX de amostra e depois inspecioná-lo com `check --json`. Os exemplos no [GitHub](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br) mostram como repetir a auditoria em lote.

## Show HN (EN)

> Referência editorial. Escreva a submissão com suas próprias palavras, conforme as [regras do Hacker News](https://news.ycombinator.com/newsguidelines.html).

### Show HN: A local DOCX linter for legal document workflows

I built this to locate leftovers from a Markdown-to-DOCX conversion. Text that looks continuous in Word may be split into several runs in the OOXML. The linter joins the text runs of a paragraph before looking for Markdown residue and reports where it found it.

The reader also checks ZIP CRC32 and OPC relationships. The supplied profile checks margins, font properties and selected uses of color. I still use an editor to review the rendered layout.

There is a sample generator and a batch command. To generate an invented document, run `npx --yes --package open-ooxml-juridico-br@2.0.0 ooxml-juridico-br sample example.docx`. The instructions for checking it are in the GitHub README.

https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br

## r/legaltech (EN)

### Finding conversion residue in DOCX before review

I maintain open-ooxml-juridico-br, an MIT-licensed DOCX linter. It looks for problems that can survive a conversion, such as literal Markdown links and colored underlining. In JSON mode the report identifies the rule and its location without including document excerpts.

The CLI reads files locally and can scan a batch. The included profile encodes a specific formatting policy, with Arial 12 pt and margin requirements. Teams can configure supported checks for their own review process. Reviewers still need the editor for page layout and appearance.

The repository contains a synthetic document generator so the workflow can be tried without sharing a work file.

https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br
