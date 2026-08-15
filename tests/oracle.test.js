import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { oracleStrength } from '../src/core/oracle.js';
import { runCheck } from '../src/core/checks.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-oracle-'));

async function writeValidProject(root) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem runtime.\n');
}

async function writeCommands(root, commands) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'commands.json'), JSON.stringify({ commands }));
}

async function writeQuality(root, rules) {
  await mkdir(path.join(root, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'policies', 'quality.yml'), `schema_version: 1.0\nrules:\n${rules}`);
}

test('projeto vazio: oráculo tem força zero e lista tudo como faltante', async () => {
  const root = await dir();
  const result = await oracleStrength(root);
  assert.equal(result.score, 0);
  assert.equal(result.missing.length, result.items.length);
  assert.ok(result.items.length >= 5, 'oráculo deve avaliar ao menos 5 verificações');
});

test('oráculo completo: catálogo + coverage gate ligado dão score 100', async () => {
  const root = await dir();
  await writeCommands(root, {
    check: { command: 'make check' },
    coverage: { command: 'make coverage' },
    e2e: { command: 'make e2e' },
    audit: { command: 'npm audit' }
  });
  await writeQuality(root, '  min_coverage:\n    enabled: true\n    minimum: 80\n');
  const result = await oracleStrength(root);
  assert.equal(result.score, 100);
  assert.equal(result.missing.length, 0);
});

test('força parcial: só comando check presente pontua acima de zero e abaixo de 100', async () => {
  const root = await dir();
  await writeCommands(root, { check: { command: 'make check' } });
  const result = await oracleStrength(root);
  assert.ok(result.score > 0 && result.score < 100, `score parcial esperado, veio ${result.score}`);
  const check = result.items.find((item) => /check/i.test(item.name));
  assert.equal(check.ok, true);
});

test('runCheck expõe capability:oracle como warning sem derrubar o check', async () => {
  const root = await dir();
  await writeValidProject(root);
  const result = await runCheck(root, { skipProjectCommands: true });
  const oracle = result.checks.find((item) => item.name === 'capability:oracle');
  assert.ok(oracle, 'faltou capability:oracle no runCheck');
  assert.equal(oracle.status, 'warning');
  assert.equal(typeof oracle.score, 'number');
  assert.equal(result.status, 'passed');
});
