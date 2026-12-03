import test from 'node:test';
import assert from 'node:assert/strict';
import { statusFromGaps } from '../src/core/report.js';

// Spec 008, F7 (CA-F7, RF-JDG-1): the accept/merge verdict is a deterministic
// gate, never an aggregate score or an LLM judge. Every accept path routes its
// status through statusFromGaps (accept.buildAcceptReport, oracle, verification),
// so pinning that function pins the invariant: the status comes only from gap
// severity. An LLM judge, if ever added, is an advisor (RF-JDG-2), not a gate.

const g = (severity, extra = {}) => ({ kind: 'k', severity, ...extra });

test('CA-F7: o veredito de aceite sai só da severidade dos gaps', () => {
  assert.equal(statusFromGaps([]), 'passed');
  assert.equal(statusFromGaps([g('blocker')]), 'failed');
  assert.equal(statusFromGaps([g('high')]), 'failed');
  assert.equal(statusFromGaps([g('medium'), g('low')]), 'passed', 'avisos nunca barram');
});

test('CA-F7: nenhum score agregado de juiz LLM muda o veredito', () => {
  // A gap with a high judge score but a non-blocking severity still passes; a
  // blocker with no score still fails. The verdict ignores every field but severity.
  assert.equal(statusFromGaps([g('medium', { judgeScore: 0.99, llm: 'accept', confidence: 1 })]), 'passed');
  assert.equal(statusFromGaps([g('blocker', { judgeScore: 0, llm: 'reject' })]), 'failed');
});

test('CA-F7: o veredito é determinístico e independe da ordem dos gaps', () => {
  const gaps = [g('high'), g('medium'), g('low')];
  assert.equal(statusFromGaps(gaps), statusFromGaps([...gaps].reverse()));
  // Adding advisories (medium/low) never turns a passed into a failed.
  assert.equal(statusFromGaps([g('medium')]), 'passed');
  assert.equal(statusFromGaps([g('medium'), g('low'), g('medium')]), 'passed');
});
