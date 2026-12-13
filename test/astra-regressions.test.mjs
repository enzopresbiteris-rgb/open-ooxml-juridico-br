import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildDocx } from '../src/docx-builder.mjs';
import { MAIN, OFFICE, OFFICE_STRICT, WORD, WORD_STRICT } from '../src/namespaces.mjs';
import { createProfile } from '../src/rules.mjs';
import { validateDocx } from '../src/validator.mjs';
import { readZip, writeZip } from '../src/zip.mjs';

function edit(content, name = MAIN, baseOpts = {}) {
  const parts = readZip(buildDocx(baseOpts));
  parts.set(name, content(parts.get(name).toString()));
  return writeZip(parts);
}

function editParts(update, baseOpts = {}) {
  const parts = readZip(buildDocx(baseOpts));
  update(parts);
  return writeZip(parts);
}

test('A01: reprova ausencia de sectPr final no corpo mesmo quando paragrafo anterior tem sectPr valido', () => {
  const bytes = edit(xml => xml
    .replace(
      /<w:p>.*?<\/w:p>/u,
      '<w:p><w:pPr><w:sectPr><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850"/></w:sectPr></w:pPr><w:r><w:t>Secao 1</w:t></w:r></w:p><w:p><w:r><w:t>Secao final sem geometria</w:t></w:r></w:p>',
    )
    .replace(/<w:sectPr><w:pgSz[\s\S]*?<\/w:sectPr>/u, ''));
  const result = validateDocx(bytes);
  assert.equal(result.approved, false);
  const typo = result.rules.find(r => r.id === 'typography-margins');
  assert.equal(typo.count, 4);
  assert.ok(typo.findings.every(f => f.code === 'margin-unresolved' && f.section === 2));
});

test('A02: ignora basedOn incompativel entre estilo de paragrafo e estilo de caractere', () => {
  const bytes = editParts(parts => {
    const styles = parts.get('word/styles.xml').toString()
      .replaceAll('Arial', 'Calibri')
      .replaceAll('w:val="24"', 'w:val="22"')
      .replace('<w:name w:val="Normal"/>', '<w:name w:val="Normal"/><w:basedOn w:val="CharArial"/>')
      .replace(
        '</w:styles>',
        '<w:style w:type="character" w:styleId="CharArial"><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="24"/></w:rPr></w:style></w:styles>',
      );
    parts.set('word/styles.xml', styles);
  });
  const result = validateDocx(bytes);
  assert.equal(result.approved, false);
  const typo = result.rules.find(r => r.id === 'typography-margins');
  assert.deepEqual([...new Set(typo.findings.map(f => f.code))].sort(), ['font-mismatch', 'size-mismatch']);
});

test('A03: mc:AlternateContent seleciona apenas uma alternativa sem concatenar Choice e Fallback', () => {
  const mc = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
  const dupTodo = edit(xml => xml
    .replace('<w:document ', `<w:document ${mc} `)
    .replace(
      /<w:p>.*?<\/w:p>/u,
      '<w:p><mc:AlternateContent><mc:Choice Requires="w"><w:r><w:t>TODO</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>TODO</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>',
    ));
  assert.equal(validateDocx(dupTodo).approved, false);
  assert.equal(validateDocx(dupTodo).rules.find(r => r.id === 'no-placeholders').findings[0].code, 'placeholder-token');

  const splitTodo = edit(xml => xml
    .replace('<w:document ', `<w:document ${mc} `)
    .replace(
      /<w:p>.*?<\/w:p>/u,
      '<w:p><mc:AlternateContent><mc:Choice Requires="w"><w:r><w:t>TO</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>DO</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>',
    ));
  assert.equal(validateDocx(splitTodo).approved, true);
});

test('A04: aplica transformacoes DrawingML de cor do tema (red, gray) e rejeita transformacao desconhecida', () => {
  function withAccentXml(accentInner) {
    return editParts(parts => {
      const rel = 'word/_rels/document.xml.rels';
      const link = '<Relationship Id="theme" Type="' + OFFICE + 'theme" Target="theme/theme1.xml"/>';
      parts.set(rel, parts.get(rel).toString().replace('</Relationships>', link + '</Relationships>'));
      parts.set('word/theme/theme1.xml', '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
        '<a:themeElements><a:clrScheme><a:accent1>' + accentInner + '</a:accent1></a:clrScheme></a:themeElements></a:theme>');
      parts.set(MAIN, parts.get(MAIN).toString().replace('<w:r>', '<w:r><w:rPr><w:color w:val="000000" w:themeColor="accent1"/></w:rPr>'));
    });
  }

  const redFromGray = withAccentXml('<a:srgbClr val="808080"><a:red val="100000"/></a:srgbClr>');
  const r1 = validateDocx(redFromGray).rules.find(r => r.id === 'monochrome-palette');
  assert.equal(r1.status, 'failed');
  assert.equal(r1.findings[0].code, 'chromatic-color');
  assert.equal(r1.findings[0].actual, '#FF8080');

  const grayFromRed = withAccentXml('<a:srgbClr val="FF0000"><a:gray/></a:srgbClr>');
  assert.equal(validateDocx(grayFromRed).approved, true);

  const unknownTx = withAccentXml('<a:srgbClr val="808080"><a:unknownTransform/></a:srgbClr>');
  assert.equal(validateDocx(unknownTx).rules.find(r => r.id === 'monochrome-palette').findings[0].code, 'color-unresolved');
});

