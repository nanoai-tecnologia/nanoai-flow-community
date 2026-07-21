import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFileFunctions } from '../src/core/analyzers/index.js';

const lines = (count, prefix = '  const x') => Array.from({ length: count }, (_, index) => `${prefix}${index} = ${index};`).join('\n');

test('analisador JS TS reporta função longa com confidence', () => {
  const text = `function longa() {\n${lines(25)}\n}\n`;
  const failures = analyzeFileFunctions('src/file.ts', text, 20);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].analyzer, 'javascript-typescript');
  assert.equal(failures[0].confidence, 'heuristic');
});

test('analisador JS não confunde if com função', () => {
  const text = `if (enabled) {\n${lines(25)}\n}\n`;
  assert.deepEqual(analyzeFileFunctions('src/file.js', text, 20), []);
});

test('analisador JS ignora chaves dentro de string, regex e comentário', () => {
  const text = [
    'function curta(line) {',
    "  if (line.includes('{')) return true;",
    '  const abre = (line.match(/\\{/g) ?? []).length; // conta { aqui',
    '  return abre > 0;',
    '}',
    '',
    lines(25, 'const y')
  ].join('\n');
  assert.deepEqual(analyzeFileFunctions('src/file.js', text, 20), []);
});

test('analisador JS não confunde barra de regex literal com comentário', () => {
  const text = [
    'function curta(pattern) {',
    '  try { return new RegExp(pattern); } catch { return /^(feat|fix)\\//; }',
    '}',
    '',
    lines(25, 'const z')
  ].join('\n');
  assert.deepEqual(analyzeFileFunctions('src/file.js', text, 20), []);
});

test('analisador Python usa indentação', () => {
  const body = Array.from({ length: 25 }, (_, index) => `    x${index} = ${index}`).join('\n');
  const failures = analyzeFileFunctions('app.py', `def longa():\n${body}\n`, 20);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].analyzer, 'python');
});

test('roteamento cobre PHP Go Java e fallback', () => {
  const php = analyzeFileFunctions('a.php', `function longa() {\n${lines(25, '  $x')}\n}`, 20);
  const go = analyzeFileFunctions('a.go', `func longa() {\n${lines(25, '  x')}\n}`, 20);
  const java = analyzeFileFunctions('A.java', `public void longa() {\n${lines(25, '  int x')}\n}`, 20);
  const fallback = analyzeFileFunctions('a.custom', `function longa() {\n${lines(25)}\n}`, 20);
  assert.deepEqual([php[0].analyzer, go[0].analyzer, java[0].analyzer, fallback[0].analyzer], ['php', 'go', 'java', 'fallback']);
});
