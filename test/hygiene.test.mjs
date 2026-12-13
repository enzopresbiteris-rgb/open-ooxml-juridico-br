import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanPublicationText } from '../scripts/hygiene.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const excluded = new Set(['.git', 'node_modules', 'coverage']);

function* files(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && excluded.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile() && !/\.(?:docx|tgz|log)$/iu.test(entry.name)) yield path;
  }
}

test('higiene: fontes e documentação sem U+2013, U+2014 ou aspas curvas literais', () => {
  for (const path of files(root)) {
    const content = readFileSync(path, 'utf8');
    assert.equal(/[\u2013\u2014]/u.test(content), false, relative(root, path));
    assert.equal(/[\u2018\u2019\u201c\u201d]/u.test(content), false, relative(root, path));
  }
});

test('higiene: escapes de travessões e aspas curvas aparecem somente nos testes', () => {
  const pattern = /\\u(?:201[3489cd]|\{0*201[3489cd]\})/iu;
  for (const path of files(root)) {
    if (relative(root, path).split(/[\\/]/u)[0] === 'test') continue;
    assert.equal(pattern.test(readFileSync(path, 'utf8')), false, relative(root, path));
  }
});

test('higiene: scanPublicationText detecta aspas curvas e falha fechado com lista privada inválida', (t) => {
  for (const cp of [0x2018, 0x2019, 0x201c, 0x201d]) {
    assert.ok(scanPublicationText('A ' + String.fromCodePoint(cp) + ' B', 'README.md').includes('aspas curvas tipográficas literais'));
  }
  assert.ok(scanPublicationText('\\' + 'u201c', 'src/word.mjs').includes('aspas curvas representadas fora de teste'));
  assert.ok(scanPublicationText('&ldquo;texto&rdquo;', 'README.md').includes('aspas curvas representadas fora de teste'));

  const dir = mkdtempSync(join(tmpdir(), 'ooxml-hygiene-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(root, 'scripts', 'hygiene.mjs');
  const missing = spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, PUBLICATION_PRIVATE_TERMS_FILE: join(dir, 'ausente.txt') },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(missing.status, 1);

  const reqWithoutEnv = spawnSync(process.execPath, [script, '--require-private-terms'], {
    cwd: root,
    env: { ...process.env, PUBLICATION_PRIVATE_TERMS_FILE: '' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(reqWithoutEnv.status, 1);

  const okFile = join(dir, 'terms.txt');
  writeFileSync(okFile, ['termo', 'privado', 'sintetico', 'ausente'].join('-') + '\n', 'utf8');
  const okRun = spawnSync(process.execPath, [script, '--require-private-terms'], {
    cwd: root,
    env: { ...process.env, PUBLICATION_PRIVATE_TERMS_FILE: okFile },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);
  assert.match(okRun.stdout, /1 política\(s\) privada\(s\)/u);
});

test('higiene: expressão de publicidade vedada ausente da árvore', () => {
  for (const path of files(root)) {
    assert.equal(/selo[ ]oab/iu.test(readFileSync(path, 'utf8')), false, relative(root, path));
  }
});

test('higiene: sem caminhos locais, portas, credenciais ou identificadores pessoais comuns', () => {
  const checks = [
    ['caminho local', /(?:^|[\s"'(])[A-Z]:[\\/]|\/(?:Users|home)\/[^/\s]+/imu],
    ['endereço local ou porta', /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/\s]|$)|https?:\/\/[^\s/]+:\d{2,5}\b/imu],
    ['chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/u],
    ['token ou chave', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9_-]{20,})\b/u],
    ['credencial em URL', /\bhttps?:\/\/[a-z0-9._-]+:[^@\s/]+@/iu],
    ['e-mail particular', /\b(?!enzopresbiteris@adv\.oabsp\.org\.br\b)[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}\b/iu],
    ['CPF', /(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/u],
    ['processo CNJ', /(?<!\d)\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}(?!\d)/u],
    ['registro profissional particular', /\bOAB\s*[/.-]\s*[A-Z]{2}\s*(?:n[ºo.]?\s*)?(?!511\.579\b)\d[\d.]{3,}/iu],
  ];
  for (const path of files(root)) {
    const value = readFileSync(path, 'utf8');
    for (const [label, pattern] of checks) {
      assert.equal(pattern.test(value), false, relative(root, path) + ' contém ' + label);
    }
  }
});

test('higiene: parser de Markdown fixado no manifesto e no lockfile', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.dependencies), ['micromark']);
  assert.equal(manifest.dependencies.micromark, lock.packages['node_modules/micromark'].version);
  assert.deepEqual(manifest.dependencies, lock.packages[''].dependencies);
  for (const key of ['devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(Object.keys(manifest[key] ?? {}), []);
  }
});
