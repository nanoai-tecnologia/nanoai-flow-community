import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const bin = path.join(repo, 'bin', 'nanoctl.js');
const dir = () => mkdtemp(path.join(tmpdir(), 'nano-contracts-'));

function run(args, cwd) {
  return new Promise((resolve) => {
    // trace is a Professional offering; runs the bin as the Professional edition
    // to test the CLI.
    const child = spawn(process.execPath, [bin, ...args], { cwd, env: { ...process.env, NANOAI_EDITION: 'professional' } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function schema(name) {
  return JSON.parse(await readFile(path.join(repo, 'schemas', name), 'utf8'));
}

test('schemas publicados exigem schemaVersion', async () => {
  const names = ['trace-input.schema.json', 'trace.schema.json', 'accept.schema.json', 'receipt.schema.json'];
  for (const name of names) {
    const document = await schema(name);
    assert.equal(document.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.ok(document.required.includes('schemaVersion'));
    assert.ok(document.properties.schemaVersion);
  }
});

test('trace serializa relatório JSON determinístico', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  const input = { schemaVersion: '1.0', requirements: [], milestones: [], issues: [], workflow: {} };
  await writeFile(path.join(root, '.nano', 'trace-input.json'), JSON.stringify(input));
  const result = await run(['trace'], root);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(await readFile(path.join(root, 'TRACE.json'), 'utf8'));
  assert.equal(report.schemaVersion, '1.0');
  assert.equal(report.status, 'passed');
});

test('CLI usa exit 1 para gate reprovado', async () => {
  const root = await dir();
  const input = { schemaVersion: '1.0', requirements: [{ id: 'R1', text: 'x' }], issues: [], milestones: [], workflow: {} };
  await writeFile(path.join(root, 'input.json'), JSON.stringify(input));
  const result = await run(['trace', '--input', 'input.json', '--json'], root);
  assert.equal(result.code, 1, result.stderr);
});

test('CLI usa exit 2 para erro operacional', async () => {
  const root = await dir();
  const result = await run(['trace', '--input', 'arquivo-inexistente.json'], root);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /não encontrado/);
});
