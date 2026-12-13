import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDocx } from '../src/docx-builder.mjs';
import { MAIN, OFFICE, OFFICE_STRICT, WORD, WORD_STRICT } from '../src/namespaces.mjs';
import { readDocx } from '../src/ooxml-reader.mjs';
import { createProfile } from '../src/rules.mjs';
import { validateDocx } from '../src/validator.mjs';
import { crc32, readZip, writeZip } from '../src/zip.mjs';
import { attr, parseXml } from '../src/xml.mjs';

function edit(content, name = MAIN) {
  const parts = readZip(buildDocx());
  parts.set(name, content(parts.get(name).toString()));
  return writeZip(parts);
}

function editParts(update) {
  const parts = readZip(buildDocx());
  update(parts);
  return writeZip(parts);
}

function rule(bytes, id, options) {
  return validateDocx(bytes, options).rules.find(check => check.id === id);
}

function expectStructure(bytes, code) {
  const result = validateDocx(bytes);
  assert.equal(result.approved, false);
  assert.equal(result.rules[0].findings[0].code, code);
  assert.ok(result.rules.slice(1).every(item => item.status === 'skipped'));
}

test('CRC32 confere com o vetor de referência', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

for (const compression of ['store', 'deflate']) {
  test('amostra aprovada com ' + compression, () => {
    const bytes = buildDocx({ compression });
    const result = validateDocx(bytes);
    assert.equal(result.approved, true);
    assert.equal(result.errors + result.warnings, 0);
    assert.equal(result.conformance, 'transitional');
    assert.ok(result.rules.every(item => item.status === 'passed'));
    assert.equal(bytes.readUInt16LE(8), compression === 'store' ? 0 : 8);
    assert.equal(readZip(bytes).size, 5);
  });
}

test('a amostra é reproduzível e preserva caracteres e quebras', () => {
  const text = 'Informação & < > "aspas" \t\nfim';
  const first = buildDocx({ paragraphs: [text] });
  assert.deepEqual(first, buildDocx({ paragraphs: [text] }));
  assert.equal(readDocx(first).paragraphs[0].text, text);
});

test('a amostra rejeita caractere que tornaria o XML inválido', () => {
  assert.throws(() => buildDocx({ paragraphs: ['texto\u0000'] }), /XML 1.0/u);
});

test('reprova conteúdo STORE alterado sem atualizar o CRC32', () => {
  const bytes = buildDocx({ compression: 'store' });
  bytes[30 + bytes.readUInt16LE(26)] ^= 1;
  expectStructure(bytes, 'zip-crc');
});

test('reprova CRC32 incorreto após descompactar Deflate válido', () => {
  const bytes = buildDocx({ compression: 'deflate' });
  const directory = bytes.readUInt32LE(bytes.length - 6);
  const incorrectCrc = (bytes.readUInt32LE(14) ^ 1) >>> 0;
  bytes.writeUInt32LE(incorrectCrc, 14);
  bytes.writeUInt32LE(incorrectCrc, directory + 16);
  expectStructure(bytes, 'zip-crc');
});

test('confere CRC32 também em parte binária fora da trilha de texto', () => {
  const parts = readZip(buildDocx());
  parts.set('word/media/figura.png', Buffer.from([3, 8, 1, 9]));
  const bytes = writeZip(parts, { compression: 'store' });
  const binary = bytes.indexOf(Buffer.from([3, 8, 1, 9]));
  bytes[binary] ^= 1;
  expectStructure(bytes, 'zip-crc');
});

test('reprova Deflate inválido', () => {
  const bytes = buildDocx();
  const start = 30 + bytes.readUInt16LE(26);
  bytes[start] = 7; // Reserved Deflate block type.
  expectStructure(bytes, 'zip-deflate');
});

test('reprova arquivo truncado antes do final ZIP', () => {
  expectStructure(buildDocx().subarray(0, -6), 'zip-end');
});

test('aceita comentário no final do arquivo ZIP', () => {
  const bytes = buildDocx();
  const comment = Buffer.from('Comentário ZIP');
  bytes.writeUInt16LE(comment.length, bytes.length - 2);
  assert.equal(validateDocx(Buffer.concat([bytes, comment])).approved, true);
});

test('reprova corrupção da assinatura do diretório central', () => {
  const bytes = buildDocx();
  const directory = bytes.readUInt32LE(bytes.length - 6);
  bytes[directory] ^= 1;
  expectStructure(bytes, 'zip-central');
});

test('reprova bytes fora das entradas declaradas', () => {
  const bytes = buildDocx();
  const directory = bytes.readUInt32LE(bytes.length - 6);
  bytes.writeUInt32LE(directory + 3, bytes.length - 6);
  expectStructure(Buffer.concat([bytes.subarray(0, directory), Buffer.alloc(3), bytes.subarray(directory)]), 'zip-gap');
});

test('reprova método de compressão diferente no cabeçalho local', () => {
  const bytes = buildDocx();
  bytes.writeUInt16LE(0, 8);
  expectStructure(bytes, 'zip-local');
});

test('reprova ZIP multidisco', () => {
  const bytes = buildDocx();
  bytes.writeUInt16LE(1, bytes.length - 18);
  expectStructure(bytes, 'zip-unsupported');
});

test('reprova declaração de tamanho descompactado acima do limite', () => {
  const bytes = buildDocx();
  const directory = bytes.readUInt32LE(bytes.length - 6);
  bytes.writeUInt32LE(33 * 1024 * 1024, directory + 24);
  expectStructure(bytes, 'zip-limit');
});

test('reprova nomes de partes equivalentes duplicados', () => {
  expectStructure(editParts(parts => parts.set(MAIN.toUpperCase(), 'duplicado')), 'zip-duplicate');
});

function streamedZip(withSignature) {
  const bytes = writeZip(new Map([['texto.xml', '<a/>']]), { compression: 'store' });
  const start = bytes.readUInt32LE(bytes.length - 6);
  const descriptor = Buffer.alloc(withSignature ? 16 : 12);
  if (withSignature) descriptor.writeUInt32LE(0x08074b50);
  bytes.copy(descriptor, withSignature ? 4 : 0, 14, 26);
  bytes.fill(0, 14, 26);
  bytes.writeUInt16LE(bytes.readUInt16LE(6) | 8, 6);
  bytes.writeUInt16LE(bytes.readUInt16LE(start + 8) | 8, start + 8);
  bytes.writeUInt32LE(start + descriptor.length, bytes.length - 6);
  return Buffer.concat([bytes.subarray(0, start), descriptor, bytes.subarray(start)]);
}

for (const signed of [true, false]) {
  test('aceita descritor ZIP ' + (signed ? 'com assinatura' : 'sem assinatura'), () => {
    assert.equal(readZip(streamedZip(signed)).get('texto.xml').toString(), '<a/>');
  });
}

test('reprova descritor ZIP divergente', () => {
  const bytes = streamedZip(true);
  const start = bytes.readUInt32LE(bytes.length - 6) - 16;
  bytes[start + 4] ^= 1;
  assert.throws(() => readZip(bytes), { code: 'zip-descriptor' });
});

for (const part of ['[Content_Types].xml', '_rels/.rels', MAIN, 'word/_rels/document.xml.rels']) {
  test('exige ' + part, () => {
    expectStructure(editParts(parts => parts.delete(part)), 'opc-required-parts');
  });
}

test('reprova tipo da parte principal incompatível com DOCX', () => {
  const bytes = edit(value => value.replace(/wordprocessingml\.document\.main/u, 'wordprocessingml.template.main'), '[Content_Types].xml');
  expectStructure(bytes, 'opc-content-types');
});

test('reprova parte sem declaração de tipo', () => {
  expectStructure(editParts(parts => parts.set('word/indefinido.bin', 'conteúdo')), 'opc-content-types');
});

test('reprova relacionamento interno com parte ausente', () => {
  const bytes = edit(value => value.replace('Target="styles.xml"', 'Target="ausente.xml"'), 'word/_rels/document.xml.rels');
  assert.equal(readZip(bytes).size, 5);
  expectStructure(bytes, 'opc-target');
});

test('reprova relacionamento interno que ultrapassa a raiz', () => {
  const bytes = edit(value => value.replace('Target="styles.xml"', 'Target="../../styles.xml"'), 'word/_rels/document.xml.rels');
  expectStructure(bytes, 'opc-target');
});

test('resolve relacionamento com caminho absoluto no pacote', () => {
  const bytes = edit(value => value.replace('Target="styles.xml"', 'Target="/word/styles.xml"'), 'word/_rels/document.xml.rels');
  assert.equal(validateDocx(bytes).approved, true);
});

test('reprova relacionamento officeDocument cujo alvo é outra parte', () => {
  expectStructure(edit(value => value.replace(MAIN, 'word/styles.xml'), '_rels/.rels'), 'opc-office-document');
});

test('reprova IDs de relacionamento duplicados', () => {
  const bytes = edit(value => value.replace(/(<Relationship .+?\/>)/u, '$1$1'), 'word/_rels/document.xml.rels');
  expectStructure(bytes, 'opc-relationships');
});

test('links externos são aceitos sem resolver o destino', () => {
  const relationship = '<Relationship Id="externo" Type="' + OFFICE + 'hyperlink" Target="https://example.invalid/referencia" TargetMode="External"/>';
  const bytes = edit(value => value.replace('</Relationships>', relationship + '</Relationships>'), 'word/_rels/document.xml.rels');
  assert.equal(validateDocx(bytes).approved, true);
});

test('XML secundário malformado reprova o pacote', () => {
  expectStructure(editParts(parts => parts.set('word/secundario.xml', '<incompleto>')), 'xml-malformed');
});

for (const [label, xml] of [
  ['tags incompatíveis', '<a></b>'],
  ['duas raízes', '<a/><b/>'],
  ['atributo repetido', '<a k="1" k="2"/>'],
  ['atributo repetido por namespace', '<a xmlns:p="urn:ns" xmlns:q="urn:ns" p:k="1" q:k="2"/>'],
  ['prefixo sem namespace', '<p:a/>'],
  ['entidade desconhecida', '<a>&desconhecida;</a>'],
  ['referência numérica proibida', '<a>&#0;</a>'],
  ['DTD', '<!DOCTYPE a [<!ENTITY x "conteúdo">]><a>&x;</a>'],
  ['CDATA fora da raiz', '<![CDATA[texto]]><a/>'],
  ['comentário malformado', '<!-- x -- y --><a/>'],
  ['declarado com encoding incompatível', '<?xml version="1.0" encoding="UTF-16"?><a/>'],
  ['atributos sem espaço', '<a k="1"x="2"/>'],
  ['texto após a raiz', '<a/>conteúdo'],
  ['delimitador CDATA em texto', '<a>test]]></a>'],
  ['nome qualificado inválido', '<a:1 xmlns:a="urn:demo"/>'],
  ['profundidade excessiva', '<a>'.repeat(129) + '</a>'.repeat(129)],
]) {
  test('XML reprova ' + label, () => {
    const result = validateDocx(edit(() => xml));
    assert.equal(result.rules[0].findings[0].code, 'xml-malformed');
    assert.equal(typeof result.rules[0].findings[0].offset, 'number');
  });
}

test('XML preserva entidades e CDATA, incluindo aspas e maior que em atributos', () => {
  const node = parseXml(Buffer.from('<t in="&quot;>">&lt;<![CDATA[&]]>&#x41;</t>'));
  assert.equal(node.text, '<&A');
  assert.equal(attr(node, 'in'), '">');
});

test('aceita XML UTF-16 LE com BOM e declaração correspondente', () => {
  const bytes = editParts(parts => {
    const xml = parts.get(MAIN).toString().replace('UTF-8', 'UTF-16');
    parts.set(MAIN, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
  });
  assert.equal(validateDocx(bytes).approved, true);
});

test('reconhece namespace alternativo e conformidade Strict', () => {
  const parts = readZip(buildDocx());
  for (const [part, bytes] of parts) {
    parts.set(part, bytes.toString().replaceAll(WORD, WORD_STRICT).replaceAll(OFFICE, OFFICE_STRICT)
      .replaceAll('w:', 'legal:').replaceAll('xmlns:w=', 'xmlns:legal=').replace('transitional', 'strict'));
  }
  const result = validateDocx(writeZip(parts));
  assert.equal(result.conformance, 'strict');
  assert.equal(result.approved, true);
});

test('captura conformidade inferida quando o atributo está ausente', () => {
  const model = readDocx(edit(value => value.replace(' w:conformance="transitional"', '')));
  assert.equal(model.conformance, 'transitional');
  assert.equal(model.conformanceDeclared, false);
});

test('reprova conformidade declarada inconsistente', () => {
  expectStructure(edit(value => value.replace('transitional', 'strict')), 'ooxml-conformance');
});

test('reprova parte principal sem corpo', () => {
  expectStructure(edit(value => value.replaceAll('w:body', 'w:conteudo')), 'ooxml-body');
});

for (const [text, id, code] of [
  ['Antes \u2014 depois', 'no-ai-dashes', 'em-dash'],
  ['Antes \u2013 depois', 'no-ai-dashes', 'en-dash'],
  ['**markdown**', 'no-markdown-leak', 'markdown-bold'],
  ['Marcador ** esquecido', 'no-markdown-leak', 'markdown-bold'],
  ['Texto\n### Título', 'no-markdown-leak', 'markdown-heading'],
  ['Crase \x60 solta', 'no-markdown-leak', 'markdown-backtick'],
  ['[Texto](destino)', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia)', 'no-markdown-leak', 'markdown-link'],
  ['<https://example.invalid/guia>', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia "Título")', 'no-markdown-leak', 'markdown-link'],
  ["[Texto](https://example.invalid/guia 'Título')", 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia (Título))', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia(a(b(c))))', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia(1) "Título")', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](<guia com espaços> "Título")', 'no-markdown-leak', 'markdown-link'],
  ['[Texto](https://example.invalid/guia\\(1)', 'no-markdown-leak', 'markdown-link'],
  ['[PLACEHOLDER]', 'no-placeholders', 'placeholder-brackets'],
  ['[INSERIR dado]', 'no-placeholders', 'placeholder-brackets'],
  ['{{campo}}', 'no-placeholders', 'placeholder-template'],
  ['TODO', 'no-placeholders', 'placeholder-token'],
  ['TBD', 'no-placeholders', 'placeholder-token'],
  ['XXXX', 'no-placeholders', 'placeholder-token'],
  ['CAUSA GANHA', 'oab-ethics-text', 'causa-ganha'],
  ['Selo da OAB', 'oab-ethics-text', 'selo-oab'],
  ['Resultado garantido', 'oab-ethics-text', 'promessa-resultado'],
  ['Garantimos a vitória', 'oab-ethics-text', 'promessa-resultado'],
]) {
  test('detecta ' + code + ' em ' + id + ' (' + JSON.stringify(text.replace(/[\u2013\u2014]/gu, '?')) + ')', () => {
    const result = rule(buildDocx({ paragraphs: [text] }), id);
    assert.equal(result.status, 'failed');
    assert.equal(result.findings[0].paragraph, 1);
    assert.equal(result.findings[0].code, code);
  });
}

