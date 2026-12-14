import test from 'node:test';
import assert from 'node:assert/strict';
import { fileMetrics, regressed, metricsDigest } from '../src/core/maintainability.js';
import { receiptBaseline } from '../src/core/maintainability-gate.js';

// QG-06: métricas de manutenibilidade por arquivo e regressão relativa.

const SIMPLE = 'export const soma = (a, b) => a + b;\n';
const NESTED = [
  'export function grade(items) {',
  '  for (const item of items) {',
  '    if (item.a && item.b) {',
  '      while (item.c) { if (item.d || item.e) item.c = false; }',
  '    }',
  '  }',
  '  return items;',
  '}'
].join('\n') + '\n';

test('fileMetrics: código aninhado tem cognitive maior e MI menor', () => {
  const simple = fileMetrics(SIMPLE);
  const nested = fileMetrics(NESTED);
  assert.ok(nested.cognitive > simple.cognitive, 'aninhamento pesa mais no cognitive');
  assert.ok(nested.mi < simple.mi, 'MI cai com complexidade/volume');
  assert.ok(simple.mi <= 100 && nested.mi >= 0);
});

test('fileMetrics: cognitive pesa o aninhamento (profundidade)', () => {
  const flat = fileMetrics('function f(a){ if(a) return 1; if(a) return 2; }\n');
  const deep = fileMetrics('function f(a){ if(a){ if(a){ if(a) return 1; } } }\n');
  assert.ok(deep.cognitive > flat.cognitive, 'mesmo nº de ifs, mais fundo = pior');
});

test('fileMetrics: duplicação interna conta blocos repetidos', () => {
  const block = ['const x = compute(a);', 'const y = compute(b);', 'const z = compute(c);', 'const w = compute(d);', 'const v = compute(e);', 'const u = compute(f);'];
  const dup = fileMetrics([...block, ...block].join('\n') + '\n');
  assert.ok(dup.dup >= 1);
});

test('regressed: só aponta piora (cognitive/dup sobem, MI cai)', () => {
  const before = { cognitive: 5, mi: 80, dup: 0 };
  assert.deepEqual(regressed(before, { cognitive: 5, mi: 80, dup: 0 }), []);
  assert.deepEqual(regressed(before, { cognitive: 7, mi: 80, dup: 0 }).length, 1);
  assert.ok(regressed(before, { cognitive: 5, mi: 70, dup: 1 }).length === 2);
  assert.deepEqual(regressed(before, { cognitive: 4, mi: 90, dup: 0 }), [], 'melhora não é regressão');
});

test('metricsDigest é estável para o mesmo conteúdo', () => {
  const files = { 'a.js': fileMetrics(SIMPLE) };
  assert.equal(metricsDigest(files), metricsDigest({ 'a.js': fileMetrics(SIMPLE) }));
});

test('receiptBaseline pega a métrica mais recente por arquivo', () => {
  const receipts = [
    { receiptId: 'r1', intoto: { maintainability: { files: { 'a.js': { cognitive: 3, mi: 90, dup: 0 } } } } },
    { receiptId: 'r2', intoto: { maintainability: { files: { 'a.js': { cognitive: 5, mi: 80, dup: 0 }, 'b.js': { cognitive: 1, mi: 99, dup: 0 } } } } }
  ];
  const baseline = receiptBaseline(receipts);
  assert.equal(baseline.get('a.js').cognitive, 5, 'r2 vence r1');
  assert.ok(baseline.has('b.js'));
});
