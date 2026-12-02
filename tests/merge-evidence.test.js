import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvidence, approversOf, changeRequestForIssue } from '../src/core/merge-evidence.js';

// Spec 008 (05-3): merge evidence binds who approved to the receipt's stateId.

const receipt = { issue: '12', receiptId: 'r-1', stateId: 'state-abc', headSha: 'deadbeef' };

test('approversOf: último review por autor, só APPROVED, ordenado', () => {
  const reviews = [
    { author: 'ana', state: 'CHANGES_REQUESTED' },
    { author: 'ana', state: 'APPROVED' },
    { author: 'bob', state: 'COMMENTED' },
    { author: 'cid', state: 'APPROVED' },
  ];
  assert.deepEqual(approversOf(reviews), ['ana', 'cid']);
});

test('mergeEvidence: liga aprovadores e stateId quando há CR mergeada', () => {
  const cr = { number: 7, state: 'merged', reviewDecision: 'APPROVED', issueIds: ['12'], reviews: [{ author: 'cid', state: 'APPROVED' }] };
  const ev = mergeEvidence(receipt, cr);
  assert.equal(ev.stateId, 'state-abc');
  assert.equal(ev.headSha, 'deadbeef');
  assert.equal(ev.changeRequest, 7);
  assert.equal(ev.merged, true);
  assert.equal(ev.reviewDecision, 'APPROVED');
  assert.deepEqual(ev.approvedBy, ['cid']);
});

test('mergeEvidence: sem CR mantém o estado verificável do receipt + nota', () => {
  const ev = mergeEvidence(receipt, null);
  assert.equal(ev.changeRequest, null);
  assert.equal(ev.stateId, 'state-abc');
  assert.match(ev.note, /change-request/);
});

test('mergeEvidence: receipt ausente retorna null', () => {
  assert.equal(mergeEvidence(null, null), null);
});

test('changeRequestForIssue: casa pelo issueIds', () => {
  const status = { changeRequests: [{ number: 1, issueIds: ['9'] }, { number: 2, issueIds: ['12', '13'] }] };
  assert.equal(changeRequestForIssue(status, '12').number, 2);
  assert.equal(changeRequestForIssue(status, '99'), null);
  assert.equal(changeRequestForIssue(null, '12'), null);
});
