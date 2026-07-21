import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { integrations } from '../src/core/integrations.js';

const temporary = () => mkdtemp(path.join(tmpdir(), 'nano-integ-'));

async function nanoFile(root, name, content) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', name), content);
}

const catalog = 'commands:\n  collect:\n    command: node -e "process.exit(0)"\n    safe: true\n';

function contract(body) {
  return ['schema_version: 1.0', 'integrations:', ...body, ''].join('\n');
}

test('sem contrato: not-applicable (opt-in, não falha)', async () => {
  const root = await temporary();
  const report = await integrations(root);
  assert.equal(report.status, 'not-applicable');
  assert.equal(report.configured, false);
});

test('command_ref fora do catálogo falha', async () => {
  const root = await temporary();
  await nanoFile(root, 'commands.yml', catalog);
  await nanoFile(root, 'integrations.yml', contract([
    '  nanoai-flow-telemetry:', '    enabled: true', '    event: on_task_completion', '    command_ref: inexistente',
  ]));
  const report = await integrations(root);
  assert.equal(report.status, 'failed');
  assert.ok(report.findings.some((f) => f.code === 'command-required'));
});

test('event inválido falha', async () => {
  const root = await temporary();
  await nanoFile(root, 'commands.yml', catalog);
  await nanoFile(root, 'integrations.yml', contract([
    '  i:', '    enabled: true', '    event: quando_der', '    command_ref: collect',
  ]));
  const report = await integrations(root);
  assert.ok(report.findings.some((f) => f.code === 'event-invalid'));
});

test('integração desabilitada é ignorada; not-applicable', async () => {
  const root = await temporary();
  await nanoFile(root, 'integrations.yml', contract([
    '  off:', '    enabled: false', '    event: manual', '    command_ref: nao_existe',
  ]));
  const report = await integrations(root);
  assert.equal(report.status, 'not-applicable');
  assert.equal(report.applicable, false);
});

test('contrato válido: passed e resumo com command_ref', async () => {
  const root = await temporary();
  await nanoFile(root, 'commands.yml', catalog);
  await nanoFile(root, 'integrations.yml', contract([
    '  nanoai-flow-telemetry:', '    enabled: true', '    event: on_task_completion', '    command_ref: collect',
  ]));
  const report = await integrations(root);
  assert.equal(report.status, 'passed');
  assert.equal(report.integrations[0].command_ref, 'collect');
});

test('--run executa só o command_ref catalogado e filtra por evento', async () => {
  const root = await temporary();
  await nanoFile(root, 'commands.yml', catalog);
  await nanoFile(root, 'integrations.yml', contract([
    '  nanoai-flow-telemetry:', '    enabled: true', '    event: on_task_completion', '    command_ref: collect',
  ]));
  const ran = await integrations(root, { run: true, event: 'on_task_completion' });
  assert.equal(ran.evidence.length, 1);
  assert.equal(ran.evidence[0].command, 'collect');
  const other = await integrations(root, { run: true, event: 'on_release' });
  assert.equal(other.evidence.length, 0);
});
