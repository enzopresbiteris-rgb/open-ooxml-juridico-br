import { deflateRawSync, inflateRawSync } from 'node:zlib';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const DESCRIPTOR = 0x08074b50;
const UTF8 = 0x800;
const STREAMED = 8;
const MiB = 1024 * 1024;
export const ZIP_LIMITS = Object.freeze({ archive: 64 * MiB, entry: 32 * MiB, total: 128 * MiB, entries: 4096 });
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) {
    byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0);
  }
  return byte;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

export class ZipError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ZipError';
    this.code = code;
  }
}

function requireZip(condition, code, message) {
  if (!condition) throw new ZipError(code, message);
}

function readName(bytes, flags) {
  let name;
  try {
    if (!(flags & UTF8) && bytes.some(byte => byte > 127)) throw new Error();
    name = utf8.decode(bytes);
  } catch {
    throw new ZipError('zip-name', 'Nome de entrada ZIP com codificação incompatível.');
  }
  const segments = name.replace(/\/$/u, '').split('/');
  requireZip(!/[\\:\x00-\x1f\x7f]/u.test(name) && segments.every(segment => segment && segment !== '.' && segment !== '..'),
    'zip-name', 'Nome de entrada ZIP inválido.');
  return name;
}

function findEnd(bytes) {
  const start = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= start; offset--) {
    if (bytes.readUInt32LE(offset) === END && offset + 22 + bytes.readUInt16LE(offset + 20) === bytes.length) {
      return offset;
    }
  }
  throw new ZipError('zip-end', 'Registro final do diretório central ZIP ausente ou truncado.');
}

function checkExtra(bytes, start, length) {
  const end = start + length;
  while (start < end) {
    requireZip(start + 4 <= end, 'zip-extra', 'Campo extra ZIP truncado.');
    requireZip(bytes.readUInt16LE(start) !== 1, 'zip-unsupported', 'ZIP64 fora do escopo.');
    start += 4 + bytes.readUInt16LE(start + 2);
  }
  requireZip(start === end, 'zip-extra', 'Comprimento de campo extra ZIP inválido.');
}

function readLocal(bytes, entry, centralStart) {
  const { offset, flags, method, crc, compressed, size, nameBytes } = entry;
  requireZip(offset + 30 <= centralStart && bytes.readUInt32LE(offset) === LOCAL,
    'zip-local', 'Cabeçalho local ZIP inválido.');
  const localFlags = bytes.readUInt16LE(offset + 6);
  const nameLength = bytes.readUInt16LE(offset + 26);
  const extraLength = bytes.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + compressed;
  requireZip(localFlags === flags && bytes.readUInt16LE(offset + 8) === method && dataEnd <= centralStart &&
    bytes.subarray(offset + 30, offset + 30 + nameLength).equals(nameBytes),
  'zip-local', 'Cabeçalho local ZIP diverge do diretório central.');
  checkExtra(bytes, offset + 30 + nameLength, extraLength);

  const streamed = Boolean(flags & STREAMED);
  const localFields = [bytes.readUInt32LE(offset + 14), bytes.readUInt32LE(offset + 18), bytes.readUInt32LE(offset + 22)];
  requireZip([crc, compressed, size].every((value, index) => localFields[index] === value || (streamed && localFields[index] === 0)),
    'zip-local', 'CRC32 ou tamanhos do cabeçalho local divergem do diretório central.');

  let end = dataEnd;
  if (streamed) {
    const matches = (start) => start + 12 <= centralStart && bytes.readUInt32LE(start) === crc &&
      bytes.readUInt32LE(start + 4) === compressed && bytes.readUInt32LE(start + 8) === size;
    if (dataEnd + 16 <= centralStart && bytes.readUInt32LE(dataEnd) === DESCRIPTOR && matches(dataEnd + 4)) {
      end += 16;
    } else {
      requireZip(matches(dataEnd), 'zip-descriptor', 'Descritor de dados ZIP inválido.');
      end += 12;
    }
  }
  return { ...entry, dataStart, dataEnd, end };
}