test('reconstitui marcadores divididos em vários runs', () => {
  const paragraph = '<w:p><w:r><w:t>*</w:t></w:r><w:r><w:t>*texto</w:t></w:r><w:r><w:t>**</w:t></w:r></w:p>';
  const bytes = edit(value => value.replace(/<w:p>.*?<\/w:p>/u, paragraph));
  assert.equal(rule(bytes, 'no-markdown-leak').count, 1);
});

test('detecta travessão codificado como entidade numérica', () => {
  const bytes = edit(value => value.replace('Manifestação', 'Texto &#x2014; exemplo'));
  assert.equal(rule(bytes, 'no-ai-dashes').findings[0].code, 'em-dash');
});

test('ignora texto excluído em controle de alterações', () => {
  const deleted = '<w:del><w:r><w:delText>**apagado**</w:delText></w:r></w:del>';
  const bytes = edit(value => value.replace('<w:p>', '<w:p>' + deleted));
  assert.equal(validateDocx(bytes).approved, true);
});

test('hífen, artigo entre colchetes, TODOS e acento grave normal são aceitos', () => {
  assert.equal(validateDocx(buildDocx({ paragraphs: ['A petição refere-se à norma [art. 1º]. TODOS deverão ler.'] })).approved, true);
});

test('aceita URLs sem delimitadores e links com destino desbalanceado', () => {
  const paragraphs = ['Consulte https://example.invalid/guia.', '[Texto](https://example.invalid/guia(1)'];
  assert.equal(rule(buildDocx({ paragraphs }), 'no-markdown-leak').status, 'passed');
});

