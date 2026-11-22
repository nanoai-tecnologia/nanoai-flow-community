import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { lintWorkflow } from '../tools/workflow-gate.mjs';

const workflow = (inputs) => `name: x\non:\n  workflow_dispatch:\n    inputs:\n      tag:\n${inputs}jobs:\n  a:\n    runs-on: [self-hosted]\n    steps:\n      - run: echo ok\n`;

test('workflow-gate: descrição sem aspas com ": " reprova (o erro que tirou o workflow_dispatch da v1.6.0)', () => {
  const errors = lintWorkflow(workflow('        description: Tag existente a liberar (ex.: v1.6.0)\n        required: true\n'));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /linha 6: valor sem aspas contém ": "/);
});

test('workflow-gate: valor com aspas, expressão e URL passam', () => {
  const text = workflow("        description: 'Tag existente, por exemplo: v1.6.0'\n        default: ${{ github.ref_name }}\n        url: https://example.com/a\n");
  assert.deepEqual(lintWorkflow(text), []);
});

test('workflow-gate: ": " dentro de bloco literal (run: |) não é erro; o bloco termina na volta da indentação', () => {
  const text = 'on: push\njobs:\n  a:\n    steps:\n      - run: |\n          echo "a: b"\n          echo c: d\n      - name: depois: do bloco\n';
  const errors = lintWorkflow(text);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^linha 8:/);
});

test('workflow-gate: tab na indentação e chave jobs ausente reprovam', () => {
  assert.match(lintWorkflow('on: push\njobs:\n\ta: 1\n')[0], /linha 3: indentação com tab/);
  assert.deepEqual(lintWorkflow('on: push\n'), ['chave "jobs:" ausente no nível raiz']);
});

test('workflow-gate: os workflows do repositório passam', () => {
  const dir = path.join('.github', 'workflows');
  for (const name of readdirSync(dir).filter((file) => /\.ya?ml$/.test(file))) {
    assert.deepEqual(lintWorkflow(readFileSync(path.join(dir, name), 'utf8')), [], name);
  }
});