export function readZip(bytes) {
  requireZip(Buffer.isBuffer(bytes), 'zip-input', 'A entrada ZIP deve ser um Buffer.');
  requireZip(bytes.length <= ZIP_LIMITS.archive, 'zip-limit', 'Pacote ZIP acima do limite de 64 MiB.');
  const end = findEnd(bytes);
  const count = bytes.readUInt16LE(end + 10);
  const centralSize = bytes.readUInt32LE(end + 12);
  const centralStart = bytes.readUInt32LE(end + 16);
  requireZip(bytes.readUInt32LE(end + 4) === 0 && bytes.readUInt16LE(end + 8) === count &&
    count !== 0xffff && centralSize !== 0xffffffff && centralStart !== 0xffffffff,
  'zip-unsupported', 'ZIP64 ou ZIP multidisco fora do escopo.');
  requireZip(count <= ZIP_LIMITS.entries, 'zip-limit', 'Pacote ZIP com entradas demais.');
  requireZip(centralStart + centralSize === end, 'zip-central', 'Limites do diretório central ZIP inválidos.');

  const names = new Set();
  const entries = [];
  let total = 0;
  let cursor = centralStart;
  for (let index = 0; index < count; index++) {
    requireZip(cursor + 46 <= end && bytes.readUInt32LE(cursor) === CENTRAL,
      'zip-central', 'Entrada do diretório central ZIP inválida.');
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const crc = bytes.readUInt32LE(cursor + 16);
    const compressed = bytes.readUInt32LE(cursor + 20);
    const size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const offset = bytes.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    requireZip(next <= end, 'zip-central', 'Entrada do diretório central ZIP truncada.');
    requireZip((method === 0 || method === 8) && !(flags & ~(UTF8 | STREAMED | (method === 8 ? 6 : 0))) &&
      bytes.readUInt16LE(cursor + 34) === 0 && ![compressed, size, offset].includes(0xffffffff),
    'zip-unsupported', 'Método, criptografia, volume ou extensão ZIP incompatível.');
    checkExtra(bytes, nameStart + nameLength, extraLength);
    const nameBytes = bytes.subarray(nameStart, nameStart + nameLength);
    const name = readName(nameBytes, flags);
    const key = name.replace(/\/$/u, '').toLowerCase();
    requireZip(!names.has(key), 'zip-duplicate', 'Nome de entrada ZIP duplicado.');
    names.add(key);
    total += size;
    requireZip(size <= ZIP_LIMITS.entry && total <= ZIP_LIMITS.total, 'zip-limit', 'Tamanho descompactado acima do limite.');
    requireZip(!name.endsWith('/') || size === 0, 'zip-name', 'Entrada de diretório ZIP contém dados.');
    entries.push(readLocal(bytes, { name, nameBytes, flags, method, crc, compressed, size, offset }, centralStart));
    cursor = next;
  }
  requireZip(cursor === end, 'zip-central', 'Contagem do diretório central ZIP incorreta.');

  let previousEnd = 0;
  for (const entry of entries.toSorted((a, b) => a.offset - b.offset)) {
    requireZip(entry.offset >= previousEnd, 'zip-overlap', 'Entradas ZIP sobrepostas.');
    requireZip(entry.offset === previousEnd, 'zip-gap', 'Dados fora das entradas declaradas no diretório central.');
    previousEnd = entry.end;
  }
  requireZip(previousEnd === centralStart, 'zip-gap', 'Dados fora das entradas declaradas no diretório central.');

  const parts = new Map();
  for (const { name, method, crc, size, compressed, dataStart, dataEnd } of entries) {
    let content = bytes.subarray(dataStart, dataEnd);
    if (method === 8) {
      let inflated;
      try {
        inflated = inflateRawSync(content, { maxOutputLength: Math.max(1, size), info: true });
      } catch {
        throw new ZipError('zip-deflate', 'Fluxo Deflate inválido ou maior que o tamanho declarado.');
      }
      requireZip(inflated.engine.bytesWritten === compressed, 'zip-deflate', 'Dados extras após o fluxo Deflate.');
      content = inflated.buffer;
    }
    requireZip(content.length === size, 'zip-size', 'Tamanho descompactado diverge do diretório central.');
    requireZip(crc32(content) === crc, 'zip-crc', 'CRC32 do conteúdo diverge do diretório central.');
    if (!name.endsWith('/')) parts.set(name, content);
  }
  return parts;
}

export function writeZip(parts, { compression = 'deflate' } = {}) {
  if (compression !== 'store' && compression !== 'deflate') throw new TypeError('Compressão esperada: store ou deflate.');
  const method = compression === 'store' ? 0 : 8;
  const local = [];
  const central = [];
  let offset = 0;
  let centralSize = 0;
  let total = 0;
  requireZip(parts.size <= ZIP_LIMITS.entries, 'zip-limit', 'Pacote ZIP com entradas demais.');

  for (const [name, value] of parts) {
    const nameBytes = Buffer.from(name);
    readName(nameBytes, UTF8);
    const plain = Buffer.from(value);
    total += plain.length;
    requireZip(nameBytes.length <= 0xffff && plain.length <= ZIP_LIMITS.entry && total <= ZIP_LIMITS.total,
      'zip-limit', 'Entrada ZIP acima do limite.');
    const payload = method === 8 ? deflateRawSync(plain) : plain;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(0x21, 12); // DOS date: 1980-01-01.
    header.writeUInt32LE(crc32(plain), 14);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(plain.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL);
    record.writeUInt16LE(20, 4);
    header.copy(record, 6, 4, 30);
    record.writeUInt32LE(offset, 42);
    local.push(header, nameBytes, payload);
    central.push(record, nameBytes);
    offset += header.length + nameBytes.length + payload.length;
    centralSize += record.length + nameBytes.length;
    requireZip(offset + centralSize + 22 <= ZIP_LIMITS.archive, 'zip-limit', 'Pacote ZIP acima do limite de 64 MiB.');
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(END);
  end.writeUInt16LE(parts.size, 8);
  end.writeUInt16LE(parts.size, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