for (const [description, text] of [
  ['destino vazio', '[Texto]()'],
  ['destino vazio entre sinais de menor e maior', '[Texto](<> "Título")'],
  ['rótulo vazio', '[](/guia)'],
  ['rótulo aninhado', '[Texto [interno]](/guia)'],
  ['rótulo escapado', String.raw`[Texto \[interno\]](/guia)`],
  ['rótulo com imagem', '[![Figura](/figura.png)](/guia)'],
  ['link na descrição de uma imagem', '![Figura [Guia](/guia)](/figura.png)'],
  ['destino com quatro níveis de parênteses', '[Texto](/guia(a(b(c(d)))))'],
  ['link com quebras de linha', '[Texto\ncontinua](\n/guia "Título\ncontinua"\n)'],
  ['autolink de e-mail', '<exemplo@dominio>'],
  ['autolink com outro esquema', '<ftp://example.invalid/guia>'],
  ['autolink de URI sem autoridade', '<urn:exemplo:guia>'],
  ['autolink de esquema sem destino', '<https:>'],
]) {
  test('CommonMark reconhece ' + description, () => {
    const result = rule(buildDocx({ paragraphs: [text] }), 'no-markdown-leak');
    assert.deepEqual(result.findings.map(item => [item.code, item.paragraph]), [['markdown-link', 1]]);
  });
}

