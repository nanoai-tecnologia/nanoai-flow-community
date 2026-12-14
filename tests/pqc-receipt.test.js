import test from 'node:test';
import assert from 'node:assert/strict';
import { statementFields, receiptStatement } from '../src/core/receipt-statement.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// spec 009 CA-RECEIPT: a receipt attests the project's PQC posture. The line
// stores only the compact intoto.pqc (digest + mode + counts); receiptStatement
// rebuilds predicate.pqc from it.

test('statementFields records a pqc snapshot in intoto', async () => {
  const root = await flowProject({ git: false });
  await put(root, 'src/sign.js', "crypto.createECDH('prime256v1')");
  initGit(root);

  const fields = await statementFields(root, { status: 'passed' }, {});

  assert.match(fields.intoto.pqc.digest, /^[0-9a-f]{64}$/);
  assert.equal(fields.intoto.pqc.mode, 'advisory');
  assert.equal(fields.intoto.pqc.counts.quantumVulnerable, 1);
});

test('receiptStatement surfaces pqc in the predicate', () => {
  const stored = { receiptId: 'r1', status: 'passed', createdAt: 't', intoto: { pqc: { digest: 'a'.repeat(64), mode: 'enforce', counts: { quantumVulnerable: 2, pqc: 0 } } } };

  const statement = receiptStatement(stored);

  assert.deepEqual(statement.predicate.pqc, stored.intoto.pqc);
});
