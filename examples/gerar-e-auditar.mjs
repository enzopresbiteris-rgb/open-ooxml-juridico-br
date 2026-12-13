#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { validateDocx } from 'open-ooxml-juridico-br';
import { buildDocx } from 'open-ooxml-juridico-br/builder';

const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extname(output).toLowerCase() !== '.docx' || extra.length) {
  console.error('Uso: node examples/gerar-e-auditar.mjs <entrada.json> <saida.docx>');
  process.exitCode = 2;
} else {
  try {
    const spec = JSON.parse(await readFile(input, 'utf8'));
    const bytes = buildDocx(spec);
    const report = validateDocx(bytes);
    await writeFile(output, bytes, { flag: 'wx' });
    console.log(JSON.stringify({ file: basename(output), ...report }, null, 2));
    process.exitCode = report.approved ? 0 : 1;
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'A saída já existe.' : 'Não foi possível gerar a amostra a partir do JSON.');
    process.exitCode = 2;
  }
}
