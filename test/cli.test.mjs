import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildDocx } from '../src/docx-builder.mjs';

const CLI = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));

function cli(...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 15_000 });
  if (result.error) throw result.error;
  return result;
}

function workspace(t) {
  const path = mkdtempSync(join(tmpdir(), 'ooxml-audit-'));
  t.after(() => rmSync(path, { recursive: true }));
  return path;
}

test('sample cria um DOCX aprovável pelo check em JSON', t => {
  const file = join(workspace(t), 'amostra com espaço.docx');
  assert.equal(cli('sample', file).status, 0);
  const result = cli('check', file, '--profile', 'sobrio-br', '--json');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.approved, true);
  assert.equal(report.file, 'amostra com espaço.docx');
  assert.equal(report.rules.length, 7);
  assert.equal(report.errors, 0);
});

test('sample preserva arquivo de destino existente', t => {
  const file = join(workspace(t), 'existente.docx');
  writeFileSync(file, 'original');
  assert.equal(cli('sample', file).status, 2);
  assert.equal(readFileSync(file, 'utf8'), 'original');
});

test('check retorna 1 e enumera achados sem texto de origem', t => {
  const file = join(workspace(t), 'revisar.docx');
  const text = '**trecho fictício**';
  writeFileSync(file, buildDocx({ paragraphs: [text] }));
  const result = cli('check', '--json', file);
  assert.equal(result.status, 1);
  assert.ok(!result.stdout.includes(text));
  const report = JSON.parse(result.stdout);
  assert.equal(report.approved, false);
  assert.equal(report.errors, 1);
  assert.equal(report.rules.find(check => check.id === 'no-markdown-leak').findings[0].paragraph, 1);
});

test('check descreve a localização em formato humano', t => {
  const file = join(workspace(t), 'revisar.docx');
  writeFileSync(file, buildDocx({ marginTwips: 1200 }));
  const result = cli('check', file);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /REPROVADO/u);
  assert.match(result.stdout, /typography-margins/u);
  assert.match(result.stdout, /seção 1, left/u);
  assert.match(result.stdout, /alvo 850, encontrado 1200 twip/u);
});

test('check retorna JSON de falha quando o arquivo não existe', t => {
  const result = cli('check', join(workspace(t), 'ausente.docx'), '--json');
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.rules[0].findings[0].code, 'file-read');
});

test('check carrega configuração JSON com BOM e aprova documentos com aviso', t => {
  const path = workspace(t);
  const file = join(path, 'aviso.docx');
  const config = join(path, 'regras.json');
  writeFileSync(file, buildDocx({ paragraphs: ['TBD'] }));
  writeFileSync(config, '\ufeff' + JSON.stringify({ rules: { 'no-placeholders': 'warn' } }));
  const result = cli('check', file, '--config', config, '--json');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).warnings, 1);
});

test('check retorna 2 por configuração inválida ou desconhecida', t => {
  const path = workspace(t);
  const file = join(path, 'exemplo.docx');
  const config = join(path, 'regras.json');
  writeFileSync(config, '{');
  assert.equal(cli('check', file, '--config', config).status, 2);
  assert.equal(cli('check', file, '--profile', 'desconhecido').status, 2);
  writeFileSync(config, '{"rules":{"no-placeholders":"invalid"}}');
  assert.equal(cli('check', file, '--config', config).status, 2);

  writeFileSync(config, Buffer.from([0xff, 0xfe]));
  assert.equal(cli('check', file, '--config', config).status, 2);

  writeFileSync(config, Buffer.alloc(1024 * 1024 + 64, 0x20));
  assert.equal(cli('check', file, '--config', config).status, 2);
});

test('check distingue opção inválida e ajuda', () => {
  assert.equal(cli('check', 'teste.docx', '--opcao').status, 2);
  assert.equal(cli('check', 'teste.docx', '--json', '--json').status, 2);
  assert.equal(cli('check', 'teste.docx', '--config').status, 2);
  assert.equal(cli('check', 'teste.txt').status, 2);
  assert.equal(cli('--help').status, 0);
});

test('batch JSON ordena arquivos e ignora outras extensões e subpastas', t => {
  const path = workspace(t);
  writeFileSync(join(path, 'z.DOCX'), Buffer.from('sem ZIP'));
  writeFileSync(join(path, 'a.docx'), buildDocx());
  writeFileSync(join(path, 'ignorado.txt'), 'texto');
  mkdirSync(join(path, 'diretorio.docx'));
  writeFileSync(join(path, 'diretorio.docx', 'ignorado.docx'), buildDocx());
  const result = cli('batch', path, '--json');
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.summary, { total: 2, passed: 1, failed: 1, warnings: 0 });
  assert.deepEqual(report.reports.map(item => item.file), ['a.docx', 'z.DOCX']);
  assert.equal(report.reports[1].rules[0].findings[0].code, 'zip-end');
});

test('batch emite tabela e retorna 0 quando todos são aprovados', t => {
  const path = workspace(t);
  writeFileSync(join(path, 'amostra.docx'), buildDocx());
  const result = cli('batch', path);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /STATUS\tERROS\tAVISOS\tARQUIVO/u);
  assert.match(result.stdout, /APROVADO\t0\t0\tamostra\.docx/u);
});

test('batch distingue pasta vazia de pasta inexistente', t => {
  const path = workspace(t);
  const result = cli('batch', path, '--json');
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout).summary, { total: 0, passed: 0, failed: 0, warnings: 0 });
  assert.equal(cli('batch', join(path, 'ausente')).status, 2);
});
