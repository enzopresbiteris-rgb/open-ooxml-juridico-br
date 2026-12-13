import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

function runPython(scriptPath) {
  const candidates = process.platform === 'win32'
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];

  for (const [cmd, prefix] of candidates) {
    const probe = spawnSync(cmd, [...prefix, '--version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
    if (probe.error || probe.status !== 0) continue;
    return execFileSync(cmd, [...prefix, scriptPath], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  }
  return null;
}

test('benchmark executa em modo rapido JSON e mede criacao, leitura e auditoria OOXML', () => {
  const script = fileURLToPath(new URL('../scripts/bench.mjs', import.meta.url));
  const out = JSON.parse(execFileSync(process.execPath, [script, '--iterations', '10', '--json'], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  }));

  assert.equal(out.package, manifest.name);
  assert.equal(out.version, manifest.version);
  assert.equal(out.results.length, 6);
  for (const row of out.results) {
    assert.ok(row.iterations >= 5);
    assert.ok(row.opsPerSec > 0);
    assert.ok(row.p50Ms >= 0);
    assert.ok(row.p95Ms >= row.p50Ms);
    assert.ok(row.p99Ms >= row.p95Ms);
  }
});

test('exemplo auditar_cli.py gera e audita DOCX sintetico via CLI Node.js', () => {
  const script = fileURLToPath(new URL('../examples/auditar_cli.py', import.meta.url));
  const raw = runPython(script);
  assert.ok(raw !== null, 'Python 3 deve estar disponivel para validar examples/auditar_cli.py.');
  const summary = JSON.parse(raw);
  assert.equal(summary.approved, true);
  assert.equal(summary.profile, 'sobrio-br');
  assert.equal(summary.errors, 0);
  assert.equal(summary.warnings, 0);
  assert.equal(summary.rulesChecked, 7);
});

test('artefatos obrigatorios de lancamento v2.0.0 existem e estao sincronizados', () => {
  const required = [
    '.github/workflows/ci.yml',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'docs/BENCHMARKS.md',
    'scripts/bench.mjs',
    'examples/auditar_cli.py',
  ];
  for (const rel of required) {
    assert.equal(existsSync(new URL(rel, root)), true, `Arquivo ausente: ${rel}`);
  }
  assert.equal(manifest.version, '2.0.0');
  assert.equal(manifest.scripts.bench, 'node scripts/bench.mjs');
  const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8');
  assert.match(changelog, /^## 2\.0\.0\b/m);
  const benchmarks = readFileSync(new URL('docs/BENCHMARKS.md', root), 'utf8');
  assert.match(benchmarks, /validateDocx_200p_deflate_approved/);
  const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  assert.match(ci, /python:/);
  assert.match(ci, /npm run bench/);
});
