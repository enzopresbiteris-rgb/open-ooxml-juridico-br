#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { buildDocx } from '../src/docx-builder.mjs';
import { readDocx } from '../src/ooxml-reader.mjs';
import { createProfile } from '../src/rules.mjs';
import { validateDocx } from '../src/validator.mjs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function parseArgs(argv) {
  let iterations = 200;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--iterations') {
      const raw = argv[i + 1] ?? '';
      if (!/^\d+$/u.test(raw)) {
        throw new RangeError('--iterations deve ser um inteiro decimal entre 5 e 20000.');
      }
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 5 || parsed > 20_000) {
        throw new RangeError('--iterations deve ser um inteiro entre 5 e 20000.');
      }
      iterations = parsed;
      i += 1;
    } else {
      throw new RangeError(`Argumento nao reconhecido: ${arg}`);
    }
  }
  return { iterations, json };
}

function percentile(sorted, p) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function benchSync(name, fn, iterations, warmup = 10) {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples = new Array(iterations);
  const t0 = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    fn();
    samples[i] = performance.now() - start;
  }
  const totalMs = performance.now() - t0;
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const opsPerSec = totalMs > 0 ? (sorted.length / totalMs) * 1000 : 0;
  return {
    name,
    iterations: sorted.length,
    totalMs: round(totalMs, 3),
    opsPerSec: Math.round(opsPerSec),
    meanMs: round(sum / sorted.length, 4),
    p50Ms: round(percentile(sorted, 50), 4),
    p95Ms: round(percentile(sorted, 95), 4),
    p99Ms: round(percentile(sorted, 99), 4),
  };
}

function makeParagraphs(count, withIssues = false) {
  const out = [];
  for (let i = 1; i <= count; i += 1) {
    if (withIssues && i === 3) {
      out.push('Confira a referencia [Documento](https://example.invalid/guia) antes do protocolo.');
    } else if (withIssues && i === 6) {
      out.push('Campo pendente [INSERIR DADO] para revisao final da peca.');
    } else {
      out.push(`Paragrafo sintetico numero ${i} redigido em Arial 12 pt com margem padrao de 850 twips nos quatro lados.`);
    }
  }
  return out;
}

function main() {
  const { iterations, json } = parseArgs(process.argv.slice(2));
  const profile = createProfile();
  const mediumParagraphs = makeParagraphs(20, false);
  const mediumStoreDocx = buildDocx({ paragraphs: mediumParagraphs, compression: 'store' });
  const mediumDeflateDocx = buildDocx({ paragraphs: mediumParagraphs, compression: 'deflate' });
  const issueDocx = buildDocx({
    paragraphs: makeParagraphs(20, true),
    marginTwips: { left: 900 },
    compression: 'deflate',
  });
  const largeDocx = buildDocx({ paragraphs: makeParagraphs(200, false), compression: 'deflate' });
  const largeIterations = Math.max(5, Math.floor(iterations / 4));

  const results = [
    benchSync('buildDocx_20p_deflate', () => buildDocx({ paragraphs: mediumParagraphs, compression: 'deflate' }), iterations),
    benchSync('readDocx_20p_deflate', () => readDocx(mediumDeflateDocx), iterations),
    benchSync('validateDocx_20p_store_approved', () => validateDocx(mediumStoreDocx, { profile }), iterations),
    benchSync('validateDocx_20p_deflate_approved', () => validateDocx(mediumDeflateDocx, { profile }), iterations),
    benchSync('validateDocx_20p_deflate_findings', () => validateDocx(issueDocx, { profile }), iterations),
    benchSync('validateDocx_200p_deflate_approved', () => validateDocx(largeDocx, { profile }), largeIterations),
  ];

  const cpus = os.cpus();
  const report = {
    package: manifest.name,
    version: manifest.version,
    fixturesBytes: {
      mediumStore: mediumStoreDocx.length,
      mediumDeflate: mediumDeflateDocx.length,
      issueDeflate: issueDocx.length,
      largeDeflate: largeDocx.length,
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuModel: cpus[0]?.model?.trim() || 'unknown',
      cpuCores: cpus.length,
      memoryGiB: Math.round(os.totalmem() / (1024 ** 3)),
    },
    results,
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`${report.package}@${report.version} | Node ${report.environment.node} | ${report.environment.platform}/${report.environment.arch}`);
  console.log('| Operacao | Iteracoes | Ops/s | Media (ms) | p50 (ms) | p95 (ms) | p99 (ms) |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of results) {
    console.log(
      `| ${row.name} | ${row.iterations} | ${row.opsPerSec} | ${row.meanMs} | ${row.p50Ms} | ${row.p95Ms} | ${row.p99Ms} |`,
    );
  }
}

main();
