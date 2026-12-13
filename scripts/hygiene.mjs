import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const longDashes = [0x2013, 0x2014].map((code) => String.fromCodePoint(code));
const curlyQuotes = [0x2018, 0x2019, 0x201c, 0x201d].map((code) => String.fromCodePoint(code));
const contact = 'enzopresbiteris@adv.oabsp.org.br';
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_PRIVATE_TERMS_BYTES = 256 * 1024;
const policies = [
  ['caminho absoluto local', /(?:^|[^\w])(?:[a-z]:(?:\\+|\/+)|\\\\[a-z])(?=[a-z.$~])|(?:^|[\s"'(])(?:\/home\/|\/Users\/|\/mnt\/[a-z]\/)/im],
  ['menção editorial vedada', /\bselo[ ][o]ab\b/i],
  ['arquivo local sensível', /(?:^|\/)(?:[.]env(?:[.][^/]*)?|[^/]+[.](?:db|sqlite3?|pem|pfx|kdbx))$/i],
  ['CPF ou CNPJ formatado', /(?<!\d)(?:\d{3}[.]\d{3}[.]\d{3}-\d{2}|\d{2}[.]\d{3}[.]\d{3}\/\d{4}-\d{2})(?!\d)/],
  ['telefone brasileiro formatado', /(?:\+55[ .-]?)?\(\d{2}\)[ .-]*\d{4,5}[ .-]\d{4}\b/],
  ['indicador de chave privada', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['token de provedor', /\b(?:github_pat_[\w]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{16,}|npm_[\w]{25,})\b/],
  ['credencial em URL', /\b[a-z][\w+.-]*:\/\/[^/@\s]+:[^/@\s]+@/i],
];

const lawsuitPattern = /(?<!\d)(?:\d{7}-\d{2}[.]\d{4}[.]\d[.]\d{2}[.]\d{4}|\d{20})(?!\d)/g;
const emailPattern = /[a-z\d][a-z\d._%+-]*@[a-z\d-]+(?:[.][a-z\d-]+)*[.][a-z]{2,63}\b/gi;

function escapeRegExpLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function loadPrivateTermsPolicies(filePath = process.env.PUBLICATION_PRIVATE_TERMS_FILE) {
  if (filePath === undefined) return [];
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('PUBLICATION_PRIVATE_TERMS_FILE configurado com caminho vazio ou inválido.');
  }
  const abs = resolve(filePath.trim());
  let raw;
  try {
    const st = lstatSync(abs);
    if (!st.isFile()) {
      throw new Error('PUBLICATION_PRIVATE_TERMS_FILE não aponta para um arquivo regular.');
    }
    if (st.size > MAX_PRIVATE_TERMS_BYTES) {
      throw new Error(`PUBLICATION_PRIVATE_TERMS_FILE excede o limite de ${MAX_PRIVATE_TERMS_BYTES} bytes.`);
    }
    raw = decoder.decode(readFileSync(abs));
  } catch (err) {
    throw new Error(`Falha ao carregar PUBLICATION_PRIVATE_TERMS_FILE: ${err?.message || 'arquivo inacessível.'}`);
  }
  const extra = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let pattern;
    if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
      const lastSlash = trimmed.lastIndexOf('/');
      const body = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1);
      if (!body || !/^[iu]*$/.test(flags)) {
        throw new Error(`Expressão regular inválida em PUBLICATION_PRIVATE_TERMS_FILE (linha ${i + 1}).`);
      }
      try {
        pattern = new RegExp(body, flags || 'i');
      } catch {
        throw new Error(`Expressão regular inválida em PUBLICATION_PRIVATE_TERMS_FILE (linha ${i + 1}).`);
      }
    } else {
      pattern = new RegExp(escapeRegExpLiteral(trimmed), 'i');
    }
    extra.push(['termo privado configurado', pattern]);
  }
  if (extra.length === 0) {
    throw new Error('PUBLICATION_PRIVATE_TERMS_FILE configurado, mas sem nenhum termo ativo.');
  }
  return extra;
}

function decodeEntities(source) {
  return source.replace(/&#(?:(x)([\da-f]+)|(\d+));/gi, (match, hex, value, decimal) => {
    const code = hex ? parseInt(value, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

export function scanPublicationText(source, path, options = {}) {
  const findings = new Set();
  const isTest = path.startsWith('test/');
  const entitiesDecoded = decodeEntities(source);
  const decoded = entitiesDecoded.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

  if (longDashes.some((character) => source.includes(character))) {
    findings.add('travessão Unicode literal');
  }
  if (curlyQuotes.some((character) => source.includes(character))) {
    findings.add('aspas curvas tipográficas literais');
  }
  if (!isTest && (
    /\\u(?:201[34]|\{0*201[34]\})/i.test(source)
    || /&(?:mdash|ndash);/i.test(source)
    || longDashes.some((character) => decoded.includes(character))
  )) {
    findings.add('travessão Unicode representado fora de teste');
  }
  if (!isTest && (
    /\\u(?:201[89cd]|\{0*201[89cd]\})/i.test(source)
    || /&(?:lsquo|rsquo|ldquo|rdquo);/i.test(source)
    || curlyQuotes.some((character) => decoded.includes(character))
  )) {
    findings.add('aspas curvas representadas fora de teste');
  }

  const activePolicies = [
    ...policies,
    ...(options.privatePolicies ?? loadPrivateTermsPolicies(options.privateTermsFile)),
  ];
  for (const [label, pattern] of activePolicies) {
    if (pattern.test(path) || pattern.test(decoded)) findings.add(label);
  }
  for (const match of decoded.matchAll(emailPattern)) {
    const email = match[0].toLowerCase();
    if (email !== contact && !email.endsWith('.example') && !email.endsWith('.invalid')) {
      findings.add('endereço de e-mail fora dos contatos aprovados');
    }
  }
  for (const _match of decoded.matchAll(lawsuitPattern)) {
    findings.add('numeração processual fora das amostras sintéticas');
  }
  return [...findings];
}

function auditTree(argv = process.argv.slice(2)) {
  const requirePrivate = argv.includes('--require-private-terms');
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  });
  const paths = new Set(output.split('\0').filter(Boolean));
  let privatePolicies;
  try {
    privatePolicies = loadPrivateTermsPolicies();
    if (requirePrivate && privatePolicies.length === 0) {
      throw new Error('Modo --require-private-terms exige PUBLICATION_PRIVATE_TERMS_FILE configurado.');
    }
  } catch (err) {
    console.error(err?.message || 'Falha ao carregar lista de termos privados.');
    process.exitCode = 1;
    return;
  }
  let errors = 0;
  for (const path of paths) {
    const absolute = resolve(root, path);
    let findings;
    try {
      if (!lstatSync(absolute).isFile()) throw new Error();
      findings = scanPublicationText(decoder.decode(readFileSync(absolute)), path, { privatePolicies });
    } catch {
      findings = ['arquivo ilegível, não regular ou fora de UTF-8'];
    }
    for (const finding of findings) {
      console.error('%s: %s', path, finding);
      errors += 1;
    }
  }
  console.log(`Higiene da publicação: ${paths.size} arquivos, ${privatePolicies.length} política(s) privada(s), ${errors} ocorrências.`);
  process.exitCode = errors > 0 ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) auditTree();
