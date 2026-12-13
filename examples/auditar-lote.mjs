#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [directory, config, ...extra] = process.argv.slice(2);
if (!directory || extra.length) {
  console.error('Uso: node examples/auditar-lote.mjs <diretório> [regras.json]');
  process.exitCode = 2;
} else {
  const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
  const options = config ? ['--config', config] : [];
  const result = spawnSync(process.execPath, [cli, 'batch', '--json', ...options, '--', directory], { stdio: 'inherit' });
  if (result.error || result.signal) console.error('A execução da auditoria em lote foi interrompida.');
  process.exitCode = result.status ?? 2;
}
