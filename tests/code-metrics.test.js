import test from 'node:test';
import assert from 'node:assert/strict';
import { maskedLines, decisionCount, complexity, reliabilityFindings } from '../src/core/code-metrics.js';
import { blocks, blockIndex, clonesInChange, significantLines, definedSymbols, reuseSignal } from '../src/core/duplication.js';

// QG-01/QG-03: métricas determinísticas de código-fonte (sem parser, sem LLM).

test('maskedLines apaga strings e comentários antes de contar', () => {
  const masked = maskedLines('const s = "if (a && b)"; // if (c || d)');
  assert.ok(!/if/.test(masked[0]), 'tokens dentro de string/comentário somem');
});

test('decisionCount conta ramos reais e ignora os de string', () => {
  assert.equal(decisionCount(maskedLines('if (a && b) {}')), 2); // if + &&
  assert.equal(decisionCount(maskedLines('const label = "a && b || c";')), 0);
});

test('complexity é 1 + pontos de decisão', () => {
  assert.equal(complexity('function f(x) {\n  if (x) return 1;\n  for (;;) {}\n}'), 3);
  assert.equal(complexity('export const answer = 42;'), 1);
});

test('reliabilityFindings pega catch vazio, eval e except nu', () => {
  const added = [
    { line: 1, text: 'try { go(); } catch (e) {}' },
    { line: 2, text: 'const r = ev' + 'al(input);' }, // split literal: fixture, not a real call
    { line: 3, text: 'except:' },
    { line: 4, text: 'const msg = "catch (e) {}";' }
  ];
  const rules = reliabilityFindings(added).map((f) => f.rule);
  assert.ok(rules.includes('empty-catch'));
  assert.ok(rules.includes('dynamic-eval'));
  assert.ok(rules.includes('bare-except'));
  assert.ok(!reliabilityFindings([added[3]]).length, 'ocorrência dentro de string não conta');
});

test('significantLines descarta pontuação pura', () => {
  const sig = significantLines(maskedLines('const a = 1;\n}\n);\n  doWork(a);'));
  assert.deepEqual(sig.map((s) => s.line), [1, 4]);
});

test('blocks janela de tamanho N sobre linhas significativas', () => {
  const text = ['a();', 'b();', 'c();', 'd();'].join('\n');
  const found = blocks(maskedLines(text), 3);
  assert.equal(found.length, 2);
  assert.equal(found[0].startLine, 1);
  assert.equal(found[0].endLine, 3);
});

test('clonesInChange acha bloco repetido em outro arquivo', () => {
  const body = ['const x = compute(a);', 'const y = compute(b);', 'return x + y + z;'].join('\n');
  const index = blockIndex([{ file: 'a.js', text: body }, { file: 'b.js', text: body }], 3);
  const clones = clonesInChange('b.js', body, 3, index, null);
  assert.equal(clones.length, 1);
  assert.equal(clones[0].duplicatedAt[0].file, 'a.js');
});

test('clonesInChange respeita o escopo das linhas tocadas', () => {
  const body = ['const x = compute(a);', 'const y = compute(b);', 'return x + y + z;'].join('\n');
  const index = blockIndex([{ file: 'a.js', text: body }, { file: 'b.js', text: body }], 3);
  assert.equal(clonesInChange('b.js', body, 3, index, new Set([99])).length, 0, 'bloco fora do diff não é sinalizado');
  assert.equal(clonesInChange('b.js', body, 3, index, new Set([2])).length, 1, 'bloco que toca linha alterada é sinalizado');
});

test('definedSymbols e reuseSignal medem reuso vs. novas definições', () => {
  const defined = definedSymbols([{ text: 'export function compute(a) { return a; }\nconst helper = () => 1;' }]);
  assert.ok(defined.has('compute') && defined.has('helper'));
  const signal = reuseSignal(['const r = compute(2);', 'function brandNew() {}'], defined);
  assert.equal(signal.reuseCalls, 1);
  assert.equal(signal.newDefs, 1);
});
