import test from 'node:test';
import assert from 'node:assert/strict';
import { ccHookTargets, codexHookTarget } from '../src/core/cc-hooks.js';

test('ccHookTargets emite settings create-only e dois scripts determinísticos', () => {
  const targets = ccHookTargets();
  assert.deepEqual(targets.map((target) => target.file), [
    '.claude/settings.json',
    '.nano/hooks/stop-gate.mjs',
    '.nano/hooks/pre-bash.mjs'
  ]);
  assert.equal(targets[0].createOnly, true);
  const settings = JSON.parse(targets[0].content);
  assert.equal(settings.hooks.PreToolUse[0].matcher, 'Bash');
  assert.match(targets[1].content, /check --skip-project-commands/);
  assert.match(targets[1].content, /process\.exit\(2\)/);
  assert.match(targets[2].content, /main/);
  assert.match(targets[2].content, /master/);
  assert.match(targets[2].content, /process\.exit\(2\)/);
});

test('Codex recebe o mesmo contrato de hooks em arquivo create-only', () => {
  const target = codexHookTarget();
  assert.equal(target.file, '.codex/hooks.json');
  assert.equal(target.createOnly, true);
  const parsed = JSON.parse(target.content);
  assert.ok(parsed.hooks.Stop);
  assert.ok(parsed.hooks.PreToolUse);
});