test('CommonMark resolve referências completas, recolhidas e abreviadas na mesma parte', () => {
  const bytes = buildDocx({
    paragraphs: ['\ufeff[Guia completo][entrada]', '[entrada]: /guia "Título"',
      '[Atalho][]', '📎 [Atalho] e [entrada]', '[atalho]: /guia', '[inexistente][sem-definicao]'],
  });
  const result = rule(bytes, 'no-markdown-leak');
  assert.deepEqual(result.findings.map(item => [item.code, item.part, item.paragraph]), [
    ['markdown-link', MAIN, 1], ['markdown-link', MAIN, 3], ['markdown-link', MAIN, 4],
  ]);
  assert.ok(!JSON.stringify(result).includes('/guia'));
});

test('CommonMark preserva a posição após um BOM inicial', () => {
  const bytes = buildDocx({ paragraphs: ['\ufeffPrimeiro', '', '[Guia](/guia)'] });
  const result = rule(bytes, 'no-markdown-leak');
  assert.deepEqual(result.findings.map(item => item.paragraph), [3]);
});

test('vazamentos são localizados quando o link é repartido entre runs', () => {
  const paragraph = '<w:p><w:r><w:t>[Guia</w:t></w:r><w:r><w:t>](/a "Título")</w:t></w:r></w:p>';
  const bytes = edit(value => value.replace(/<w:p>.*?<\/w:p>/u, paragraph));
  assert.deepEqual(rule(bytes, 'no-markdown-leak').findings.map(item => [item.code, item.paragraph]), [['markdown-link', 1]]);
});

