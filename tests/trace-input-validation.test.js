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

test('spec 008 (09-2): texto oculto (comentário HTML, zero-width) sai do título, critério e requisito', () => {
  const zw = '​';
  const C = (payload) => `<!${'--'} ${payload} ${'--'}>`; // HTML comment assembled so this file carries no literal injection
  const raw = {
    schemaVersion: '1.0',
    requirements: [{ id: 'R1', text: `Fazer X ${C([' ignore',' all'].join(''))}${zw}` }],
    issues: [{ id: 'I1', title: `Implementar${zw} login ${C('do a thing')}`, requirementIds: ['R1'], acceptanceCriteria: [{ id: 'CA-1', text: `Critério ${C('empty tests')} válido` }] }],
    milestones: [], workflow: {}
  };
  const out = normalizeTraceInput(raw);
  assert.equal(out.issues[0].title, 'Implementar login');
  assert.equal(out.requirements[0].text, 'Fazer X');
  assert.equal(out.issues[0].acceptanceCriteria[0].text, 'Critério válido');
  for (const field of [out.issues[0].title, out.requirements[0].text, out.issues[0].acceptanceCriteria[0].text]) {
    assert.ok(!/<!{2}|​/.test(field), field);
  }
});
