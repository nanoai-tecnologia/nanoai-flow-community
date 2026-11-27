import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { MCP_BYTES } from '../src/core/context.js';
import { servedToolList } from '../src/core/mcp.js';
import { flowProject, initGit, put } from './flow-fixture.js';

// Spec 007, wave B (B7, B8) through the real flow: checkFlow on a git fixture.
// Kept apart from the unit files so they stay off the import graph of the
// runner (they only need the pure modules).

// --- B7: CI repair, real flow ---

async function failingProject(script) {
  const root = await flowProject({ git: false });
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node fail.js\n    safe: true\n');
  await put(root, 'fail.js', script);
  await put(root, 'src/other.js', 'export const other = 1;\n');
  initGit(root);
  return root;
}

// process.stdout.write: a console call in a repo file would trip no_debug_code.
const failAt = (where) => `process.stdout.write('not ok 1 - soma dois números\\n  at Object.<anonymous> (${where})\\n');\nprocess.exit(1);\n`;

test('CA-B7-9: fluxo real — falha no arquivo editado vira passo de reparo; fora do diff em CI abstém', async () => {
  const root = await failingProject(failAt('src/app.js:1:8'));
  await writeFile(path.join(root, 'src/app.js'), 'export const answer = 41;\n');
  const local = await checkFlow(root, { issue: 'ISSUE-1' });
  assert.equal(local.next[0].tool, 'nano_run_check', JSON.stringify(local.next));
  assert.match(local.next[0].why, /reparo: «soma dois números» falhou em src\/app\.js:1/);

  const outside = await failingProject(failAt('src/other.js:1:1'));
  await writeFile(path.join(outside, 'src/app.js'), 'export const answer = 41;\n');
  const ci = await checkFlow(outside, { issue: 'ISSUE-1', ciRound: true });
  assert.equal(ci.next[0].tool, null);
  assert.match(ci.next[0].why, /reparo de CI abstido: falha fora do diff/);
  assert.match(ci.next[0].fix[0], /src\/other\.js:1/);
});

test('CA-B7-5 (fluxo): mesma árvore que já passou no check completo e agora falha é instável', async () => {
  const root = await failingProject("if (require('fs').existsSync('second')) { process.stdout.write('not ok 1 - x\\n  at (src/app.js:1:1)\\n'); process.exit(1); }\nrequire('fs').writeFileSync('second', '');\n");
  await writeFile(path.join(root, '.gitignore'), '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\nsecond\n');
  await writeFile(path.join(root, 'src/app.js'), 'export const answer = 41;\n');
  const first = await checkFlow(root, { issue: 'ISSUE-1', ciRound: true });
  assert.equal(first.status, 'passed', JSON.stringify(first.next));
  const second = await checkFlow(root, { issue: 'ISSUE-1', ciRound: true });
  assert.equal(second.next[0].tool, null);
  assert.match(second.next[0].why, /instável/);
});

// --- B8: escalation by history, real flow ---

const CODE = "process.stdout.write('not ok 1 - soma\\n  AssertionError: expected 3 to equal 4\\n');\nprocess.exit(1);\n";
const INFRA = "process.stderr.write('ENOSPC: no space left on device\\n');\nprocess.exit(1);\n";

// The real abort verb (nano_accept action abort, RF-B3-5): the issue ends without accept.
async function abort(root, issue) {
  const report = await acceptFlow(root, { abort: true, issue, reason: 'não converge' });
  assert.equal(report.next[0].model_hint, 'capable', 'passo humano do abort também traz a dica (RF-B8-4)');
}

test('CA-B8-3: issue B que repete a falha de A abortada recebe "pare e escale" antes de escalate_after', async () => {
  const root = await failingProject(CODE);
  const first = await checkFlow(root, { issue: 'ISSUE-1' });
  assert.equal(first.next[0].tool, 'nano_run_check', 'sem histórico: segue corrigindo');
  await abort(root, 'ISSUE-1');
  const other = await checkFlow(root, { issue: 'ISSUE-2' });
  assert.equal(other.next[0].tool, null, JSON.stringify(other.next));
  assert.match(other.next[0].why, /pare e escale: commands:check já falhou assim em ISSUE-1/);
});

test('CA-B8-3: falha de infra repetida em issue abortada não dispara', async () => {
  const root = await failingProject(INFRA);
  await checkFlow(root, { issue: 'ISSUE-1' });
  await abort(root, 'ISSUE-1');
  const other = await checkFlow(root, { issue: 'ISSUE-2' });
  assert.equal(other.next[0].tool, 'nano_run_check', JSON.stringify(other.next));
  assert.match(other.next[0].why, /\[infra\]/);
});

test('CA-B8-6: tools/list continua dentro do orçamento (nenhum parâmetro novo)', () => {
  const bytes = Buffer.byteLength(JSON.stringify(servedToolList(process.cwd())));
  assert.ok(bytes <= MCP_BYTES, `${bytes} > ${MCP_BYTES}`);
});
