import test from 'node:test';
import assert from 'node:assert/strict';
import { accept } from '../src/core/accept.js';

function inputWithOpenChangeRequest() {
  return {
    schemaVersion: '1.0', provider: 'local', requirements: [{ id: 'R1' }], milestones: [{ id: 'M1' }],
    workflow: { doneStates: ['done'], doingStates: ['doing'], branchPattern: '^feat/' },
    issues: [{
      id: 'I1', state: 'done', column: 'done', milestone: 'M1', requirementIds: ['R1'], labels: [], assignees: ['dev'],
      changeRequests: [{ id: 'CR-1', sourceBranch: 'feat/x', state: 'open' }],
      acceptanceCriteria: [{ id: 'CA-1', text: 'Declarado', checked: true, testCommandRef: 'smoke' }]
    }]
  };
}

test('issue concluída exige change request mergeada', async () => {
  const report = await accept(process.cwd(), { input: inputWithOpenChangeRequest(), write: false, runTests: false });
  assert.equal(report.status, 'failed');
  assert.ok(report.gaps.some((item) => item.kind === 'closed-with-unmerged-change-request'));
});
