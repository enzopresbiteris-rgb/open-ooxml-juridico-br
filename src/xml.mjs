const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const INVALID_CHAR = /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u;
const NAME_START = ':A-Z_a-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02ff\u0370-\u037d\u037f-\u1fff\u200c-\u200d\u2070-\u218f\u2c00-\u2fef\u3001-\ud7ff\uf900-\ufdcf\ufdf0-\ufffd\u{10000}-\u{effff}';
const NAME_CHAR = NAME_START + '0-9.\\-\u00b7\u0300-\u036f\u203f-\u2040';
const PREDEFINED = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['apos', "'"], ['quot', '"']]);
export const XML_NODE_LIMIT = 300_000;

export class XmlError extends Error {
  constructor(message, offset = 0) {
    super(message);
    this.name = 'XmlError';
    this.offset = offset;
  }
}

function decodeXml(bytes) {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0x3c && bytes[1] === 0) encoding = 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff || bytes[0] === 0 && bytes[1] === 0x3c) encoding = 'utf-16be';
  let source;
  try {
    source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new XmlError('Codificação XML inválida.');
  }
  const invalid = source.search(INVALID_CHAR);
  if (invalid !== -1) throw new XmlError('Caractere proibido pelo XML 1.0.', invalid);
  source = source.replace(/\r\n?/gu, '\n');
  const declaration = /^<\?xml(?=[ \t\n?])/u.exec(source);
  if (declaration) {
    const match = /^<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(["'])1\.0\1(?:[ \t\n]+encoding[ \t\n]*=[ \t\n]*(["'])([a-zA-Z][a-zA-Z0-9._-]*)\2)?(?:[ \t\n]+standalone[ \t\n]*=[ \t\n]*(["'])(?:yes|no)\4)?[ \t\n]*\?>/u.exec(source);
    if (!match) throw new XmlError('Declaração XML 1.0 inválida.');
    const declared = match[3]?.toLowerCase();
    if (declared && declared !== encoding && !(declared === 'utf-16' && encoding.startsWith('utf-16'))) {
      throw new XmlError('Codificação XML declarada incompatível com os bytes.');
    }
    return { source, offset: match[0].length };
  }
  return { source, offset: 0 };
}

