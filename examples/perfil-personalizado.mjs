#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { validateDocx } from 'open-ooxml-juridico-br';
import { buildDocx } from 'open-ooxml-juridico-br/builder';
import { createProfile } from 'open-ooxml-juridico-br/profile';

const spec = JSON.parse(await readFile(new URL('./entrada-sintetica.json', import.meta.url), 'utf8'));
const override = JSON.parse(await readFile(new URL('./perfil-aviso.json', import.meta.url), 'utf8'));
const profile = createProfile(override);
const report = validateDocx(buildDocx(spec), { profile });

console.log(JSON.stringify(report, null, 2));
process.exitCode = report.approved ? 0 : 1;
