import test from 'node:test';
import assert from 'node:assert/strict';
import { detectProject } from '../src/core/detect.js';

test('detect current package', async () => {
  const detected = await detectProject(process.cwd());
  assert.ok(Array.isArray(detected.languages));
});