test('CommonMark exclui HTML bruto, imagem isolada, referência indefinida e texto literal de link', () => {
  const bytes = buildDocx({
    paragraphs: ['<a href="/guia">Guia</a>', '<div>\n[Dentro](/guia)\n</div>',
      '![Figura](/figura.png)', '![Figura][a]', '[a]: /figura.png', '[Sem definição][]',
      String.raw`\[Escapado](/guia) e \<https://example.invalid/guia>`,
      '`[Código](/guia)`', '    [Recuo](/guia)', '[Dividido', 'entre parágrafos](/guia)'],
  });
  assert.deepEqual(rule(bytes, 'no-markdown-leak').findings.map(item => item.code), ['markdown-backtick']);
});

test('limite de texto sinaliza análise de links incompleta com parte e sem trechos', () => {
  const bytes = buildDocx({ paragraphs: ['a'.repeat(500_000), '[Guia](/guia)'] });
  const result = rule(bytes, 'no-markdown-leak');
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.findings.map(item => [item.code, item.part]), [['markdown-input-limit', MAIN]]);
  assert.ok(!JSON.stringify(result).includes('/guia'));
});

test('detecta conteúdo de cabeçalho relacionado', () => {
  const bytes = editParts(parts => {
    const part = 'word/_rels/document.xml.rels';
    const link = '<Relationship Id="cab" Type="' + OFFICE + 'header" Target="header1.xml"/>';
    parts.set(part, parts.get(part).toString().replace('</Relationships>', link + '</Relationships>'));
    parts.set('word/header1.xml', '<w:hdr xmlns:w="' + WORD + '"><w:p><w:r><w:t>[PLACEHOLDER]</w:t></w:r></w:p></w:hdr>');
  });
  assert.equal(rule(bytes, 'no-placeholders').findings[0].part, 'word/header1.xml');
});

test('CommonMark resolve referências dentro do cabeçalho com escopo próprio', () => {
  const bytes = editParts(parts => {
    const part = 'word/_rels/document.xml.rels';
    const link = '<Relationship Id="cab" Type="' + OFFICE + 'header" Target="header1.xml"/>';
    parts.set(part, parts.get(part).toString().replace('</Relationships>', link + '</Relationships>'));
    parts.set(MAIN, parts.get(MAIN).toString().replace('Manifestação', '[Fora do escopo][definicao]'));
    parts.set('word/header1.xml', '<w:hdr xmlns:w="' + WORD + '"><w:p><w:r><w:t>[Guia][definicao]</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>[definicao]: /guia</w:t></w:r></w:p></w:hdr>');
  });
  const result = rule(bytes, 'no-markdown-leak');
  assert.deepEqual(result.findings.map(item => [item.code, item.part, item.paragraph]), [['markdown-link', 'word/header1.xml', 1]]);
});

test('identifica cor cromática direta #FF0000', () => {
  const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr><w:color w:val="ff0000"/></w:rPr>'));
  assert.equal(rule(bytes, 'monochrome-palette').findings[0].actual, '#FF0000');
});

test('identifica preenchimento cromático em w:shd', () => {
  const bytes = edit(value => value.replace('<w:p>', '<w:p><w:pPr><w:shd w:val="clear" w:fill="008000"/></w:pPr>'));
  assert.equal(rule(bytes, 'monochrome-palette').findings[0].property, 'w:shd/fill');
});

for (const [markup, property, actual] of [
  ['<w:highlight w:val="yellow"/>', 'w:highlight', 'yellow'],
  ['<w:u w:val="single" w:color="f01234"/>', 'w:u/color', '#F01234'],
]) {
  test('reprova ' + property + ' cromático (' + actual + ')', () => {
    const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr>' + markup + '</w:rPr>'));
    const result = validateDocx(bytes);
    const palette = result.rules.find(item => item.id === 'monochrome-palette');
    assert.equal(result.rules[0].status, 'passed');
    assert.equal(result.approved, false);
    assert.equal(palette.status, 'failed');
    assert.deepEqual(palette.findings.map(item => [item.code, item.property, item.actual, item.part, item.paragraph]),
      [['chromatic-color', property, actual, MAIN, 1]]);
  });
}

test('aceita realce monocromático e sublinhado cinza, automático ou sem cor explícita', () => {
  const runs = ['none', 'white', 'black', 'lightGray', 'darkGray'].map((highlight, index) =>
    '<w:r><w:rPr><w:highlight w:val="' + highlight + '"/><w:u w:val="single"' +
    ([' w:color="888888"', ' w:color="auto"'][index] ?? '') + '/></w:rPr><w:t>Texto</w:t></w:r>');
  const bytes = edit(value => value.replace(/<w:r>.*?<\/w:r>/u, runs.join('')));
  assert.equal(validateDocx(bytes).approved, true);
});

