import { readDocx, readDocxFile } from './ooxml-reader.mjs';
import { OoxmlError } from './errors.mjs';
import { ZipError } from './zip.mjs';
import { createProfile, runRules } from './rules.mjs';

export const STRUCTURE = 'ooxml-structure';

function report(model, profile, error) {
  const structure = { id: STRUCTURE, status: 'passed', count: 0, findings: [] };
  if (error) {
    structure.status = 'failed';
    structure.count = 1;
    const known = error instanceof OoxmlError || error instanceof ZipError;
    structure.findings.push(known
      ? { code: error.code, message: error.message, part: error.part, offset: error.offset }
      : { code: 'file-read', message: 'O arquivo não pôde ser lido.' });
  }
  const checks = model ? runRules(model, profile) : Object.keys(profile.levels).map(id => ({
    id, status: 'skipped', count: 0, findings: [],
  }));
  const rules = [structure, ...checks];
  const errors = rules.reduce((total, rule) => total + (rule.status === 'failed' ? rule.count : 0), 0);
  const warnings = rules.reduce((total, rule) => total + (rule.status === 'warning' ? rule.count : 0), 0);
  return {
    approved: errors === 0,
    profile: profile.name,
    profileHash: profile.hash,
    conformance: model?.conformance ?? null,
    errors,
    warnings,
    rules,
  };
}

export function validateDocx(bytes, { profile = createProfile() } = {}) {
  let model;
  try {
    model = readDocx(bytes);
  } catch (error) {
    if (!(error instanceof OoxmlError || error instanceof ZipError)) throw error;
    return report(null, profile, error);
  }
  return report(model, profile);
}

export async function validateFile(file, { profile = createProfile() } = {}) {
  let model;
  try {
    model = await readDocxFile(file);
  } catch (error) {
    if (!(error instanceof OoxmlError || error instanceof ZipError || typeof error.code === 'string' && error.syscall)) throw error;
    return report(null, profile, error);
  }
  return report(model, profile);
}
