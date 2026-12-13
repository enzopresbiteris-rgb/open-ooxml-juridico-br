import { writeZip } from './zip.mjs';
import { createProfile } from './rules.mjs';
import { CONTENT_TYPES, RELATIONSHIPS, OFFICE, WORD, MAIN, MAIN_TYPE, RELS_TYPE } from './namespaces.mjs';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const STYLES_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml';
const DEFAULT_PARAGRAPHS = [
  'Manifestação',
  'Para fins de demonstração, requer-se a apreciação do pedido formulado.',
  'Pede deferimento.',
];
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

function escapeXml(value) {
  if (typeof value !== 'string' || /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value)) {
    throw new TypeError('Texto inválido para XML 1.0.');
  }
  return value.replace(/[&<>"']/gu, character => ENTITIES[character]);
}

function paragraphXml(text) {
  const content = escapeXml(text).replace(/\r\n?/gu, '\n').split(/([\t\n])/u).map(piece => {
    if (piece === '\t') return '<w:tab/>';
    if (piece === '\n') return '<w:br/>';
    return '<w:t xml:space="preserve">' + piece + '</w:t>';
  }).join('');
  return '<w:p><w:r>' + content + '</w:r></w:p>';
}

function relationship(id, kind, target) {
  return '<Relationship Id="' + id + '" Type="' + OFFICE + kind + '" Target="' + target + '"/>';
}

function relationships(entry) {
  return DECLARATION + '<Relationships xmlns="' + RELATIONSHIPS + '">' + entry + '</Relationships>';
}

export function buildDocx({ paragraphs = DEFAULT_PARAGRAPHS, font, fontSizePt, marginTwips, compression = 'deflate' } = {}) {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) throw new TypeError('Informe pelo menos um parágrafo.');
  const typography = {};
  if (font !== undefined) typography.font = font;
  if (fontSizePt !== undefined) typography.fontSizePt = fontSizePt;
  if (marginTwips !== undefined) typography.marginTwips = marginTwips;
  const settings = createProfile({ typography }).typography;
  const face = escapeXml(settings.font);
  const size = settings.fontSizePt * 2;
  const margins = Object.entries(settings.margins).map(([side, value]) => ' w:' + side + '="' + value + '"').join('');
  const document = DECLARATION + '<w:document xmlns:w="' + WORD + '" w:conformance="transitional"><w:body>' +
    paragraphs.map(paragraphXml).join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar' + margins +
    ' w:header="425" w:footer="425" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles = DECLARATION + '<w:styles xmlns:w="' + WORD + '"><w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="' + face + '" w:hAnsi="' + face + '" w:eastAsia="' + face + '" w:cs="' + face + '"/>' +
    '<w:color w:val="000000"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>' +
    '<w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '<w:pPr><w:spacing w:line="360" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr></w:style></w:styles>';
  const contentTypes = DECLARATION + '<Types xmlns="' + CONTENT_TYPES + '">' +
    '<Default Extension="rels" ContentType="' + RELS_TYPE + '"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/' + MAIN + '" ContentType="' + MAIN_TYPE + '"/>' +
    '<Override PartName="/word/styles.xml" ContentType="' + STYLES_TYPE + '"/></Types>';

  return writeZip(new Map([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', relationships(relationship('rId1', 'officeDocument', MAIN))],
    [MAIN, document],
    ['word/_rels/document.xml.rels', relationships(relationship('rId1', 'styles', 'styles.xml'))],
    ['word/styles.xml', styles],
  ]), { compression });
}
