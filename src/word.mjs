import { attr } from './xml.mjs';
import { OoxmlError } from './errors.mjs';
import { MAIN, OFFICE, OFFICE_STRICT, WORD, WORD_STRICT } from './namespaces.mjs';

const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const DRAWING = new Set(['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main']);
const SUPPORTED_MC_NAMESPACES = new Set([WORD, WORD_STRICT, ...DRAWING, MC_NS]);
const STORIES = new Map([['header', 'hdr'], ['footer', 'ftr'], ['footnotes', 'footnotes'], ['endnotes', 'endnotes']]);
const OMIT = new Set([
  'del', 'moveFrom', 'rPrChange', 'pPrChange', 'sectPrChange',
  'tblPrChange', 'tblPrExChange', 'tcPrChange', 'trPrChange',
]);
const MARGINS = ['top', 'right', 'bottom', 'left'];
const FONT_SLOTS = ['ascii', 'hAnsi', 'eastAsia', 'cs'];
const COLOR_ATTRIBUTES = new Map([
  ['color', [['w:color', 'val', 'themeColor', 'themeTint', 'themeShade']]],
  ['shd', [
    ['w:shd/color', 'color', 'themeColor', 'themeTint', 'themeShade'],
    ['w:shd/fill', 'fill', 'themeFill', 'themeFillTint', 'themeFillShade'],
  ]],
  ['highlight', [['w:highlight', 'val']]],
  ['u', [['w:u/color', 'color', 'themeColor', 'themeTint', 'themeShade']]],
]);
const THEME_SLOTS = {
  tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2',
  text1: 'dk1', text2: 'dk2', background1: 'lt1', background2: 'lt2',
  dark1: 'dk1', dark2: 'dk2', light1: 'lt1', light2: 'lt2',
  hyperlink: 'hlink', followedHyperlink: 'folHlink',
};
const MAPPED_COLORS = {
  text1: 't1', text2: 't2', background1: 'bg1', background2: 'bg2',
  hyperlink: 'hyperlink', followedHyperlink: 'followedHyperlink',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3',
  accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
};
const UNIT_RATIOS = {
  mm: [14400n, 254n],
  cm: [144000n, 254n],
  in: [1440n, 1n],
  pt: [20n, 1n],
  pc: [240n, 1n],
  pi: [240n, 1n],
};

function wordError(code, message, part) {
  throw new OoxmlError(code, message, part);
}

function gcdBigInt(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function measureExact(value, twipsPerUnit) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(mm|cm|in|pt|pc|pi)?$/u.exec(value ?? '');
  if (!match || !match[4] && !/^-?\d+$/u.test(value)) return null;
  const neg = match[1] === '-';
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  const unit = match[4];
  const digits = BigInt(intPart + fracPart);
  let num = neg ? -digits : digits;
  let den = 10n ** BigInt(fracPart.length);
  if (unit) {
    const [uNum, uDen] = UNIT_RATIOS[unit];
    num *= uNum;
    den *= uDen * BigInt(twipsPerUnit);
  }
  const g = gcdBigInt(num, den);
  num /= g;
  den /= g;
  const numeric = Number(num) / Number(den);
  if (!Number.isFinite(numeric) || Math.abs(numeric) > Number.MAX_SAFE_INTEGER) return null;
  return { value: numeric, num, den };
}

function measure(value, twipsPerUnit) {
  return measureExact(value, twipsPerUnit)?.value ?? null;
}

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

