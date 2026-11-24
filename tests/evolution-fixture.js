import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signatureOf } from '../src/core/failure-log.js';

// Fixtures of the evolution cycle tests (spec 007 C1): a project with receipts,
// runs and the failure log, at a fixed `now`.

export const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'nanoctl.js');
export const DAY = 86400000;
export const NOW = Date.parse('2026-11-24T12:00:00.000Z');
export const ago = (days) => new Date(NOW - days * DAY).toISOString();
export const CHECK = { name: 'commands:check', status: 'failed', failureClass: 'code', message: 'comando check falhou (exit 1)' };
export const output = (line) => ({ ok: false, code: 1, stdout: `not ok 1 - soma inteiros\n  AssertionError: expected 3 to equal 4\n    at src/soma.js:${line}:3\n`, stderr: '' });

export async function project({ commands = 'commands:\n  check:\n    command: node -e "0"\n', projectYml = '', specs = [] } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-evolve-'));
  await mkdir(path.join(root, '.nano', 'receipts'), { recursive: true });
  await mkdir(path.join(root, '.nano', 'cache'), { recursive: true });
  await mkdir(path.join(root, '.nano', 'state'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'commands.yml'), commands);
  if (projectYml) await writeFile(path.join(root, '.nano', 'project.yml'), projectYml);
  for (const spec of specs) await mkdir(path.join(root, 'specs', spec), { recursive: true });
  return root;
}

export const receipt = (id, fields) => ({ schemaVersion: '1.2', receiptId: id, status: 'failed', stateId: `sha256:${id}`, checks: [], ...fields });
export const lines = (list) => `${list.map((item) => JSON.stringify(item)).join('\n')}\n`;
export const writeReceipts = (root, list) => writeFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), lines(list));
export const writeRuns = (root, list) => writeFile(path.join(root, '.nano', 'cache', 'runs.jsonl'), lines(list));
export const failing = (id, issue, days, line) => receipt(id, { issue, createdAt: ago(days), checks: [CHECK], failures: [{ name: 'commands:check', result: output(line) }], commands: [{ name: 'check', ok: false, failureClass: 'code' }] });
export const readJsonl = async (file) => (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));

export async function failureProject(extra = {}) {
  const root = await project(extra);
  await writeReceipts(root, [
    failing('r1', 'I-1', 1, 7), failing('r2', 'I-2', 2, 9),
    receipt('r3', { issue: 'I-3', createdAt: ago(1), checks: [{ ...CHECK, failureClass: 'infra', message: '[infra] erro de rede' }] }),
    receipt('r4', { issue: 'I-4', createdAt: ago(1), checks: [{ name: 'quality:coverage', status: 'failed', failureClass: 'code', message: 'comando coverage falhou (exit 1)' }] })
  ]);
  const sig = signatureOf({ ...CHECK, result: output(7) }, root);
  await writeFile(path.join(root, '.nano', 'state', 'failures.jsonl'), lines([{ at: ago(1), issue: 'I-1', gate: 'commands:check', sig, streak: 1, state: 'sha256:r1' }]));
  await writeRuns(root, [{ at: ago(1), command: 'check', ms: 4000, code: 1 }, { at: ago(2), command: 'check', ms: 4000, code: 1 }]);
  return { root, sig };
}

export const MATRIX = {
  baseline: 'v1', engines: ['v1', 'v2'], tasks: ['T1', 'T2'], warnings: [],
  comparisons: [
    { task: 'T1', metric: 'pass', baseline: 'v1', candidate: 'v2', verdict: 'perda', delta: { abs: -0.4, rel: -0.4 } },
    { task: 'Total', metric: 'costUsd', baseline: 'v1', candidate: 'v2', verdict: 'ganho', delta: { abs: -0.5, rel: -0.4 } }
  ]
};
