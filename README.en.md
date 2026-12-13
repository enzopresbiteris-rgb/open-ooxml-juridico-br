# open-ooxml-juridico-br

[Leia em português](README.md)

Audit DOCX files before delivering or filing a Brazilian legal document. The local CLI finds integrity errors, Markdown left in the text, and formatting deviations. Use JSON output in automated checks and paragraph or section numbers to locate each issue.

```text
DOCX -> ZIP and CRC32 -> OPC and XML -> text and formatting
                                              |
                                              v
                               profile -> report -> exit code
```

## Quick start

Requires Node.js 22 or later. Once version 2.0.0 is available on npm, run it with `npx` (`npx.cmd` in Windows PowerShell).

```sh
npx --package=open-ooxml-juridico-br@2.0.0 -- ooxml-juridico-br sample sample.docx
npx --package=open-ooxml-juridico-br@2.0.0 -- ooxml-juridico-br check sample.docx --json
```

From a checkout, install the locked dependencies (`npm.cmd` in Windows PowerShell).

```sh
npm ci
node bin/cli.mjs sample sample.docx
node bin/cli.mjs check sample.docx --json
node bin/cli.mjs batch documents --json
```

Use your DOCX folder in place of `documents`. Installation can contact the npm registry. Audits run offline after installation.

| Command | Output |
| --- | --- |
| `check <file.docx>` | A report with the profile, OOXML conformance class, and results for each rule. |
| `batch <directory>` | The same checks for the directory's DOCX files, sorted by name. Does not recurse. |
| `sample <output.docx>` | A new synthetic document that passes the default profile. Preserves existing files. |

`check` and `batch` accept `--profile sobrio-br`, `--config rules.json`, and `--json`. Exit codes are **0** for approval, **1** for audit failure (including `file-read` under `ooxml-structure` when `check` receives a missing or unreadable file), and **2** for invalid usage, invalid configuration, or a command error (such as an unreadable directory in `batch`). Warnings allow approval. An empty batch exits with 0.

## Synthetic input and output

```sh
node examples/gerar-e-auditar.mjs examples/entrada-sintetica.json amostra-sintetica.docx
```

The [JSON input](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/entrada-sintetica.json) creates a DOCX with a literal Markdown link in paragraph 2 and a left margin of 900 twips in section 1. The [full JSON output](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/saida-sintetica.json) reports two errors and the script exits with 1.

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

Each report includes `profileHash` (canonical SHA-256 of the effective profile configuration) and `rules` with an `id`, `status`, total `count`, and up to 100 `findings` per rule. The batch format provides `profile`, `profileHash`, `summary`, and `reports`. Findings identify the file by name and omit excerpts. Paragraph, section, and style indices start at 1 within their OOXML part.

## Default profile

