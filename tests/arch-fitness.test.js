import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFitness, resolveTarget, archFindings, archFitnessGate } from '../src/core/arch-fitness.js';
import { statementFields } from '../src/core/receipt-statement.js';
import { applyBaseline } from '../src/core/baseline.js';
import { analyzableFiles } from '../src/core/sources.js';
import { flowProject, put } from './flow-fixture.js';

// QG-02: gate de fitness de arquitetura (regras de camada/dependência).

const LAYERS = { core: 'src/core/**', web: 'src/web/**' };
const architecture = (mode = 'enforce') => ({ rules: { fitness: { enabled: true, mode, layers: LAYERS, forbidden: [{ from: 'core', to: 'web' }] } } });

async function withViolation(root) {
  await put(root, 'src/core/a.js', "import { b } from '../web/b.js';\nexport const a = b;\n");
  await put(root, 'src/web/b.js', 'export const b = 1;\n');
  return analyzableFiles(root);
}

test('resolveTarget resolve import relativo em caminho do projeto', () => {
  assert.equal(resolveTarget('src/core/a.js', '../web/b.js'), 'src/web/b.js');
  assert.equal(resolveTarget('src/core/a.js', 'lodash'), null, 'pacote externo não resolve');
});

test('parseFitness normaliza modo, layers e arestas proibidas', () => {
  const policy = parseFitness({ mode: 'enforce', layers: LAYERS, forbidden: [{ from: 'core', to: 'web' }, { from: 'x' }] });
  assert.ok(policy.forbidden.has('core->web'));
  assert.equal(policy.forbidden.size, 1, 'aresta sem to é descartada');
});

test('archFindings acha aresta proibida entre camadas', async () => {
  const root = await flowProject();
  const files = await withViolation(root);
  const findings = await archFindings(root, files, parseFitness(architecture().rules.fitness));
  assert.ok(findings.some((f) => f.file === 'src/core/a.js' && f.rule === 'core->web'));
});

test('archFitnessGate enforce reprova com fix estruturado', async () => {
  const root = await flowProject();
  const files = await withViolation(root);
  const gate = await archFitnessGate(root, architecture('enforce'), files);
  assert.equal(gate.status, 'failed');
  assert.ok(Array.isArray(gate.fix) && gate.fix.length >= 1);
});

test('archFitnessGate advisory mede mas não reprova', async () => {
  const root = await flowProject();
  const files = await withViolation(root);
  const gate = await archFitnessGate(root, architecture('advisory'), files);
  assert.equal(gate.status, 'passed');
  assert.ok(gate.advisories.length >= 1);
});

test('archFitnessGate passa sem layers/forbidden definidos', async () => {
  const root = await flowProject();
  const gate = await archFitnessGate(root, { rules: { fitness: { enabled: true } } }, await analyzableFiles(root));
  assert.equal(gate.status, 'passed');
});

test('archFitnessGate desligado passa', async () => {
  const root = await flowProject();
  const gate = await archFitnessGate(root, { rules: {} }, await analyzableFiles(root));
  assert.equal(gate.status, 'passed');
});

test('baseline/shrink-only: aresta aceita no baseline não reprova de novo', async () => {
  const root = await flowProject();
  const files = await withViolation(root);
  const gate = await archFitnessGate(root, architecture('enforce'), files);
  const baseline = new Set(['architecture:fitness|src/core/a.js|core->web']);
  const [applied] = applyBaseline([gate], baseline);
  assert.equal(applied.status, 'passed', 'aresta legada é suprimida; só arestas novas reprovam');
});

test('statementFields carrega o snapshot de arquitetura no intoto', async () => {
  const root = await flowProject();
  const check = { checks: [{ name: 'architecture:fitness', status: 'failed', findings: [{ file: 'src/core/a.js', rule: 'core->web' }] }] };
  await put(root, '.nano/policies/architecture.yml', 'rules:\n  fitness:\n    enabled: true\n    mode: enforce\n    layers:\n      core: "src/core/**"\n      web: "src/web/**"\n    forbidden:\n      - from: core\n        to: web\n');
  const fields = await statementFields(root, check, {});
  assert.match(fields.intoto.arch.digest, /^[0-9a-f]{64}$/);
  assert.equal(fields.intoto.arch.mode, 'enforce');
  assert.equal(fields.intoto.arch.violations, 1);
});
