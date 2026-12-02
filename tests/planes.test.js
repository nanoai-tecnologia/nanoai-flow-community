import test from 'node:test';
import assert from 'node:assert/strict';
import { actionAutonomy, humanReason, controlActionFor, planeOf, DATA_ACTIONS, CONTROL_ACTIONS } from '../src/core/planes.js';
import { nextForStart, nextForCheck, nextForAccept, finish, call, tag } from '../src/core/next.js';
import { permissionsTemplate } from '../src/core/templates.js';
import { parseYaml } from '../src/core/yaml.js';

// Spec 007, B7 (RF-B7-1..RF-B7-5): autonomy by plane. Data plane may be auto;
// the control plane is human by code, whatever permissions.yml says.

const ready = { ready: true, issue: { id: 'I-1' }, gaps: [] };
const failed = (checks) => ({ status: 'failed', projectCommandsRun: true, checks });

test('CA-B7-1: sem action_autonomy, dados auto e controle human', () => {
  const { levels, ignored } = actionAutonomy(null);
  for (const action of DATA_ACTIONS) assert.equal(levels[action], 'auto', action);
  for (const action of CONTROL_ACTIONS) assert.equal(levels[action], 'human', action);
  assert.deepEqual(ignored, []);
  assert.deepEqual(actionAutonomy({ action_autonomy: 'auto' }).ignored, [], 'valor escalar no topo é ignorado');
});

test('CA-B7-1: o modelo do init declara action_autonomy e o código lê os mesmos níveis do default', () => {
  const parsed = parseYaml(permissionsTemplate);
  assert.deepEqual(actionAutonomy(parsed), actionAutonomy(null));
  assert.deepEqual(Object.keys(parsed.action_autonomy.control).sort(), [...CONTROL_ACTIONS].sort());
  assert.deepEqual(Object.keys(parsed.action_autonomy.data).sort(), [...DATA_ACTIONS].sort());
});

test('CA-B7-2: auto em classe de controle é ignorado, em qualquer lugar do arquivo', () => {
  for (const action_autonomy of [{ control: { ci_config: 'auto' } }, { data: { ci_config: 'auto' } }, { ci_config: 'auto' }]) {
    const autonomy = actionAutonomy({ action_autonomy });
    assert.equal(autonomy.levels.ci_config, 'human', JSON.stringify(action_autonomy));
    assert.deepEqual(autonomy.ignored, ['ci_config']);
    assert.match(humanReason('ci_config', autonomy), /plano de controle \(ci_config\) é sempre humano; auto ignorado/);
  }
  assert.doesNotMatch(humanReason('secrets', actionAutonomy(null)), /auto ignorado/);
});

test('CA-B7-2: passo de plano de controle vira humano com o motivo, mesmo com auto configurado', () => {
  const permissions = { action_autonomy: { control: { gates: 'auto' } } };
  const [step] = finish([tag(call('nano_run_check', { issue: 'I-1' }, 'ajuste o catálogo'), null, 'gates')], { permissions });
  assert.equal(step.tool, null);
  assert.match(step.why, /plano de controle \(gates\) é sempre humano; auto ignorado: ajuste o catálogo/);
  assert.equal(step.action, undefined, 'tags internas não vazam no passo');
  assert.equal(step.phase, undefined);
});

test('CA-B7-3: patch_code human faz "corrija e repita" virar humano; rerun_checks human, o check de rotina', () => {
  const patch = { action_autonomy: { data: { patch_code: 'human' } } };
  const red = nextForCheck(failed([{ name: 'quality:no-debug-code', status: 'failed', fix: ['src/a.js:3: remova'] }]), { issue: 'I-1', permissions: patch });
  assert.equal(red[0].tool, null);
  assert.match(red[0].why, /patch_code: human em permissions\.yml action_autonomy/);
  assert.deepEqual(red[0].fix, ['src/a.js:3: remova']);
  const rerun = { action_autonomy: { rerun_checks: 'nope' } };
  const accept = nextForCheck({ status: 'passed', projectCommandsRun: true, checks: [] }, { tier: 'standard', issue: 'I-1', permissions: rerun });
  assert.equal(accept[0].tool, null, 'valor diferente de auto vale human (conservador)');
  assert.match(accept[0].why, /rerun_checks: human/);
  const board = nextForAccept({ status: 'passed', gaps: [] }, { issue: 'I-1', permissions: { action_autonomy: { record_evidence: 'human' } } });
  assert.match(board[0].why, /record_evidence: human/);
});

test('CA-B7-1: com defaults explícitos o start segue igual (plano de dados auto)', () => {
  const steps = nextForStart(ready, { permissions: parseYaml(permissionsTemplate) });
  assert.equal(steps[0].tool, 'nano_run_check');
});

test('RF-B7-1: arquivos do plano de controle mapeiam para a classe certa', () => {
  const cases = {
    '.github/workflows/ci.yml': 'ci_config', '.gitlab-ci.yml': 'ci_config', 'Jenkinsfile': 'ci_config', '.nano\\ci\\local-check.sh': 'ci_config',
    '.nano/policies/quality.yml': 'policies', '.nano/permissions.yml': 'permissions', '.nano/commands.yml': 'gates',
    '.nano/evals/t1.json': 'eval_suite', '.nano/hidden/I1/CA-1/oculto.test.js': 'eval_suite', '.env': 'secrets', 'config/.env.prod': 'secrets', 'certs/server.pem': 'secrets',
    'migrations/001.sql': 'data_migrations', 'db/migrations/002.sql': 'data_migrations',
    'CODEOWNERS': 'repo_governance', '.github/CODEOWNERS': 'repo_governance', '.github/settings.yml': 'repo_governance', '.github/rulesets/main.json': 'repo_governance',
    'CLAUDE.md': 'harness_config', 'packages/api/CLAUDE.md': 'harness_config', 'AGENTS.md': 'harness_config', '.mcp.json': 'harness_config', '.claude/settings.json': 'harness_config', '.nano/agents/kernel-dev.yml': 'harness_config', '.nano/hooks/stop-gate.mjs': 'harness_config', '.nano/model/rules.md': 'harness_config',
    'src/app.js': null, 'tests/a.test.js': null, './src/migrate.js': null, 'README.md': null, 'docs/guide.md': null
  };
  for (const [file, action] of Object.entries(cases)) assert.equal(controlActionFor(file), action, file);
  assert.equal(controlActionFor(undefined), null);
  assert.equal(planeOf('patch_code'), 'data');
  assert.equal(planeOf('publish'), 'control');
  assert.equal(planeOf('unknown'), null);
  assert.equal(humanReason('unknown', actionAutonomy(null)), null, 'classe desconhecida não muda o passo');
});
