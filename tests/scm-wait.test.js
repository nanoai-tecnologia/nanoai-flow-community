import test from 'node:test';
import assert from 'node:assert/strict';
import { scmWait } from '../src/core/scm-wait.js';
import { fakeFetch, seq, tmpRoot, deps } from './scm-fakes.js';

// Spec 008, F8: the wait runs on the host with backoff and only returns on a
// terminal state, a digest change or the deadline - no agent loop.

const TOKEN = 'tok-wait-1';
const run = (status, conclusion) => ({ check_runs: [{ id: 1, name: 'test', status, conclusion }] });
const clock = (start = 0) => { let t = start; return { now: () => t, sleep: async (ms) => { t += ms; } }; };
const waitDeps = (fetch, c) => ({ ...deps('https://github.com/acme/app', { GH_TOKEN: TOKEN }, fetch), now: c.now, sleep: c.sleep });

test('CI pendente→pendente→verde: volta no terminal, conta os polls, sem loop do agente', async () => {
  const { fetch } = fakeFetch({ 'GET /check-runs': seq(run('in_progress'), run('in_progress'), run('completed', 'success')) });
  const c = clock();
  const r = await scmWait(await tmpRoot(), { for: 'ci', intervalMs: 1000 }, waitDeps(fetch, c));
  assert.deepEqual([r.changed, r.reason, r.polls, r.state.state], [true, 'terminal', 3, 'passed']);
  assert.ok(r.waitedMs > 0 && r.via === 'poll');
});

test('CI já terminal volta no primeiro poll', async () => {
  const { fetch } = fakeFetch({ 'GET /check-runs': run('completed', 'failure') });
  const r = await scmWait(await tmpRoot(), { for: 'ci' }, waitDeps(fetch, clock()));
  assert.deepEqual([r.reason, r.polls, r.state.state], ['terminal', 1, 'failed']);
});

test('deadline: CI preso em pendente volta changed=false com reason deadline', async () => {
  const { fetch } = fakeFetch({ 'GET /check-runs': run('in_progress') });
  const r = await scmWait(await tmpRoot(), { for: 'ci', intervalMs: 10000, deadlineMs: 25000 }, waitDeps(fetch, clock()));
  assert.deepEqual([r.changed, r.reason], [false, 'deadline']);
  assert.ok(r.polls >= 2 && r.polls <= 4);
});

test('change-request: baseline e depois mudança de estado volta reason changed', async () => {
  const open = [{ number: 7, state: 'open', head: { ref: 'feat/x' }, base: { ref: 'develop' }, title: 't' }];
  const merged = [{ number: 7, state: 'open', head: { ref: 'feat/x' }, base: { ref: 'develop' }, title: 't', merged_at: '2026-12-02T00:00:00Z' }];
  const { fetch } = fakeFetch({ 'GET pulls?': seq(open, merged) });
  const r = await scmWait(await tmpRoot(), { for: 'change-request', intervalMs: 1000 }, waitDeps(fetch, clock()));
  assert.equal(r.changed, true);
  assert.ok(['changed', 'terminal'].includes(r.reason));
});

test('alvo desconhecido é erro operacional', async () => {
  const root = await tmpRoot();
  await assert.rejects(() => scmWait(root, { for: 'nope' }, waitDeps(fakeFetch().fetch, clock())), /alvo desconhecido/);
});
