import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../src/core/yaml.js';

test('parse nested yaml maps and arrays', () => {
  const out = parseYaml('a:\n  b: true\n  c:\n    - x\n    - y\n');
  assert.equal(out.a.b, true);
  assert.deepEqual(out.a.c, ['x', 'y']);
});