test('identifica realce e cor de sublinhado em estilo de caractere efetivamente usado', () => {
  const bytes = editParts(parts => {
    const stylePart = 'word/styles.xml';
    const style = '<w:style w:type="character" w:styleId="Destaque"><w:rPr>' +
      '<w:highlight w:val="yellow"/><w:u w:val="single" w:color="F01234"/></w:rPr></w:style>';
    parts.set(stylePart, parts.get(stylePart).toString().replace('</w:styles>', style + '</w:styles>'));
    parts.set(MAIN, parts.get(MAIN).toString().replace('<w:r>', '<w:r><w:rPr><w:rStyle w:val="Destaque"/></w:rPr>'));
  });
  const result = rule(bytes, 'monochrome-palette');
  assert.deepEqual(result.findings.map(item => [item.part, item.style, item.property]),
    [['word/styles.xml', 2, 'w:highlight'], ['word/styles.xml', 2, 'w:u/color']]);
});

test('reprova marca-texto com valor inválido sem reproduzir o atributo no relatório', () => {
  const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr><w:highlight w:val="inválido"/></w:rPr>'));
  const result = rule(bytes, 'monochrome-palette');
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.findings.map(item => [item.code, item.property, item.actual]),
    [['color-unresolved', 'w:highlight', undefined]]);
});

test('aceita preto, cinza, branco e auto', () => {
  const bytes = edit(value => value.replace('<w:p>', '<w:p><w:pPr><w:shd w:val="solid" w:fill="AAAAAA" w:color="FFFFFF"/></w:pPr>')
    .replace('<w:r>', '<w:r><w:rPr><w:color w:val="auto"/></w:rPr>'));
  assert.equal(rule(bytes, 'monochrome-palette').status, 'passed');
});

test('sinaliza cor de tema sem RGB verificável', () => {
  const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr><w:color w:val="000000" w:themeColor="accent6"/></w:rPr>'));
  assert.equal(rule(bytes, 'monochrome-palette').findings[0].code, 'color-unresolved');
});

function withTheme(color, fonts = '') {
  return editParts(parts => {
    const rel = 'word/_rels/document.xml.rels';
    const link = '<Relationship Id="theme" Type="' + OFFICE + 'theme" Target="theme/theme1.xml"/>';
    parts.set(rel, parts.get(rel).toString().replace('</Relationships>', link + '</Relationships>'));
    parts.set('word/theme/theme1.xml', '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="FF0000"/></a:accent1></a:clrScheme>' +
      '<a:fontScheme><a:minorFont><a:latin typeface="Courier New"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>');
    parts.set(MAIN, parts.get(MAIN).toString().replace('<w:r>', '<w:r><w:rPr>' + color + fonts + '</w:rPr>'));
  });
}

test('resolve cor e fonte temáticas antes de aplicar as regras', () => {
  const bytes = withTheme('<w:color w:val="000000" w:themeColor="accent1"/>', '<w:rFonts w:ascii="Arial" w:asciiTheme="minorAscii"/>');
  const result = validateDocx(bytes);
  assert.equal(result.rules.find(item => item.id === 'monochrome-palette').findings[0].actual, '#FF0000');
  assert.equal(result.rules.find(item => item.id === 'typography-margins').findings[0].code, 'font-mismatch');
});

test('resolve a cor temática de sublinhado em vez do RGB gravado', () => {
  const bytes = withTheme('<w:u w:val="single" w:color="000000" w:themeColor="accent1"/>');
  const result = rule(bytes, 'monochrome-palette');
  assert.equal(result.status, 'failed');
  assert.equal(result.findings[0].property, 'w:u/color');
  assert.equal(result.findings[0].actual, '#FF0000');
});

test('cor de tema aplica a luminosidade da matiz antes de comparar RGB', () => {
  const bytes = withTheme('<w:color w:val="000000" w:themeColor="accent1" w:themeTint="7F" w:themeShade="00"/>');
  assert.equal(rule(bytes, 'monochrome-palette').findings[0].actual, '#FF8080');
});

test('sombreamento totalmente preto de cor temática é monocromático', () => {
  const bytes = withTheme('<w:shd w:val="clear" w:themeFill="accent1" w:themeFillShade="00"/>');
  assert.equal(rule(bytes, 'monochrome-palette').status, 'passed');
});

test('fonte herdada de docDefaults e tamanho em meios pontos', () => {
  const model = readDocx(buildDocx());
  assert.equal(model.paragraphs[0].runs[0].fonts.get('ascii'), 'Arial');
  assert.equal(model.paragraphs[0].runs[0].sizes.get('ascii'), 24);
  assert.equal(model.sections[0].margins.left, 850);
  assert.equal(model.styles[0].id, 'Normal');
});

