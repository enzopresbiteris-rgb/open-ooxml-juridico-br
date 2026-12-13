import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { locateMarkdownLinks } from './markdown-links.mjs';

export const PROFILE = 'sobrio-br';
const builtin = JSON.parse(readFileSync(new URL('../profiles/sobrio-br.json', import.meta.url), 'utf8'));
const SIDES = ['top', 'right', 'bottom', 'left'];
const MAX_FINDINGS = 100;
const MONOCHROME_HIGHLIGHTS = new Set(['none', 'white', 'black', 'lightGray', 'darkGray']);
const CHROMATIC_HIGHLIGHTS = new Set([
  'blue', 'cyan', 'green', 'magenta', 'red', 'yellow',
  'darkBlue', 'darkCyan', 'darkGreen', 'darkMagenta', 'darkRed', 'darkYellow',
]);
const MARKDOWN_MARKERS = [
  ['markdown-bold', /\*\*/u, 'Marcador de negrito Markdown detectado.'],
  ['markdown-heading', /(?:^|\n)[\t ]{0,3}#{1,6}(?:[\t ]|\n|$)/u, 'Marcador de título Markdown detectado.'],
  ['markdown-backtick', /\x60/u, 'Crase de código Markdown detectada.'],
];
const DASH_PATTERNS = [
  ['em-dash', new RegExp(String.fromCodePoint(0x2014), 'u'), 'Travessão detectado (U+2014).'],
  ['en-dash', new RegExp(String.fromCodePoint(0x2013), 'u'), 'Meia-risca detectada (U+2013).'],
];
const OAB = [
  ['causa-ganha', /(?<![\p{L}\p{N}])causas?\s+ganhas?(?![\p{L}\p{N}])/iu],
  ['selo-oab', /(?<![\p{L}\p{N}])selo\s+(?:da\s+)?oab(?![\p{L}\p{N}])/iu],
  ['promessa-resultado', new RegExp('(?<![\\p{L}\\p{N}])(?:' + [
    'promess[ao]\\s+de\\s+resultados?',
    '(?:resultados?|vit[oó]rias?|[êe]xito|ganho(?:\\s+de\\s+causa)?)\\s+garantid[oa]s?',
    '(?:garanto|garantimos)\\s+(?:o\\s+|a\\s+)?(?:[êe]xito|vit[oó]ria|resultados?|ganho\\s+de\\s+causa)',
    '100\\s*%\\s+de\\s+(?:[êe]xito|sucesso)',
  ].join('|') + ')(?![\\p{L}\\p{N}])', 'iu')],
];

function checkObject(value, keys, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) {
    throw new TypeError('Objeto de configuração inválido em ' + label + '.');
  }
}

function integerInRange(value, max) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function createProfile(override = {}, name = PROFILE) {
  if (name !== PROFILE) throw new TypeError('Perfil desconhecido. Perfil disponível: sobrio-br.');
  checkObject(override, ['rules', 'typography'], 'raiz');
  const { rules = {}, typography = {} } = override;
  checkObject(rules, Object.keys(builtin.rules), 'rules');
  checkObject(typography, Object.keys(builtin.typography), 'typography');
  for (const value of Object.values(rules)) {
    if (!['error', 'warn', 'off'].includes(value)) throw new TypeError('Severidade esperada: error, warn ou off.');
  }
  const { font, fontSizePt, marginTwips, toleranceTwips } = { ...builtin.typography, ...typography };
  if (typeof font !== 'string' || !font.trim() || /[\x00-\x1f\x7f]/u.test(font) || font.length > 100 ||
      typeof fontSizePt !== 'number' || !integerInRange(fontSizePt * 2, 3276) || fontSizePt <= 0 ||
      !integerInRange(toleranceTwips, 31680)) {
    throw new TypeError('Fonte, tamanho ou tolerância inválida em typography.');
  }
  const margins = Object.fromEntries(SIDES.map(side => [side, builtin.typography.marginTwips]));
  if (typeof marginTwips === 'number') {
    if (!integerInRange(marginTwips, 31680)) throw new TypeError('Margem inválida em typography.marginTwips.');
    for (const side of SIDES) margins[side] = marginTwips;
  } else {
    checkObject(marginTwips, SIDES, 'typography.marginTwips');
    for (const [side, value] of Object.entries(marginTwips)) {
      if (!integerInRange(value, 31680)) throw new TypeError('Margem inválida em typography.marginTwips.');
      margins[side] = value;
    }
  }
  const effectiveLevels = { ...builtin.rules, ...rules };
  const effectiveTypography = { font: font.trim(), fontSizePt, margins, toleranceTwips };
  const canonicalConfig = JSON.stringify({
    name,
    levels: Object.fromEntries(Object.keys(effectiveLevels).sort().map(k => [k, effectiveLevels[k]])),
    typography: {
      font: effectiveTypography.font,
      fontSizePt: effectiveTypography.fontSizePt,
      margins: Object.fromEntries(SIDES.map(side => [side, effectiveTypography.margins[side]])),
      toleranceTwips: effectiveTypography.toleranceTwips,
    },
  });
  const hash = createHash('sha256').update(canonicalConfig).digest('hex');
  return { name, hash, levels: effectiveLevels, typography: effectiveTypography };
}

function* textFindings(model, patterns) {
  for (const { part, paragraph, text } of model.paragraphs) {
    const normalized = text.normalize('NFC');
    for (const [code, pattern, message] of patterns) {
      if (pattern.test(normalized)) yield { code, part, paragraph, message };
    }
  }
}

