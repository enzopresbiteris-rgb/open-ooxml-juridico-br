import { open } from 'node:fs/promises';
import { readZip, ZIP_LIMITS } from './zip.mjs';
import { attr, parseXml, XmlError, XML_NODE_LIMIT } from './xml.mjs';
import { extractWord } from './word.mjs';
import { OoxmlError } from './errors.mjs';
import { CONTENT_TYPES, RELATIONSHIPS, OFFICE, OFFICE_STRICT, MAIN, MAIN_TYPE, RELS_TYPE } from './namespaces.mjs';

const REQUIRED = ['[Content_Types].xml', '_rels/.rels', MAIN, 'word/_rels/document.xml.rels'];
const TYPES_KEY = REQUIRED[0].toLowerCase();

function requireOpc(condition, code, message, part) {
  if (!condition) throw new OoxmlError(code, message, part);
}

function validPartName(name) {
  return name.split('/').every(segment => segment && !segment.endsWith('.') &&
    /^(?:[a-z0-9._~!$&'()+,;=@-]|%[0-9a-f]{2})+$/iu.test(segment) &&
    !/%(?:2f|5c|[01][0-9a-f]|7f)/iu.test(segment));
}

function resolveTarget(source, target, part) {
  const path = target.split('#', 1)[0];
  const segments = path.startsWith('/') ? [] : source.split('/').slice(0, -1);
  const relative = path.replace(/^\//u, '');
  if (!relative && source && target.startsWith('#')) return source;
  for (const segment of relative.split('/')) {
    if (segment === '..') {
      requireOpc(segments.length > 0, 'opc-target', 'Relacionamento sai da raiz do pacote.', part);
      segments.pop();
    } else if (segment !== '.') {
      segments.push(segment);
    }
  }
  const key = segments.join('/').toLowerCase();
  requireOpc(!path.endsWith('/') && !/(?:^|\/)\.{1,2}$/u.test(path) && validPartName(key),
    'opc-target', 'Destino interno OPC inválido.', part);
  return key;
}

function checkRoot(node, uri, local, part, code) {
  requireOpc(node?.uri === uri && node.local === local && !node.text.trim(),
    code, 'Elemento raiz ou conteúdo da parte incompatível com OPC.', part);
}

function readTypes(root, parts) {
  const part = REQUIRED[0];
  checkRoot(root, CONTENT_TYPES, 'Types', part, 'opc-content-types');
  const defaults = new Map();
  const overrides = new Map();
  for (const node of root.children) {
    const type = attr(node, 'ContentType');
    const base = type?.split(';', 1)[0].toLowerCase();
    requireOpc(node.uri === CONTENT_TYPES && node.children.length === 0 && !node.text.trim() &&
      /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/u.test(base ?? ''),
    'opc-content-types', 'Declaração de tipo de conteúdo inválida.', part);
    if (node.local === 'Override') {
      const name = attr(node, 'PartName');
      const key = name?.slice(1).toLowerCase();
      requireOpc(name?.startsWith('/') && key !== TYPES_KEY && validPartName(key) && parts.has(key) && !overrides.has(key),
        'opc-content-types', 'Override OPC inválido, duplicado ou sem parte correspondente.', part);
      overrides.set(key, base);
    } else {
      const extension = attr(node, 'Extension')?.toLowerCase();
      requireOpc(node.local === 'Default' && /^[a-z0-9_+-]+$/u.test(extension ?? '') && !defaults.has(extension),
        'opc-content-types', 'Default OPC inválido ou duplicado.', part);
      defaults.set(extension, base);
    }
  }

  const types = new Map();
  for (const [key, entry] of parts) {
    if (key === TYPES_KEY) continue;
    const extension = /\.([^./]+)$/u.exec(key)?.[1];
    const type = overrides.get(key) ?? defaults.get(extension);
    requireOpc(type, 'opc-content-types', 'Parte sem tipo de conteúdo declarado.', entry.name);
    types.set(key, type);
  }
  requireOpc(types.get(MAIN) === MAIN_TYPE, 'opc-content-types', 'Tipo da parte principal incompatível com DOCX.', MAIN);
  return types;
}

function readRelationships(xml, types) {
  const sources = new Map();
  for (const [part, type] of types) {
    if (!part.endsWith('.rels') && type !== RELS_TYPE) continue;
    const match = /^(.*\/)?_rels\/([^/]+)\.rels$/u.exec(part);
    const source = part === '_rels/.rels' ? '' : match && (match[1] ?? '') + match[2];
    requireOpc(type === RELS_TYPE && (source === '' || types.has(source) && types.get(source) !== RELS_TYPE),
      'opc-relationships', 'Parte de relacionamentos sem tipo ou origem OPC válida.', part);
    const root = xml.get(part);
    checkRoot(root, RELATIONSHIPS, 'Relationships', part, 'opc-relationships');
    const relationships = new Map();
    for (const node of root.children) {
      const id = attr(node, 'Id');
      const typeUri = attr(node, 'Type');
      const target = attr(node, 'Target');
      const mode = attr(node, 'TargetMode') ?? 'Internal';
      requireOpc(node.uri === RELATIONSHIPS && node.local === 'Relationship' && node.children.length === 0 &&
        !node.text.trim() && /^[_\p{L}][\p{L}\p{N}\p{M}_.-]*$/u.test(id ?? '') && !relationships.has(id) &&
        /^[a-z][a-z0-9+.-]*:[^\s]+$/iu.test(typeUri ?? '') &&
        target && !/[\\\s]/u.test(target) && (mode === 'Internal' || mode === 'External'),
      'opc-relationships', 'Relacionamento OPC inválido ou ID duplicado.', part);
      const resolved = mode === 'Internal' ? resolveTarget(source, target, part) : null;
      requireOpc(resolved === null || types.has(resolved) && types.get(resolved) !== RELS_TYPE,
        'opc-target', 'Destino interno OPC ausente ou proibido.', part);
      const prefix = [OFFICE, OFFICE_STRICT].find(value => typeUri.startsWith(value));
      const family = prefix === OFFICE_STRICT ? 'strict' : (prefix === OFFICE ? 'transitional' : null);
      relationships.set(id, { kind: prefix ? typeUri.slice(prefix.length) : null, target: resolved, family });
    }
    sources.set(source, relationships);
  }

  const offices = [...sources.get('').values()].filter(({ kind }) => kind === 'officeDocument');
  requireOpc(offices.length === 1 && offices[0].target === MAIN, 'opc-office-document',
    'O relacionamento officeDocument deve apontar para word/document.xml.', '_rels/.rels');
  return sources;
}

function parsePart(bytes, part, budget) {
  try {
    return parseXml(bytes, budget);
  } catch (error) {
    if (error instanceof XmlError) throw new OoxmlError('xml-malformed', error.message, part, error.offset);
    throw error;
  }
}

export function readDocx(bytes) {
  const parts = new Map([...readZip(bytes)].map(([name, content]) => [name.toLowerCase(), { name, content }]));
  const missing = REQUIRED.filter(name => !parts.has(name.toLowerCase()));
  requireOpc(missing.length === 0, 'opc-required-parts', 'Partes obrigatórias ausentes: ' + missing.join(', '));
  for (const [key, { name }] of parts) {
    requireOpc(key === TYPES_KEY || validPartName(name), 'opc-part-name', 'Nome de parte OPC inválido.');
  }

  const budget = { remaining: XML_NODE_LIMIT };
  const types = readTypes(parsePart(parts.get(TYPES_KEY).content, REQUIRED[0], budget), parts);
  const xml = new Map();
  for (const [key, type] of types) {
    if (type.endsWith('+xml') || type.endsWith('/xml') || /\.(?:rels|xml)$/u.test(key)) {
      const { content, name } = parts.get(key);
      xml.set(key, parsePart(content, name, budget));
    }
  }
  return extractWord(xml, readRelationships(xml, types));
}

export async function readDocxFile(file) {
  const handle = await open(file, 'r');
  try {
    const stats = await handle.stat();
    requireOpc(stats.isFile(), 'file-type', 'A entrada deve ser um arquivo regular.');
    const { size } = stats;
    requireOpc(Number.isSafeInteger(size) && size <= ZIP_LIMITS.archive, 'zip-limit', 'Pacote ZIP acima do limite de 64 MiB.');
    const buffer = Buffer.alloc(size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    requireOpc(length === size, 'file-changed', 'O tamanho do arquivo mudou durante a leitura.');
    return readDocx(buffer.subarray(0, size));
  } finally {
    await handle.close();
  }
}