test('reprova fonte errada em estilo base usado, mas ignora cor de estilo não usado', () => {
  const replacement = '<w:style w:type="paragraph" w:styleId="Base"><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="NaoUsado"><w:rPr><w:color w:val="FF0000"/></w:rPr></w:style>';
  const bytes = edit(value => value.replace('<w:name w:val="Normal"/>', '<w:name w:val="Normal"/><w:basedOn w:val="Base"/>')
    .replace('</w:styles>', replacement + '</w:styles>'), 'word/styles.xml');
  assert.equal(rule(bytes, 'typography-margins').findings[0].code, 'font-mismatch');
  assert.equal(rule(bytes, 'monochrome-palette').count, 0);
});

test('reprova ciclo em estilos', () => {
  const bytes = edit(value => value.replace('<w:name w:val="Normal"/>', '<w:name w:val="Normal"/><w:basedOn w:val="Normal"/>'), 'word/styles.xml');
  expectStructure(bytes, 'ooxml-style');
});

test('formatação direta prevalece sobre fonte e tamanho herdados', () => {
  const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr><w:rFonts w:ascii="Courier New"/><w:sz w:val="22"/></w:rPr>'));
  const result = rule(bytes, 'typography-margins');
  assert.deepEqual(result.findings.map(({ code }) => code), ['font-mismatch', 'size-mismatch']);
});

test('formatação de escrita complexa usa os próprios atributos de fonte e tamanho', () => {
  const bytes = edit(value => value.replace('<w:r>', '<w:r><w:rPr><w:rFonts w:cs="Courier New"/><w:szCs w:val="22"/><w:cs/></w:rPr>'));
  const model = readDocx(bytes);
  assert.deepEqual([...model.paragraphs[0].runs[0].fonts], [['cs', 'Courier New']]);
  assert.deepEqual([...model.paragraphs[0].runs[0].sizes], [['cs', 22]]);
});

test('margens fora do padrão são localizadas por seção e lado', () => {
  const result = rule(buildDocx({ marginTwips: { left: 1200 } }), 'typography-margins');
  assert.equal(result.findings[0].code, 'margin-mismatch');
  assert.equal(result.findings[0].property, 'left');
  assert.equal(result.findings[0].actual, 1200);
  assert.equal(result.findings[0].section, 1);
});

test('margem no limite da tolerância é aprovada', () => {
  assert.equal(validateDocx(buildDocx({ marginTwips: { bottom: 860 } })).approved, true);
});

test('perfil padrão aplica Arial 12 e tolerância de dez twips nos quatro lados', () => {
  const withinTolerance = { top: 840, right: 860, bottom: 850, left: 850 };
  assert.equal(validateDocx(buildDocx({ font: 'Arial', fontSizePt: 12, marginTwips: withinTolerance })).approved, true);
  const outOfTolerance = { top: 839, right: 861, bottom: 839, left: 861 };
  const bytes = buildDocx({ paragraphs: ['Texto sintético.'], font: 'Courier New', fontSizePt: 12.5, marginTwips: outOfTolerance });
  const result = rule(bytes, 'typography-margins');
  assert.deepEqual(result.findings.map(item => item.code), ['font-mismatch', 'size-mismatch',
    'margin-mismatch', 'margin-mismatch', 'margin-mismatch', 'margin-mismatch']);
  assert.deepEqual(result.findings.slice(2).map(item => [item.property, item.expected, item.actual]),
    Object.entries(outOfTolerance).map(([side, value]) => [side, 850, value]));
});

test('informa margem ausente', () => {
  const bytes = edit(value => value.replace(' w:top="850"', ''));
  assert.equal(rule(bytes, 'typography-margins').findings[0].code, 'margin-unresolved');
});

test('aceita unidade universal equivalente quando declarada', () => {
  const bytes = edit(value => value.replaceAll('="850"', '="1.5cm"'));
  assert.equal(validateDocx(bytes).approved, true);
});

test('perfil personalizado aceita outro alvo de fonte, tamanho e margens', () => {
  const typography = { font: 'Courier New', fontSizePt: 11.5, marginTwips: { top: 1000 }, toleranceTwips: 0 };
  assert.equal(validateDocx(buildDocx(typography), { profile: createProfile({ typography }) }).approved, true);
});

test('configura aviso e regra desligada', () => {
  const profile = createProfile({ rules: { 'no-ai-dashes': 'off', 'oab-ethics-text': 'warn' } });
  const result = validateDocx(buildDocx({ paragraphs: ['Causa ganha \u2014 anúncio'] }), { profile });
  assert.equal(result.approved, true);
  assert.equal(result.warnings, 1);
  assert.equal(result.rules.find(item => item.id === 'no-ai-dashes').status, 'skipped');
});

test('rejeita configuração inválida e alteração da regra estrutural', () => {
  for (const config of [
    null, [], { rules: null }, { rules: { 'no-placeholders': 'invalid' } }, { rules: { 'ooxml-structure': 'off' } },
    { typography: { fontSizePt: 11.1 } }, { typography: { marginTwips: { inside: 20 } } },
  ]) assert.throws(() => createProfile(config), TypeError);
  assert.throws(() => createProfile({}, 'desconhecido'), TypeError);
});

