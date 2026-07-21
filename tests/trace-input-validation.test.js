import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTraceInput } from '../src/core/trace-input.js';

test('trace input exige arrays estruturais', () => {
  assert.throws(() => normalizeTraceInput({ requirements: {}, issues: [] }), /requirements deve ser array/);
  assert.throws(() => normalizeTraceInput({ requirements: [], issues: {} }), /issues deve ser array/);
  assert.throws(() => normalizeTraceInput({ requirements: [], issues: [], workflow: [] }), /workflow deve ser objeto/);
});

test('trace input rejeita IDs duplicados', () => {
  const raw = { schemaVersion: '1.0', requirements: [{ id: 'R1' }, { id: 'R1' }], issues: [], milestones: [], workflow: {} };
  assert.throws(() => normalizeTraceInput(raw), /requirement id duplicado: R1/);
});

test('trace input rejeita versão incompatível', () => {
  const raw = { schemaVersion: '2.0', requirements: [], issues: [], milestones: [], workflow: {} };
  assert.throws(() => normalizeTraceInput(raw), /schemaVersion não suportado/);
});