function parseDrawingPct(node) {
  const raw = attr(node, 'val');
  if (typeof raw !== 'string') return null;
  const pctMatch = /^(-?\d+(?:\.\d+)?)%$/u.exec(raw);
  if (pctMatch) {
    const v = Number(pctMatch[1]);
    return Number.isFinite(v) ? v / 100 : null;
  }
  if (/^-?\d+$/u.test(raw)) {
    const v = Number(raw);
    return Number.isFinite(v) ? v / 100000 : null;
  }
  return null;
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

function applyDrawingColorTransforms(baseRgb, colorNode, drawingUri) {
  let [r, g, b] = baseRgb.match(/../gu).map(ch => Number.parseInt(ch, 16) / 255);
  for (const tx of colorNode.children) {
    if (tx.uri !== drawingUri) return null;
    switch (tx.local) {
      case 'red': { const p = parseDrawingPct(tx); if (p === null) return null; r = clamp01(p); break; }
      case 'green': { const p = parseDrawingPct(tx); if (p === null) return null; g = clamp01(p); break; }
      case 'blue': { const p = parseDrawingPct(tx); if (p === null) return null; b = clamp01(p); break; }
      case 'redMod': { const p = parseDrawingPct(tx); if (p === null) return null; r = clamp01(r * p); break; }
      case 'greenMod': { const p = parseDrawingPct(tx); if (p === null) return null; g = clamp01(g * p); break; }
      case 'blueMod': { const p = parseDrawingPct(tx); if (p === null) return null; b = clamp01(b * p); break; }
      case 'redOff': { const p = parseDrawingPct(tx); if (p === null) return null; r = clamp01(r + p); break; }
      case 'greenOff': { const p = parseDrawingPct(tx); if (p === null) return null; g = clamp01(g + p); break; }
      case 'blueOff': { const p = parseDrawingPct(tx); if (p === null) return null; b = clamp01(b + p); break; }
      case 'gray': {
        const lum = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
        r = lum; g = lum; b = lum;
        break;
      }
      case 'inv': { r = 1 - r; g = 1 - g; b = 1 - b; break; }
      case 'comp': {
        const sum = Math.max(r, g, b) + Math.min(r, g, b);
        r = clamp01(sum - r); g = clamp01(sum - g); b = clamp01(sum - b);
        break;
      }
      case 'tint': {
        const p = parseDrawingPct(tx); if (p === null) return null;
        r = clamp01(1 - (1 - r) * p); g = clamp01(1 - (1 - g) * p); b = clamp01(1 - (1 - b) * p);
        break;
      }
      case 'shade': {
        const p = parseDrawingPct(tx); if (p === null) return null;
        r = clamp01(r * p); g = clamp01(g * p); b = clamp01(b * p);
        break;
      }
      case 'lumMod':
      case 'lumOff':
      case 'sat':
      case 'satMod':
      case 'satOff': {
        const p = parseDrawingPct(tx); if (p === null) return null;
        let [h, s, l] = rgbToHsl(r, g, b);
        if (tx.local === 'lumMod') l = clamp01(l * p);
        else if (tx.local === 'lumOff') l = clamp01(l + p);
        else if (tx.local === 'sat') s = clamp01(p);
        else if (tx.local === 'satMod') s = clamp01(s * p);
        else s = clamp01(s + p);
        [r, g, b] = hslToRgb(h, s, l);
        break;
      }
      case 'alpha':
      case 'alphaMod':
      case 'alphaOff': {
        if (parseDrawingPct(tx) === null) return null;
        break;
      }
      default:
        return null;
    }
  }
  return [r, g, b].map(ch => Math.min(255, Math.max(0, Math.round(ch * 255))).toString(16).padStart(2, '0')).join('');
}

function readTheme(root) {
  const colors = new Map();
  const fonts = new Map();
  if (!root || !DRAWING.has(root.uri) || root.local !== 'theme') return { colors, fonts };
  const child = (node, name) => node?.children.find(item => item.uri === root.uri && item.local === name);
  const elements = child(root, 'themeElements');
  for (const entry of child(elements, 'clrScheme')?.children ?? []) {
    if (entry.uri !== root.uri) continue;
    const colorNode = child(entry, 'srgbClr') ?? child(entry, 'sysClr');
    if (!colorNode) continue;
    const rgb = attr(colorNode, 'val') ?? attr(colorNode, 'lastClr');
    if (!/^[0-9a-f]{6}$/iu.test(rgb ?? '')) continue;
    const transformed = colorNode.children.length > 0
      ? applyDrawingColorTransforms(rgb, colorNode, root.uri)
      : rgb;
    if (transformed !== null) colors.set(entry.local, transformed);
  }
  for (const group of ['major', 'minor']) {
    const family = child(child(elements, 'fontScheme'), group + 'Font');
    for (const [suffix, tag] of [['Ascii', 'latin'], ['HAnsi', 'latin'], ['EastAsia', 'ea'], ['Bidi', 'cs']]) {
      const typeface = attr(child(family, tag), 'typeface');
      if (typeface) fonts.set(group + suffix, typeface);
    }
  }
  return { colors, fonts };
}

function resolveColor(value, themed, tint, shade, theme, mapping, wAttr) {
  if (!themed || themed === 'none') return value;
  const slot = MAPPED_COLORS[themed];
  const mapped = slot ? wAttr(mapping, slot) ?? themed : themed;
  const rgb = theme.colors.get(THEME_SLOTS[mapped] ?? mapped);
  if (!rgb) return undefined;
  const transform = tint ?? shade;
  if (transform === undefined) return rgb;
  if (!/^[0-9a-f]{2}$/iu.test(transform)) return undefined;

  // Change HSL lightness while preserving hue and saturation.
  const channels = rgb.match(/../gu).map(channel => Number.parseInt(channel, 16) / 255);
  const light = (Math.max(...channels) + Math.min(...channels)) / 2;
  const factor = Number.parseInt(transform, 16) / 255;
  const nextLight = tint === undefined ? light * factor : 1 - (1 - light) * factor;
  const oldChroma = 1 - Math.abs(2 * light - 1);
  const nextChroma = 1 - Math.abs(2 * nextLight - 1);
  const scale = oldChroma === 0 ? 0 : nextChroma / oldChroma;
  return channels.map(channel => {
    const transformed = Math.round((nextLight + (channel - light) * scale) * 255);
    return Math.min(255, Math.max(0, transformed)).toString(16).padStart(2, '0');
  }).join('');
}

function slotsFor(text, complex) {
  if (complex) return ['cs'];
  const slots = new Set();
  for (const ch of text) {
    if (/^\s$/u.test(ch)) continue;
    const cp = ch.codePointAt(0);
    if (cp <= 0x7f) {
      slots.add('ascii');
    } else if (/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(ch)) {
      slots.add('cs');
    } else if (/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u.test(ch)) {
      slots.add('eastAsia');
    } else {
      slots.add('hAnsi');
    }
  }
  if (slots.size === 0) slots.add('hAnsi');
  return slots;
}

function validParentStyle(styles, style) {
  if (!style?.base) return undefined;
  const parent = styles.get(style.base);
  if (!parent) return undefined;
  // ECMA-376 17.7.4.3: basedOn referencing a style of a different type is ignored.
  if (parent.type !== style.type) return undefined;
  return parent;
}

function checkStyleChain(styles, start, resolved, part) {
  const path = [];
  const seen = new Set();
  let id = start;
  while (id && !resolved.has(id)) {
    if (seen.has(id)) {
      wordError('ooxml-style', 'Dependência circular entre estilos.', part);
    }
    const style = styles.get(id);
    if (!style) break;
    seen.add(id);
    path.push(id);
    const parent = validParentStyle(styles, style);
    id = parent?.id;
  }
  for (const key of path.reverse()) {
    const style = styles.get(key);
    const parent = validParentStyle(styles, style);
    const parentProps = parent ? resolved.get(parent.id) : undefined;
    resolved.set(key, { ...parentProps, ...style.properties });
  }
}

function selectAlternateContentChildren(node) {
  for (const branch of node.children) {
    if (branch.uri === MC_NS && branch.local === 'Choice') {
      const req = branch.requiresUris ?? [];
      if (req.length > 0 && req.every(ns => ns !== null && SUPPORTED_MC_NAMESPACES.has(ns))) {
        return branch.children;
      }
    }
  }
  const fallback = node.children.find(branch => branch.uri === MC_NS && branch.local === 'Fallback');
  return fallback ? fallback.children : [];
}

function effectiveChildren(node) {
  if (node.uri === MC_NS && node.local === 'AlternateContent') {
    return selectAlternateContentChildren(node);
  }
  return node.children;
}

function* descend(node, omit = () => false) {
  for (const child of effectiveChildren(node)) {
    if (omit(child)) continue;
    if (child.uri === MC_NS && child.local === 'AlternateContent') {
      yield* descend(child, omit);
      continue;
    }
    yield child;
    yield* descend(child, omit);
  }
}

function notesAndHeaders(xml, relationships, root, skip) {
  const byId = relationships.get(MAIN);
  const parts = new Map([[MAIN, root]]);
  for (const { kind, target } of byId.values()) {
    if (!STORIES.has(kind)) continue;
    const story = xml.get(target);
    if (!story || story.uri !== root.uri || story.local !== STORIES.get(kind)) {
      wordError('ooxml-story', 'Parte de texto relacionada incompatível com WordprocessingML.', target ?? MAIN);
    }
    parts.set(target, story);
  }
  for (const node of descend(root, skip)) {
    if (node.uri !== root.uri || !['headerReference', 'footerReference'].includes(node.local)) continue;
    const kind = node.local === 'headerReference' ? 'header' : 'footer';
    const id = attr(node, 'id', OFFICE.slice(0, -1)) ?? attr(node, 'id', OFFICE_STRICT.slice(0, -1));
    if (byId.get(id)?.kind !== kind) wordError('ooxml-story', 'Referência de cabeçalho ou rodapé sem relacionamento correspondente.', MAIN);
  }
  return parts;
}

export function extractWord(xml, relationships) {
  const root = xml.get(MAIN);
  if (!root || ![WORD, WORD_STRICT].includes(root.uri) || root.local !== 'document') {
    wordError('ooxml-document', 'A parte principal deve ter raiz document de WordprocessingML.', MAIN);
  }
  const uri = root.uri;
  const wAttr = (node, name) => attr(node, name, uri);
  const is = (node, name) => node.uri === uri && node.local === name;
  const child = (node, name) => node?.children.find(item => is(item, name));
  const body = root.children.filter(node => is(node, 'body'));
  if (body.length !== 1) wordError('ooxml-body', 'A parte principal deve conter exatamente um corpo.', MAIN);
  const inferred = uri === WORD_STRICT ? 'strict' : 'transitional';
  const conformance = wAttr(root, 'conformance');
  if (conformance !== undefined && conformance !== inferred) {
    wordError('ooxml-conformance', 'Valor de conformance incompatível com o namespace da parte principal.', MAIN);
  }

  // M11: verificar familia Strict vs Transitional nos relacionamentos relevantes
  const relationshipFamiliesSet = new Set();
  for (const sourceKey of ['', MAIN]) {
    const rels = relationships.get(sourceKey);
    if (!rels) continue;
    for (const entry of rels.values()) {
      if (entry.family) relationshipFamiliesSet.add(entry.family);
    }
  }
  const relationshipFamilies = [...relationshipFamiliesSet].sort();
  if (relationshipFamilies.some(fam => fam !== inferred)) {
    wordError('ooxml-conformance', 'Família dos relacionamentos OPC incompatível com o namespace da parte principal.', MAIN);
  }

  const related = (kind) => {
    const matches = [...relationships.get(MAIN).values()].filter(item => item.kind === kind);
    if (matches.length > 1 || matches.length === 1 && !xml.has(matches[0].target)) {
      wordError('ooxml-relationship', 'Relacionamento de estilo, configuração ou tema inválido.', MAIN);
    }
    return matches[0]?.target;
  };
  const stylePart = related('styles');
  const styleRoot = xml.get(stylePart);
  if (styleRoot && !is(styleRoot, 'styles')) wordError('ooxml-style', 'Raiz da parte de estilos inválida.', stylePart);
  const settingsPart = related('settings');
  const settings = xml.get(settingsPart);
  if (settings && !is(settings, 'settings')) wordError('ooxml-settings', 'Raiz da parte de configurações inválida.', settingsPart);
  const mapping = child(settings, 'clrSchemeMapping');
  const theme = readTheme(xml.get(related('theme')));
  const styles = new Map();
  const resolved = new Map();
  const defaults = new Map();
  const unresolvedStyles = [];
  const colors = [];
  const sections = [];
  const paragraphs = [];
  const skip = node => node.uri === uri && OMIT.has(node.local);
  const isColor = node => node.uri === uri && COLOR_ATTRIBUTES.has(node.local);
  const stories = notesAndHeaders(xml, relationships, root, skip);

  function runProperties(rPr) {
    const properties = {};
    const fonts = child(rPr, 'rFonts');
    for (const slot of FONT_SLOTS) {
      const direct = wAttr(fonts, slot);
      const themed = wAttr(fonts, slot === 'cs' ? 'cstheme' : slot + 'Theme');
      if (direct !== undefined || themed !== undefined) properties[slot] = themed ? theme.fonts.get(themed) ?? null : direct;
    }
    for (const tag of ['sz', 'szCs']) {
      const node = child(rPr, tag);
      if (node) properties[tag] = measure(wAttr(node, 'val'), 10);
    }
    for (const [tag, property] of [['cs', 'useComplexScript'], ['rtl', 'rightToLeft']]) {
      const flag = child(rPr, tag);
      if (flag) properties[property] = !['0', 'false', 'off'].includes(wAttr(flag, 'val'));
    }
    return properties;
  }

  function addColor(node, location) {
    for (const [property, ...keys] of COLOR_ATTRIBUTES.get(node.local)) {
      const values = keys.map(key => wAttr(node, key));
      if ((node.local === 'shd' || node.local === 'u') && values.every(value => value === undefined)) continue;
      const [value, themed, tint, shade] = values;
      colors.push({ ...location, property, value: resolveColor(value, themed, tint, shade, theme, mapping, wAttr) ?? null });
    }
  }

  function collectColors(node, location) {
    for (const entry of descend(node, skip)) {
      if (isColor(entry)) addColor(entry, location);
    }
  }

  for (const node of styleRoot?.children ?? []) {
    if (!is(node, 'style')) continue;
    const id = wAttr(node, 'styleId');
    const type = wAttr(node, 'type');
    if (!id || styles.has(id)) wordError('ooxml-style', 'ID de estilo ausente ou duplicado.', stylePart);
    styles.set(id, {
      id, type, base: wAttr(child(node, 'basedOn'), 'val'),
      properties: runProperties(child(node, 'rPr')), index: styles.size + 1, node,
    });
    if (['1', 'true', 'on'].includes(wAttr(node, 'default'))) defaults.set(type, id);
  }
  for (const style of styles.values()) {
    if (style.base && !styles.has(style.base)) {
      unresolvedStyles.push({ part: stylePart, kind: 'basedOn', styleId: style.base });
    }
  }
  for (const id of styles.keys()) checkStyleChain(styles, id, resolved, stylePart);
  const docDefaults = child(styleRoot, 'docDefaults');
  const baseProperties = runProperties(child(child(docDefaults, 'rPrDefault'), 'rPr'));
  if (docDefaults) collectColors(docDefaults, { part: stylePart, defaults: true });

  const used = new Set();
  function useStyle(id, part, expectedType) {
    if (!id) return undefined;
    const target = styles.get(id);
    if (!target) {
      unresolvedStyles.push({ part, kind: expectedType ?? 'style', styleId: id });
      return undefined;
    }
    if (expectedType && target.type && target.type !== expectedType) return undefined;
    for (let current = target; current && !used.has(current.id); current = validParentStyle(styles, current)) {
      used.add(current.id);
    }
    return resolved.get(id);
  }

  function readSectionMargins(sectPrNode) {
    const marginsNode = child(sectPrNode, 'pgMar');
    const margins = {};
    const marginRationals = {};
    for (const side of MARGINS) {
      const exact = measureExact(wAttr(marginsNode, side), 1);
      margins[side] = exact ? exact.value : null;
      marginRationals[side] = exact;
    }
    return { margins, marginRationals };
  }

  const hasBodyFinalSectPr = body[0].children.some(node => is(node, 'sectPr'));

  for (const [part, story] of stories) {
    let number = 0;
    let section = 0;
    function visit(node, paragraph, tableProperties) {
      if (skip(node)) return;
      if (node.uri === MC_NS && node.local === 'AlternateContent') {
        for (const item of selectAlternateContentChildren(node)) visit(item, paragraph, tableProperties);
        return;
      }
      if (is(node, 'p')) {
        const location = { part, paragraph: ++number };
        const style = wAttr(child(child(node, 'pPr'), 'pStyle'), 'val') ?? defaults.get('paragraph');
        paragraph = { ...location, text: '', runs: [], style, properties: useStyle(style, part, 'paragraph') };
        paragraphs.push(paragraph);
      }
      if (is(node, 'tbl')) {
        const style = wAttr(child(child(node, 'tblPr'), 'tblStyle'), 'val') ?? defaults.get('table');
        tableProperties = useStyle(style, part, 'table');
      }
      if (is(node, 'sectPr') && part === MAIN) {
        const { margins, marginRationals } = readSectionMargins(node);
        const entry = { part, section: ++section, margins };
        Object.defineProperty(entry, '_marginRationals', { value: marginRationals, enumerable: false });
        sections.push(entry);
      }
      if (isColor(node)) addColor(node, paragraph ? { part, paragraph: paragraph.paragraph } : { part });
      if (paragraph && is(node, 'r')) {
        const rPr = child(node, 'rPr');
        const style = wAttr(child(rPr, 'rStyle'), 'val') ?? defaults.get('character');
        const properties = {
          ...baseProperties,
          ...tableProperties,
          ...paragraph.properties,
          ...useStyle(style, part, 'character'),
          ...runProperties(rPr),
        };
        let text = '';
        for (const item of effectiveChildren(node)) {
          if (item.uri === MC_NS && item.local === 'AlternateContent') {
            for (const alt of descend(item, skip)) {
              if (is(alt, 't')) text += alt.text;
              if (is(alt, 'tab') || is(alt, 'ptab')) text += '\t';
              if (is(alt, 'br') || is(alt, 'cr')) text += '\n';
              if (is(alt, 'noBreakHyphen')) text += '\u2011';
            }
            continue;
          }
          if (is(item, 't')) text += item.text;
          if (is(item, 'tab') || is(item, 'ptab')) text += '\t';
          if (is(item, 'br') || is(item, 'cr')) text += '\n';
          if (is(item, 'noBreakHyphen')) text += '\u2011';
        }
        paragraph.text += text;
        if (text.trim()) {
          const fonts = new Map();
          const sizes = new Map();
          for (const slot of slotsFor(text, properties.useComplexScript || properties.rightToLeft)) {
            fonts.set(slot, Object.hasOwn(properties, slot) ? properties[slot] : null);
            sizes.set(slot, slot === 'cs' ? properties.szCs ?? null : properties.sz ?? null);
          }
          paragraph.runs.push({ style, fonts, sizes });
        }
      }
      for (const item of effectiveChildren(node)) visit(item, paragraph, tableProperties);
    }
    visit(part === MAIN ? body[0] : story, undefined);
    // A01: quando ha secoes intermediarias em pPr/sectPr mas falta o sectPr final em w:body
    if (part === MAIN && sections.length > 0 && !hasBodyFinalSectPr) {
      const missingMargins = { top: null, right: null, bottom: null, left: null };
      const entry = { part: MAIN, section: ++section, margins: missingMargins };
      Object.defineProperty(entry, '_marginRationals', { value: missingMargins, enumerable: false });
      sections.push(entry);
    }
  }

  for (const id of used) {
    const { node, index } = styles.get(id);
    collectColors(node, { part: stylePart, style: index });
  }
  return {
    conformance: conformance ?? inferred,
    conformanceDeclared: conformance !== undefined,
    conformanceScope: 'namespace-and-relationships',
    relationshipFamilies,
    unresolvedStyles,
    paragraphs,
    sections,
    colors,
    styles: [...styles.values()].map(({ id, type, base, properties }) => ({ id, type, base, properties })),
  };
}