| Rule | Checks |
| --- | --- |
| `ooxml-structure` | ZIP directories, headers, sizes and CRC32, OPC content types and internal targets, required parts, XML well-formedness, and basic WordprocessingML structure. Always enabled. |
| `no-ai-dashes` | U+2013 and U+2014 in text. |
| `no-markdown-leak` | CommonMark links, plus textual markers for bold, ATX headings, and backticks. |
| `no-placeholders` | Portuguese bracketed prompts, `[PLACEHOLDER]`, `{{...}}`, and uppercase tokens such as `TODO` and `TBD`. |
| `monochrome-palette` | Text color, shading, highlighting, and underline color. Supports `auto`, equal RGB channels, and the monochrome highlight values `none`, `white`, `black`, `lightGray`, and `darkGray`. |
| `typography-margins` | Arial 12 pt and 850 twips, about 1.5 cm, on all four sides with an inclusive 10-twip tolerance. |
| `oab-ethics-text` | Portuguese phrases concerning claims of success, promises of results, and mentions of official symbols, for contextual review. [Brazilian Federal Bar rule](https://www.oab.org.br/leisnormas/legislacao/provimentos/205-2021) |

The profile can set its six configurable rules to `error`, `warn`, or `off`. Set `marginTwips` to a number for all sides or an object with the sides to override. The [example profile](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/perfil-aviso.json) changes the left margin target to 900 and makes the Markdown check a warning. Audit the same sample with `node bin/cli.mjs check amostra-sintetica.docx --config examples/perfil-aviso.json --json` to see one warning and zero errors.

## Method and limits

- **Container.** ZIP reads support single-volume archives with STORE and DEFLATE and well-formed XML 1.0 in UTF-8 or UTF-16. The auditor compares CRC32 after decompression. It validates OPC content types and internal relationship targets. The required set includes `word/_rels/document.xml.rels` even for a minimal document with no main-part relationships. Strict or Transitional is inferred from the namespace and checked against `w:conformance` when declared. [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/) · [PKWARE ZIP specification](https://support.pkware.com/pkzip/appnote) · [W3C XML 1.0](https://www.w3.org/TR/xml/)
- **Text.** The auditor reads WordprocessingML paragraphs in the body, tables, text boxes, and related headers, footers and notes. It combines runs within each paragraph, preserves explicit line breaks, and skips tracked deletions.
- **Links.** The [micromark](https://github.com/micromark/micromark) parser considers each audited part a CommonMark source with blank lines between Word paragraphs. It recognizes inline links with empty destinations, optional titles or balanced parentheses, full, collapsed and shortcut references resolved within the same part, and angle-bracket URI and email autolinks. It reports one `markdown-link` finding per paragraph with a link, including links inside image descriptions. [CommonMark links](https://spec.commonmark.org/0.31.2/#links) · [Autolinks](https://spec.commonmark.org/0.31.2/#autolinks)
- **Link boundaries.** Bare URLs, GFM extensions, raw HTML anchors, images without links in their description, unused definitions, and unresolved references are outside the link check. Escaped text and code follow CommonMark parsing. The bold, heading, and backtick markers are independent text checks. Inline link syntax stays within a Word paragraph, which may contain an explicit line break. Parts with potential links and more than 500,000 UTF-16 code units receive a `markdown-input-limit` finding at the rule's configured severity.
- **Formatting.** Checks use document defaults, direct formatting, used styles and their bases, and recognized theme properties. Full XSD conformance, rendering, table conditional formatting, complete font selection, images, comments, charts, embedded objects, and filing portal acceptance are outside the audit. Limits and reporting instructions are in [SECURITY.md](SECURITY.md).

## JavaScript and examples

```js
import { buildDocx } from 'open-ooxml-juridico-br/builder';
import { validateDocx } from 'open-ooxml-juridico-br';

const bytes = buildDocx({ paragraphs: ['Synthetic legal document.'] });
console.log(validateDocx(bytes).approved);
```

`validateFile` accepts a file path. `createProfile` from `open-ooxml-juridico-br/profile` prepares the `{ profile }` option. `readDocx` and `readDocxFile` from `open-ooxml-juridico-br/reader` return a model that contains the original text.

| Example | Command |
| --- | --- |
| [Generate and audit](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/gerar-e-auditar.mjs) | `node examples/gerar-e-auditar.mjs examples/entrada-sintetica.json amostra-sintetica.docx` |
| [Customize the profile](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/perfil-personalizado.mjs) | `node examples/perfil-personalizado.mjs` |
| [Audit a directory](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/auditar-lote.mjs) | `node examples/auditar-lote.mjs documents` |
| [Python CLI wrapper](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/examples/auditar_cli.py) | `python examples/auditar_cli.py` |

Run `npm ci`, `npm test`, and `npm run bench` to execute the synthetic regression suite and local benchmarks (`npm.cmd` and `py -3` in Windows PowerShell). Measured timings live in [docs/BENCHMARKS.md](https://github.com/enzopresbiteris-rgb/open-ooxml-juridico-br/blob/v2.0.0/docs/BENCHMARKS.md). See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [CHANGELOG.md](CHANGELOG.md).

## Author and license

Enzo Bakker de Presbiteris, Brazilian lawyer, OAB/SP 511.579. Professional contact `enzopresbiteris@adv.oabsp.org.br`. [Enzo Presbiteris website](https://enzo-presbiteris.web.app)

[MIT license](LICENSE). Citation metadata is available in [CITATION.cff](CITATION.cff).