function decodeReferences(raw, offset) {
  return raw.replace(/&(?:[^&;\t\n <]*;)?/gu, (token, position) => {
    const reference = token.slice(1, -1);
    if (PREDEFINED.has(reference)) return PREDEFINED.get(reference);
    if (/^&#(?:[0-9]+|x[0-9a-fA-F]+);$/u.test(token)) {
      const hex = reference.startsWith('#x');
      const code = Number.parseInt(reference.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (code <= 0x10ffff) {
        const character = String.fromCodePoint(code);
        if (!INVALID_CHAR.test(character)) return character;
      }
    }
    throw new XmlError('Referência XML inválida.', offset + position);
  });
}

export function parseXml(bytes, budget = { remaining: XML_NODE_LIMIT }) {
  const decoded = decodeXml(bytes);
  const { source } = decoded;
  let cursor = decoded.offset;
  let root;
  const stack = [];
  const namespaces = new Map([['xml', XML], ['', '']]);
  const namePattern = new RegExp('[' + NAME_START + '][' + NAME_CHAR + ']*', 'uy');
  const spacePattern = /[\t\n ]*/uy;

  const fail = (message) => { throw new XmlError(message, cursor); };
  const readName = () => {
    namePattern.lastIndex = cursor;
    const match = namePattern.exec(source);
    if (!match) fail('Nome XML esperado.');
    cursor = namePattern.lastIndex;
    return match[0];
  };
  const skipSpace = () => {
    const start = cursor;
    spacePattern.lastIndex = cursor;
    spacePattern.exec(source);
    cursor = spacePattern.lastIndex;
    return cursor !== start;
  };
  const requireChar = (character) => {
    if (source[cursor] !== character) fail('Delimitador XML ausente.');
    cursor++;
  };
  const splitQName = (name) => {
    const segments = name.split(':');
    if (segments.length === 1) return ['', name];
    if (segments.length !== 2 || !segments[0] || !segments[1] || /^[0-9.\-\u00b7\u0300-\u036f\u203f-\u2040]/u.test(segments[1])) {
      fail('Nome XML qualificado inválido.');
    }
    return segments;
  };
  const resolveName = (name, attribute = false) => {
    const [prefix, local] = splitQName(name);
    const uri = prefix || !attribute ? namespaces.get(prefix) : '';
    if (uri === undefined || prefix === 'xmlns') fail('Prefixo XML sem declaração válida.');
    return { uri, local };
  };
  const readUntil = (delimiter) => {
    const end = source.indexOf(delimiter, cursor);
    if (end === -1) fail('Construção XML sem fechamento.');
    const value = source.slice(cursor, end);
    cursor = end + delimiter.length;
    return value;
  };
  const restore = (bindings) => {
    for (const [prefix, previous] of bindings) {
      if (previous === undefined) namespaces.delete(prefix);
      else namespaces.set(prefix, previous);
    }
  };

  while (cursor < source.length) {
    const current = stack.at(-1);
    if (source[cursor] !== '<') {
      const start = cursor;
      const next = source.indexOf('<', cursor);
      cursor = next === -1 ? source.length : next;
      const raw = source.slice(start, cursor);
      if (!current) {
        if (/[^\t\n ]/u.test(raw)) fail('Texto fora do elemento raiz.');
      } else {
        if (raw.includes(']]>')) fail('Terminador CDATA fora de uma seção CDATA.');
        if (/[^\t\n ]/u.test(raw) || current.node.local === 't') current.node.text += decodeReferences(raw, start);
      }
      continue;
    }
    if (source.startsWith('<!--', cursor)) {
      cursor += 4;
      const comment = readUntil('-->');
      if (comment.includes('--') || comment.endsWith('-')) fail('Comentário XML inválido.');
      continue;
    }
    if (source.startsWith('<![CDATA[', cursor)) {
      if (!current) fail('CDATA fora do elemento raiz.');
      cursor += 9;
      current.node.text += readUntil(']]>');
      continue;
    }
    if (source.startsWith('<?', cursor)) {
      cursor += 2;
      if (readName().toLowerCase() === 'xml') fail('Declaração XML fora do início da parte.');
      if (source.startsWith('?>', cursor)) cursor += 2;
      else {
        if (!skipSpace()) fail('Instrução XML inválida.');
        readUntil('?>');
      }
      continue;
    }
    if (source.startsWith('</', cursor)) {
      cursor += 2;
      if (!current || readName() !== current.name) fail('Fechamento XML não corresponde à abertura.');
      skipSpace();
      requireChar('>');
      restore(stack.pop().bindings);
      continue;
    }
    if (source.startsWith('<!', cursor)) fail('DTD ou declaração XML incompatível.');
    if (!current && root) fail('Mais de um elemento raiz.');
    if (stack.length >= 128 || --budget.remaining < 0) fail('Limite de profundidade ou elementos XML excedido.');

    cursor++;
    const name = readName();
    const values = new Map();
    while (skipSpace() && !/[/>]/u.test(source[cursor] ?? '') && cursor < source.length) {
      if (values.size >= 256) fail('Limite de atributos XML excedido.');
      const key = readName();
      if (values.has(key)) fail('Atributo XML duplicado.');
      skipSpace();
      requireChar('=');
      skipSpace();
      const quote = source[cursor++];
      if (quote !== '"' && quote !== "'") fail('Valor de atributo XML sem aspas.');
      const start = cursor;
      const raw = readUntil(quote);
      if (raw.includes('<')) fail('Caractere proibido em atributo XML.');
      values.set(key, decodeReferences(raw.replace(/[\t\n]/gu, ' '), start));
    }
    const empty = source[cursor] === '/';
    if (empty) cursor++;
    requireChar('>');

    const bindings = new Map();
    for (const [key, value] of values) {
      if (key !== 'xmlns' && !key.startsWith('xmlns:')) continue;
      const prefix = key === 'xmlns' ? '' : splitQName(key)[1];
      if (prefix === 'xmlns' || value === XMLNS || (prefix === 'xml') !== (value === XML) ||
          (prefix && !value) || /[\t\n\r ]/u.test(value)) fail('Declaração de namespace XML inválida.');
      bindings.set(prefix, namespaces.get(prefix));
      namespaces.set(prefix, value);
      values.delete(key);
    }
    const node = { ...resolveName(name), attrs: new Map(), children: [], text: '' };
    for (const [key, value] of values) {
      const { uri, local } = resolveName(key, true);
      const expanded = uri + ' ' + local;
      if (node.attrs.has(expanded)) fail('Atributo XML expandido duplicado.');
      node.attrs.set(expanded, value);
    }
    if (node.uri === 'http://schemas.openxmlformats.org/markup-compatibility/2006' && node.local === 'Choice') {
      const req = node.attrs.get(' Requires') ?? '';
      const prefixes = req.trim() ? req.trim().split(/[\t\n\r ]+/u) : [];
      node.requiresUris = prefixes.map(prefix => namespaces.get(prefix) ?? null);
    }
    if (current) current.node.children.push(node);
    else root = node;
    if (empty) restore(bindings);
    else stack.push({ name, bindings, node });
  }
  if (!root || stack.length) fail('Raiz XML ausente ou elemento XML sem fechamento.');
  return root;
}

export function attr(node, local, uri = '') {
  return node?.attrs.get(uri + ' ' + local);
}