function* markdownFindings(model) {
  for (const [part, paragraphs] of Map.groupBy(model.paragraphs, paragraph => paragraph.part)) {
    const { linkedParagraphs, overLimit } = locateMarkdownLinks(paragraphs);
    for (const paragraph of paragraphs) {
      yield* textFindings({ paragraphs: [paragraph] }, MARKDOWN_MARKERS);
      if (linkedParagraphs.has(paragraph.paragraph)) {
        yield { code: 'markdown-link', part, paragraph: paragraph.paragraph, message: 'Sintaxe de link Markdown detectada.' };
      }
    }
    if (overLimit) {
      yield { code: 'markdown-input-limit', part, message: 'Texto da parte excede o limite para análise de links Markdown.' };
    }
  }
}

function* paletteFindings(model) {
  for (const { value, property, ...location } of model.colors) {
    const highlight = property === 'w:highlight';
    if (highlight ? MONOCHROME_HIGHLIGHTS.has(value) : value === 'auto') continue;
    if (highlight && CHROMATIC_HIGHLIGHTS.has(value)) {
      yield { ...location, code: 'chromatic-color', property, actual: value, message: 'Marca-texto fora da paleta.' };
      continue;
    }
    if (highlight || !/^[0-9a-f]{6}$/iu.test(value ?? '')) {
      yield { ...location, code: 'color-unresolved', property, message: 'Cor inválida ou sem RGB verificável.' };
      continue;
    }
    const rgb = value.toUpperCase();
    if (rgb.slice(0, 2) !== rgb.slice(2, 4) || rgb.slice(0, 2) !== rgb.slice(4, 6)) {
      yield { ...location, code: 'chromatic-color', property, actual: '#' + rgb, message: 'Cor cromática fora da paleta.' };
    }
  }
}

function* typographyFindings(model, typography) {
  const { font, fontSizePt, margins, toleranceTwips } = typography;
  const targetFont = font.normalize('NFC').toLowerCase();
  for (const { part, paragraph, runs } of model.paragraphs) {
    const fontIssues = new Set();
    const sizeIssues = new Set();
    for (const { fonts, sizes } of runs) {
      for (const value of fonts.values()) {
        if (value?.normalize('NFC').trim().toLowerCase() !== targetFont) fontIssues.add(value ? 'font-mismatch' : 'font-unresolved');
      }
      for (const value of sizes.values()) {
        if (value === null || Math.abs(value - fontSizePt * 2) > 1e-8) sizeIssues.add(value === null ? 'size-unresolved' : 'size-mismatch');
      }
    }
    for (const code of fontIssues) {
      yield { code, part, paragraph, message: code === 'font-unresolved' ? 'Fonte efetiva não identificada.' : 'Fonte efetiva difere do perfil.' };
    }
    for (const code of sizeIssues) {
      yield { code, part, paragraph, expected: fontSizePt, unit: 'pt',
        message: code === 'size-unresolved' ? 'Tamanho efetivo não identificado.' : 'Tamanho efetivo difere do perfil.' };
    }
  }
  if (!model.sections.length) {
    yield { code: 'margins-missing', part: 'word/document.xml', message: 'Nenhuma seção com geometria auditável.' };
  }
  for (const sectionEntry of model.sections) {
    const { part, section, margins: actual } = sectionEntry;
    const rationals = sectionEntry._marginRationals;
    for (const side of SIDES) {
      const exact = rationals?.[side];
      let outOfTolerance;
      if (exact) {
        const diff = exact.num - BigInt(margins[side]) * exact.den;
        const absDiff = diff < 0n ? -diff : diff;
        outOfTolerance = absDiff > BigInt(toleranceTwips) * exact.den;
      } else {
        outOfTolerance = actual[side] === null || Math.abs(actual[side] - margins[side]) > toleranceTwips;
      }
      if (actual[side] === null || outOfTolerance) {
        yield { code: actual[side] === null ? 'margin-unresolved' : 'margin-mismatch', part, section, property: side,
          expected: margins[side], actual: actual[side], unit: 'twip', message: 'Margem ausente, inválida ou fora da tolerância.' };
      }
    }
  }
}

const catalogue = {
  'no-ai-dashes': model => textFindings(model, DASH_PATTERNS),
  'no-markdown-leak': markdownFindings,
  'no-placeholders': model => textFindings(model, [
    ['placeholder-brackets', /\[\s*(?:(?:INSERIR|PREENCHER)(?![\p{L}\p{N}\p{M}_])[^[\]\n]*|PLACEHOLDER)\]/iu, 'Placeholder entre colchetes detectado.'],
    ['placeholder-template', /\{\{[^{}\n]*\}\}/u, 'Placeholder de template detectado.'],
    ['placeholder-token', /(?<![\p{L}\p{N}_])(?:TODO|TBD|X{4,})(?![\p{L}\p{N}_])/u, 'Marcador de preenchimento detectado.'],
  ]),
  'monochrome-palette': paletteFindings,
  'typography-margins': typographyFindings,
  'oab-ethics-text': model => textFindings(model, OAB.map(([code, pattern]) => [code, pattern,
    'Expressão sinalizada para revisão de publicidade profissional.'])),
};

export function runRules(model, profile) {
  return Object.entries(catalogue).map(([id, audit]) => {
    const level = profile.levels[id];
    if (level === 'off') return { id, status: 'skipped', count: 0, findings: [] };
    const findings = [];
    let count = 0;
    for (const finding of audit(model, profile.typography)) {
      if (count < MAX_FINDINGS) findings.push(finding);
      count++;
    }
    return { id, status: count ? (level === 'warn' ? 'warning' : 'failed') : 'passed', count, findings };
  });
}
