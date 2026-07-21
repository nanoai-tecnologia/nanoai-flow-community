import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareSemver, checkKernelUpdate, renderUpdateNotice } from '../src/core/kernel-update.js';
import { doctorScore } from '../src/core/doctor.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-upd-'));

async function withInstalled(version) {
  const root = await dir();
  const pkg = path.join(root, 'node_modules', 'nano-flow');
  await mkdir(pkg, { recursive: true });
  await writeFile(path.join(pkg, 'package.json'), JSON.stringify({ name: 'nano-flow', version }));
  return root;
}

test('compareSemver ordena maior, menor e igual', () => {
  assert.equal(compareSemver('1.2.0', '1.10.0'), -1);
  assert.equal(compareSemver('1.10.0', '1.2.0'), 1);
  assert.equal(compareSemver('1.2.0', '1.2.0'), 0);
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
  assert.equal(compareSemver('1.2.3', '1.2'), 1);
});

test('update disponível quando latest é maior que instalada', async () => {
  const root = await withInstalled('1.2.0');
  const result = await checkKernelUpdate(root, { checkUpdate: true, fetchLatest: async () => '1.3.0' });
  assert.equal(result.installed, '1.2.0');
  assert.equal(result.latest, '1.3.0');
  assert.equal(result.updateAvailable, true);
});

test('sem update quando já está na última', async () => {
  const root = await withInstalled('1.3.0');
  const result = await checkKernelUpdate(root, { checkUpdate: true, fetchLatest: async () => '1.3.0' });
  assert.equal(result.updateAvailable, false);
});

test('opt-in: sem checkUpdate não consulta a rede e latest fica null', async () => {
  const root = await withInstalled('1.2.0');
  let chamou = false;
  const result = await checkKernelUpdate(root, { fetchLatest: async () => { chamou = true; return '9.9.9'; } });
  assert.equal(chamou, false, 'não pode consultar a rede sem opt-in');
  assert.equal(result.installed, '1.2.0');
  assert.equal(result.latest, null);
  assert.equal(result.updateAvailable, false);
});

test('fail-open: erro de rede não quebra, só deixa latest null', async () => {
  const root = await withInstalled('1.2.0');
  const result = await checkKernelUpdate(root, { checkUpdate: true, fetchLatest: async () => { throw new Error('offline'); } });
  assert.equal(result.latest, null);
  assert.equal(result.updateAvailable, false);
});

test('fail-open: kernel não instalado como dependência devolve null', async () => {
  const result = await checkKernelUpdate(await dir(), { checkUpdate: true, fetchLatest: async () => '9.9.9' });
  assert.equal(result, null);
});

test('doctor anexa update fora do score — update não é falha de conformidade', async () => {
  const root = await withInstalled('1.2.0');
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  const semUpdate = await doctorScore(root);
  const comUpdate = await doctorScore(root, { checkUpdate: true, fetchLatest: async () => '2.0.0' });
  assert.equal(comUpdate.update.updateAvailable, true);
  assert.equal(comUpdate.score, semUpdate.score, 'update não pode mexer no score de saúde');
  assert.ok(!comUpdate.checks.some((c) => c.name.includes('update')), 'update não é check');
});

test('notice traz as duas versões e o protocolo de atualização', () => {
  const notice = renderUpdateNotice({ installed: '1.2.0', latest: '2.0.0', updateAvailable: true });
  assert.match(notice, /1\.2\.0/);
  assert.match(notice, /2\.0\.0/);
  assert.match(notice, /sync --apply/);
  assert.equal(renderUpdateNotice({ installed: '2.0.0', latest: '2.0.0', updateAvailable: false }), null);
  assert.equal(renderUpdateNotice(null), null);
});
