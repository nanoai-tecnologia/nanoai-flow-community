import test from 'node:test';
import assert from 'node:assert/strict';
import { fixFor, withFixes } from '../src/core/fixes.js';

// CA-25: every failed gate carries `fix` with 1–3 actionable lines, file and
// rule first, never raw command output.

const RAW = 'STDOUT-CRU-NAO-PODE-VAZAR';

const GATES = [
  { name: 'security:secret-scan', findings: [{ file: 'src/a.js', line: 3, rule: 'aws-key' }, { file: 'src/b.js', line: 1, rule: 'aws-key' }], expect: /^src\/a\.js:3: secret_scan/ },
  { name: 'quality:no-debug-code', findings: [{ file: 'src/a.js', line: 7, rule: 'console' }], expect: /^src\/a\.js:7: no_debug_code/ },
  { name: 'security:prompt-injection', findings: [{ file: 'docs/x.md', line: 2, rule: 'ignore-previous' }], expect: /^docs\/x\.md:2: prompt_injection_scan/ },
  { name: 'contracts:valid', findings: [{ file: 'contracts/a.json', error: 'Unexpected token' }], expect: /^contracts\/a\.json: contrato inválido/ },
  { name: 'workitems:spec-link', findings: [{ file: '.nano/work-items/1.md' }], expect: /require_spec_link/ },
  { name: 'agents:scope', findings: [{ file: 'dev.yml', message: 'sem allowed_paths' }], expect: /^dev\.yml: sem allowed_paths/ },
  { name: 'git:branch-convention', branch: 'wip', expect: /^branch wip: branch_convention/ },
  { name: 'architecture:neutrality', findings: [{ file: 'src/x.js', message: 'fornecedor embutido' }], expect: /^src\/x\.js: fornecedor embutido/ },
  { name: 'operations:observability', findings: [{ message: 'required inválido' }], expect: /^\.nano\/observability\.yml: required inválido/ },
  { name: 'capability:observability', findings: [], expect: /^\.nano\/observability\.yml/ },
  { name: 'operations:observability-evidence', message: 'comando falhou', expect: /observability\.yml/ },
  { name: 'capability:trace', gaps: [{ kind: 'orphan', severity: 'high', entityId: 'I-1', message: 'Issue órfã.' }], expect: /^I-1: orphan — Issue órfã\./ },
  { name: 'capability:accept', gaps: [{ kind: 'acceptance-unverified', severity: 'blocker', entityId: 'I-2', message: 'Sem evidência.' }], expect: /^I-2: acceptance-unverified/ },
  { name: 'nano:project', expect: /^\.nano\/project\.yml/ },
  { name: 'agents:scope:developer', violations: ['src/secret.js'], expect: /^src\/secret\.js: fora do escopo do papel developer/ },
  { name: 'verification:proof', message: 'último receipt não está verde', expect: /^require_verification_proof \(quality\.yml\)/ },
  { name: 'commands:check', message: 'falharam: test', result: { stdout: RAW }, expect: /^\.nano\/commands\.yml check: falharam: test/ },
  { name: 'quality:coverage', expect: /^\.nano\/commands\.yml coverage/ },
  { name: 'security:dependencies', expect: /^\.nano\/commands\.yml audit/ },
  { name: 'quality:e2e-smoke', expect: /^\.nano\/commands\.yml e2e/ },
  { name: 'static:file-lines', expect: /max_file_lines/ },
  { name: 'static:function-lines', expect: /max_function_lines/ },
  { name: 'file:src/big.js', message: '400 linhas', expect: /^src\/big\.js: max_file_lines \(quality\.yml\) — 400 linhas/ },
  { name: 'function:src/a.js:handle', line: 10, message: '42 linhas', expect: /^src\/a\.js:10: max_function_lines \(quality\.yml\) — handle/ },
  { name: 'gate:desconhecido', message: 'algo', expect: /^gate:desconhecido: algo/ }
];

for (const gate of GATES) {
  test(`CA-25: fix do gate ${gate.name} tem 1–3 linhas, arquivo/regra primeiro e sem stdout cru`, () => {
    const { expect, ...check } = gate;
    const fix = fixFor({ status: 'failed', ...check });
    assert.ok(fix.length >= 1 && fix.length <= 3, JSON.stringify(fix));
    assert.match(fix[0], expect);
    for (const line of fix) {
      assert.ok(!line.includes('\n') && line.length <= 160, line);
      assert.ok(!line.includes(RAW), 'stdout cru vazou para o fix');
    }
  });
}

test('withFixes anexa fix só aos gates reprovados e preserva fix já declarado', () => {
  const checks = withFixes([
    { name: 'a', status: 'passed' },
    { name: 'quality:no-debug-code', status: 'failed', findings: [{ file: 'x.js', line: 1, rule: 'r' }] },
    { name: 'oracle:tamper', status: 'failed', fix: ['tests/a.test.js: teste apagado', 'l2', 'l3', 'l4'] }
  ]);
  assert.equal(checks[0].fix, undefined);
  assert.match(checks[1].fix[0], /^x\.js:1/);
  assert.equal(checks[2].fix.length, 3);
});

test('fix com várias ocorrências avisa o total sem listar o log', () => {
  const fix = fixFor({ name: 'security:secret-scan', status: 'failed', findings: [{ file: 'a', line: 1 }, { file: 'b', line: 2 }, { file: 'c', line: 3 }] });
  assert.equal(fix.length, 2);
  assert.match(fix[1], /\+2 ocorrência/);
});