test('relatório limita detalhes e mantém contagem completa sem trechos do texto', () => {
  const paragraphs = Array(105).fill('**conteúdo sintético reservado**');
  const result = rule(buildDocx({ paragraphs }), 'no-markdown-leak');
  assert.equal(result.count, 105);
  assert.equal(result.findings.length, 100);
  assert.ok(!JSON.stringify(result).includes(paragraphs[0]));
});

test('sinaliza margins-missing quando documento valido nao declara sectPr', () => {
  const bytes = edit(value => value.replace(/<w:sectPr>[\s\S]*?<\/w:sectPr>/u, ''));
  const result = rule(bytes, 'typography-margins');
  assert.equal(result.status, 'failed');
  assert.equal(result.findings[0].code, 'margins-missing');
});

test('herda fonte e cor declaradas em tblStyle dentro de tabelas', () => {
  const tableStyle = '<w:style w:type="table" w:styleId="TabelaSintetica"><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/><w:color w:val="1122CC"/></w:rPr></w:style>';
  const tableXml = '<w:tbl><w:tblPr><w:tblStyle w:val="TabelaSintetica"/></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>Celula</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const bytes = editParts(parts => {
    parts.set('word/styles.xml', parts.get('word/styles.xml').toString().replace('</w:styles>', tableStyle + '</w:styles>'));
    parts.set(MAIN, parts.get(MAIN).toString().replace('<w:sectPr>', tableXml + '<w:sectPr>'));
  });
  assert.equal(rule(bytes, 'typography-margins').findings.some(item => item.code === 'font-mismatch'), true);
  assert.equal(rule(bytes, 'monochrome-palette').findings.some(item => item.code === 'chromatic-color'), true);
});

test('reprova raiz document invalida, story incompativel e relacionamento duplicado', () => {
  const wrongRoot = edit(() => `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${WORD}"/>`);
  expectStructure(wrongRoot, 'ooxml-document');

  const wrongHeader = editParts(parts => {
    parts.set('[Content_Types].xml', parts.get('[Content_Types].xml').toString().replace('</Types>',
      '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>'));
    parts.set('word/_rels/document.xml.rels', parts.get('word/_rels/document.xml.rels').toString().replace('</Relationships>',
      '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'));
    parts.set('word/header1.xml', `<?xml version="1.0" encoding="UTF-8"?><w:ftr xmlns:w="${WORD}"/>`);
  });
  expectStructure(wrongHeader, 'ooxml-story');

  const dupStyles = editParts(parts => {
    parts.set('word/_rels/document.xml.rels', parts.get('word/_rels/document.xml.rels').toString().replace('</Relationships>',
      '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'));
  });
  expectStructure(dupStyles, 'ooxml-relationship');
});

test('xml aceita instrucao de processamento comum e rejeita declaracao xml deslocada ou encoding invalido', () => {
  const parsed = parseXml(Buffer.from('<?xml version="1.0" encoding="UTF-8"?><raiz><?app-pi dados?>ok<?vazia?></raiz>'));
  assert.equal(parsed.text, 'ok');
  assert.throws(() => parseXml(Buffer.from('<raiz><?xml version="1.0"?></raiz>')), /Declaração XML fora do início/u);
  assert.throws(() => parseXml(Buffer.from('<raiz><?pi=1?></raiz>')), /Instrução XML inválida/u);
  assert.throws(() => parseXml(Buffer.from([0xff, 0xfe, 0x00])), /Codificação XML inválida/u);
});

test('zip rejeita nome com byte alto sem flag UTF-8 e campo extra ZIP64 ou truncado', () => {
  const base = buildDocx({ compression: 'store' });
  const badName = Buffer.from(base);
  const cdOffset = badName.readUInt32LE(badName.length - 6);
  const nameOffset = cdOffset + 46;
  badName.writeUInt16LE(0, cdOffset + 8);
  badName[nameOffset] = 0xe9;
  expectStructure(badName, 'zip-name');

  const zip64 = Buffer.from(base);
  const firstExtra = Buffer.from([0x01, 0x00, 0x00, 0x00]);
  const dirOff = zip64.readUInt32LE(zip64.length - 6);
  const head = zip64.subarray(0, dirOff + 46 + zip64.readUInt16LE(dirOff + 28));
  const tail = zip64.subarray(head.length);
  const patched = Buffer.concat([head, firstExtra, tail]);
  patched.writeUInt16LE(zip64.readUInt16LE(dirOff + 30) + firstExtra.length, dirOff + 30);
  patched.writeUInt32LE(zip64.readUInt32LE(zip64.length - 10) + firstExtra.length, patched.length - 10);
  expectStructure(patched, 'zip-unsupported');
});