test('M02 e M03: classifica simbolos nao-ASCII em hAnsi e nao fabrica hAnsi ausente a partir de ascii', () => {
  const m02 = editParts(parts => {
    parts.set('word/styles.xml', parts.get('word/styles.xml').toString().replace('w:hAnsi="Arial"', 'w:hAnsi="Calibri"'));
  }, { paragraphs: ['A§'] });
  assert.equal(validateDocx(m02).rules.find(r => r.id === 'typography-margins').findings[0].code, 'font-mismatch');

  const m03 = editParts(parts => {
    parts.set('word/styles.xml', parts.get('word/styles.xml').toString().replace(' w:hAnsi="Arial"', ''));
  }, { paragraphs: ['ç'] });
  assert.equal(validateDocx(m03).rules.find(r => r.id === 'typography-margins').findings[0].code, 'font-unresolved');
});

test('M04: referencia de estilo ausente nao interrompe auditoria textual de placeholders', () => {
  const bytes = edit(xml => xml.replace('<w:p>', '<w:p><w:pPr><w:pStyle w:val="Inexistente"/></w:pPr>'), MAIN, { paragraphs: ['TODO'] });
  const result = validateDocx(bytes);
  assert.equal(result.rules[0].status, 'passed');
  assert.equal(result.rules.find(r => r.id === 'no-placeholders').status, 'failed');
});

test('M05 e M06: themeColor="none" usa RGB direto e tblPrExChange historico e ignorado', () => {
  const m05 = edit(xml => xml.replace('<w:r>', '<w:r><w:rPr><w:color w:val="000000" w:themeColor="none"/></w:rPr>'));
  assert.equal(validateDocx(m05).approved, true);

  const tblWithHist = '<w:tbl><w:tr><w:tblPrEx><w:shd w:val="clear" w:fill="FFFFFF"/><w:tblPrExChange w:id="1" w:author="A"><w:tblPrEx><w:shd w:val="clear" w:fill="FF0000"/></w:tblPrEx></w:tblPrExChange></w:tblPrEx><w:tc><w:p><w:r><w:t>Celula</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const m06 = edit(xml => xml.replace('<w:sectPr>', tblWithHist + '<w:sectPr>'));
  assert.equal(validateDocx(m06).approved, true);
});

test('M07: 0.575in equivale exatamente a 828 twips sem erro de ponto flutuante', () => {
  const bytes = edit(xml => xml.replace('w:left="850"', 'w:left="0.575in"'));
  const p0 = createProfile({ typography: { marginTwips: { left: 828 }, toleranceTwips: 0 } });
  assert.equal(validateDocx(bytes, { profile: p0 }).approved, true);
  const p10 = createProfile({ typography: { marginTwips: { left: 838 }, toleranceTwips: 10 } });
  assert.equal(validateDocx(bytes, { profile: p10 }).approved, true);
  const bytesFrac = edit(xml => xml.replace('w:left="850"', 'w:left="41.395pt"'));
  assert.equal(validateDocx(bytesFrac, { profile: p0 }).approved, false);
});

test('M08, B03 e B04: normalizacao NFC na triagem OAB, titulo ATX vazio com quebra e [INSERIRA] sem falso positivo', () => {
  const nfd = validateDocx(buildDocx({ paragraphs: ['Garantimos a vito\u0301ria'] }));
  assert.equal(nfd.rules.find(r => r.id === 'oab-ethics-text').findings[0].code, 'promessa-resultado');

  const atx = validateDocx(buildDocx({ paragraphs: ['#\ntexto'] }));
  assert.equal(atx.rules.find(r => r.id === 'no-markdown-leak').findings[0].code, 'markdown-heading');

  const acento = validateDocx(buildDocx({ paragraphs: ['O sistema [INSERIRÁ] a guia.'] }));
  assert.equal(acento.rules.find(r => r.id === 'no-placeholders').status, 'passed');
});

test('M10 e M11: profileHash distingue perfis e familia de relacionamentos Strict/Transitional mista e rejeitada', () => {
  const bytes = buildDocx();
  const r850 = validateDocx(bytes, { profile: createProfile({ typography: { marginTwips: 850 } }) });
  const r851 = validateDocx(bytes, { profile: createProfile({ typography: { marginTwips: 851 } }) });
  assert.match(r850.profileHash, /^[0-9a-f]{64}$/u);
  assert.notEqual(r850.profileHash, r851.profileHash);

  const mixed = editParts(parts => {
    parts.set(MAIN, parts.get(MAIN).toString().replaceAll(WORD, WORD_STRICT).replace('transitional', 'strict'));
    parts.set('word/styles.xml', parts.get('word/styles.xml').toString().replaceAll(WORD, WORD_STRICT));
  });
  const m11 = validateDocx(mixed);
  assert.equal(m11.approved, false);
  assert.equal(m11.rules[0].findings[0].code, 'ooxml-conformance');

  // Strict consistente (namespace + relacionamentos Strict) continua aprovado
  const strictParts = readZip(buildDocx());
  for (const [part, buf] of strictParts) {
    strictParts.set(part, buf.toString().replaceAll(WORD, WORD_STRICT).replaceAll(OFFICE, OFFICE_STRICT).replace('transitional', 'strict'));
  }
  assert.equal(validateDocx(writeZip(strictParts)).approved, true);
});

test('B05: scripts/bench.mjs rejeita --iterations fracionario (5.9)', () => {
  const bench = fileURLToPath(new URL('../scripts/bench.mjs', import.meta.url));
  const res = spawnSync(process.execPath, [bench, '--iterations', '5.9', '--json'], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(res.status, 0);
});
