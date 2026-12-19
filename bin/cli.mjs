#!/usr/bin/env node
import { open, readdir, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { buildDocx } from '../src/docx-builder.mjs';
import { createProfile, PROFILE } from '../src/rules.mjs';
import { validateFile } from '../src/validator.mjs';

const USAGE = [
  'Uso:',
  '  ooxml-juridico-br check <arquivo.docx> [--profile sobrio-br] [--config regras.json] [--json]',
  '  ooxml-juridico-br batch <diretório> [--profile sobrio-br] [--config regras.json] [--json]',
  '  ooxml-juridico-br sample <saida.docx>',
].join('\n');

function parseArgs([command, ...args]) {
  if (!['check', 'batch', 'sample'].includes(command)) throw new Error('Comando esperado: check, batch ou sample.');
  const options = new Map();
  let path;
  let flags = true;
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (flags && token === '--') {
      flags = false;
      continue;
    }
    if (flags && token.startsWith('-')) {
      if (command === 'sample' || !['--profile', '--config', '--json'].includes(token) || options.has(token)) {
        throw new Error('Opção desconhecida, repetida ou incompatível com o comando.');
      }
      const value = token === '--json' ? true : args[++index];
      if (!value || typeof value === 'string' && value.startsWith('-')) throw new Error('Opção sem valor.');
      options.set(token, value);
    } else {
      if (path !== undefined) throw new Error('Informe apenas um caminho.');
      path = token;
    }
  }
  if (!path) throw new Error('Informe o arquivo ou diretório.');
  if (command !== 'batch' && !isDocx(path)) throw new Error('A extensão esperada é .docx.');
  return { command, path, name: options.get('--profile') ?? PROFILE, config: options.get('--config'), json: options.has('--json') };
}

function isDocx(path) {
  return extname(path).toLowerCase() === '.docx';
}

function safeText(value) {
  return value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, '?');
}

function asText(report) {
  const labels = { passed: 'OK', failed: 'ERRO', warning: 'AVISO', skipped: 'PULADA' };
  const lines = [
    (report.approved ? 'APROVADO' : 'REPROVADO') + '  ' + safeText(report.file) +
      '  (' + report.errors + ' erro(s), ' + report.warnings + ' aviso(s))',
  ];
  for (const rule of report.rules) {
    lines.push('  ' + labels[rule.status] + '  ' + rule.id + (rule.count ? ' (' + rule.count + ')' : ''));
    for (const finding of rule.findings) {
      const locations = [finding.part && safeText(finding.part), finding.paragraph && 'parágrafo ' + finding.paragraph,
        finding.section && 'seção ' + finding.section, finding.style && 'estilo ' + finding.style,
        finding.offset !== undefined && 'posição XML ' + finding.offset, finding.property].filter(Boolean);
      const measurement = [
        finding.expected !== undefined ? 'alvo ' + finding.expected : '',
        finding.actual != null ? 'encontrado ' + finding.actual : '',
      ].filter(Boolean).join(', ');
      lines.push('    - ' + finding.message + (locations.length ? ' [' + locations.join(', ') + ']' : '') +
        (measurement ? ' (' + measurement + (finding.unit ? ' ' + finding.unit : '') + ')' : ''));
    }
    if (rule.count > rule.findings.length) lines.push('    - ' + (rule.count - rule.findings.length) + ' ocorrência(s) adicionais.');
  }
  return lines.join('\n');
}

const MAX_CONFIG_BYTES = 1024 * 1024;
const CONFIG_UTF8 = new TextDecoder('utf-8', { fatal: true });

async function readConfigFile(configPath) {
  const handle = await open(configPath, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > MAX_CONFIG_BYTES) {
      throw new Error('Configuração inválida ou acima do limite.');
    }
    const chunks = [];
    let total = 0;
    while (true) {
      const buffer = Buffer.allocUnsafe(65536);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > MAX_CONFIG_BYTES) {
        throw new Error('Configuração acima do limite.');
      }
      chunks.push(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return CONFIG_UTF8.decode(Buffer.concat(chunks, total)).replace(/^\ufeff/u, '');
  } finally {
    await handle.close();
  }
}

async function check(path, profile) {
  return { file: basename(path), ...await validateFile(path, { profile }) };
}

async function run(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0]) ||
      args.length === 2 && ['check', 'batch', 'sample'].includes(args[0]) && ['--help', '-h'].includes(args[1])) {
    console.log(USAGE);
    return 0;
  }
  let options;
  try {
    options = parseArgs(args);
  } catch (error) {
    console.error(error.message + '\n' + USAGE);
    return 2;
  }

  const { command, path, name, config, json } = options;
  if (command === 'sample') {
    try {
      await writeFile(path, buildDocx(), { flag: 'wx' });
    } catch (error) {
      console.error(error.code === 'EEXIST' ? 'A saída já existe.' : 'Não foi possível gravar a amostra.');
      return 2;
    }
    console.log('Amostra criada em ' + safeText(basename(path)) + '.');
    return 0;
  }

  let override;
  if (config) {
    try {
      override = JSON.parse(await readConfigFile(config));
    } catch {
      console.error('Não foi possível ler a configuração JSON.');
      return 2;
    }
  }
  let profile;
  try {
    profile = createProfile(override, name);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (command === 'check') {
    const result = await check(path, profile);
    console.log(json ? JSON.stringify(result, null, 2) : asText(result));
    return result.approved ? 0 : 1;
  }

  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    console.error('Não foi possível ler o diretório.');
    return 2;
  }
  const files = entries.filter(entry => entry.isFile() && isDocx(entry.name)).map(entry => entry.name).sort();
  const reports = [];
  for (const file of files) reports.push(await check(join(path, file), profile));
  const passed = reports.filter(result => result.approved).length;
  const summary = { total: reports.length, passed, failed: reports.length - passed,
    warnings: reports.reduce((total, result) => total + result.warnings, 0) };
  if (json) {
    console.log(JSON.stringify({ profile: name, profileHash: profile.hash, summary, reports }, null, 2));
  } else {
    console.log('STATUS\tERROS\tAVISOS\tARQUIVO');
    for (const result of reports) {
      console.log([result.approved ? 'APROVADO' : 'REPROVADO', result.errors, result.warnings, safeText(result.file)].join('\t'));
    }
    console.log(summary.total + ' arquivo(s), ' + summary.passed + ' aprovado(s), ' + summary.failed + ' reprovado(s).');
  }
  return summary.failed ? 1 : 0;
}

process.exitCode = await run(process.argv.slice(2));
