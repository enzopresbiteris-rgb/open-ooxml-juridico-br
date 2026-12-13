import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildDocx } from 'open-ooxml-juridico-br/builder';

const example = name => fileURLToPath(new URL('../examples/' + name, import.meta.url));
const fixture = name => JSON.parse(readFileSync(example(name), 'utf8'));

function run(name, ...args) {
  const result = spawnSync(process.execPath, [example(name), ...args], { encoding: 'utf8', timeout: 15_000 });
  if (result.error) throw result.error;
  return result;
}

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ooxml-example-'));
  t.after(() => rmSync(directory, { recursive: true }));
  return directory;
}

test('exemplo gera DOCX real e reproduz o relatório publicado', t => {
  const output = join(workspace(t), 'amostra-sintetica.docx');
  const input = example('entrada-sintetica.json');
  const result = run('gerar-e-auditar.mjs', input, output);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), fixture('saida-sintetica.json'));

  const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
  const checked = spawnSync(process.execPath, [cli, 'check', output, '--json'], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(checked.status, 1);
  assert.equal(checked.stderr, '');
  assert.deepEqual(JSON.parse(checked.stdout), fixture('saida-sintetica.json'));

  const bytes = readFileSync(output);
  assert.equal(run('gerar-e-auditar.mjs', input, output).status, 2);
  assert.deepEqual(readFileSync(output), bytes);
});

test('exemplo de perfil personalizado rebaixa o link a aviso e ajusta a margem', () => {
  const result = run('perfil-personalizado.mjs');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.approved, true);
  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 1);
  assert.equal(report.rules.find(rule => rule.id === 'no-markdown-leak').status, 'warning');
  assert.equal(report.rules.find(rule => rule.id === 'typography-margins').status, 'passed');
});

test('exemplo em lote audita a pasta, aplica perfil opcional e propaga códigos de saída', t => {
  const directory = workspace(t);
  writeFileSync(join(directory, '01-margem-ajustada.docx'), buildDocx({ marginTwips: { left: 890 } }));
  writeFileSync(join(directory, '02-revisar.DOCX'), buildDocx(fixture('entrada-sintetica.json')));
  writeFileSync(join(directory, 'ignorar.txt'), 'Arquivo sintético.');

  const result = run('auditar-lote.mjs', directory);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  const audit = JSON.parse(result.stdout);
  assert.deepEqual(audit.summary, { total: 2, passed: 0, failed: 2, warnings: 0 });
  assert.deepEqual(audit.reports.map(report => report.file), ['01-margem-ajustada.docx', '02-revisar.DOCX']);

  const custom = run('auditar-lote.mjs', directory, example('perfil-aviso.json'));
  assert.equal(custom.status, 0);
  assert.equal(custom.stderr, '');
  assert.deepEqual(JSON.parse(custom.stdout).summary, { total: 2, passed: 2, failed: 0, warnings: 1 });
});
