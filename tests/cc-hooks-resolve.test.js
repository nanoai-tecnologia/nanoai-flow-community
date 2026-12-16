import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gateScriptTargets } from '../src/core/cc-hooks.js';

// Resolution of the nanoctl binary in the emitted stop-gate: NANO_CLI, then the
// project's local install (node_modules/.bin), then npx --no-install, finally the
// PATH. Fail-closed: a total absence keeps the gate RED (never auto-green). The
// hook is self-contained, so these tests only write the generated file and a fake
// binary.

// Fake CLI (NANO_CLI command): records that it ran and exits with the requested code.
const FAKE_CLI = `import { writeFileSync } from 'node:fs';
writeFileSync(process.env.FAKE_MARK, 'ran');
process.exit(Number(process.env.FAKE_EXIT));
`;

// Fake local bin (node_modules/.bin/nanoctl): a self-contained CJS executable with
// a shebang and +x. The shebang points at this Node (absolute path) so the bin
// still runs when the test zeroes the PATH — proving nanoctl is only reachable via
// node_modules/.bin.
const FAKE_BIN = `#!${process.execPath}
require('node:fs').writeFileSync(process.env.NANO_BIN_MARK, 'ran');
process.exit(Number(process.env.NANO_BIN_EXIT || '0'));
`;

// Writes a fake node_modules/.bin/nanoctl that the stop-gate resolves. On POSIX
// that is the +x shebang script above. On Windows npm installs a `.cmd` shim
// (the stop-gate looks for nanoctl.cmd first), so write one that runs the same
// script through this Node by absolute path — the test zeroes PATH, so the shim
// cannot rely on `node` being resolvable.
function writeLocalBin(binDir) {
  if (process.platform === 'win32') {
    const helper = path.join(binDir, 'nanoctl-run.cjs');
    writeFileSync(helper, FAKE_BIN);
    writeFileSync(path.join(binDir, 'nanoctl.cmd'), `@echo off\r\n"${process.execPath}" "${helper}"\r\nexit /b %ERRORLEVEL%\r\n`);
    return;
  }
  const bin = path.join(binDir, 'nanoctl');
  writeFileSync(bin, FAKE_BIN);
  chmodSync(bin, 0o755);
}

// Writes the emitted stop-gate and returns a clean env (no inherited NANO_CLI,
// project root pinned via CLAUDE_PROJECT_DIR). The gate is self-contained; its
// location does not matter.
function resolutionFixture(dir, extraEnv = {}) {
  mkdirSync(path.join(dir, '.nano'), { recursive: true });
  const gate = path.join(dir, 'stop-gate.mjs');
  writeFileSync(gate, gateScriptTargets()[0].content);
  const env = { ...process.env };
  delete env.NANO_CLI;
  Object.assign(env, { CLAUDE_PROJECT_DIR: dir }, extraEnv);
  const run = (over = {}) => spawnSync(process.execPath, [gate], { cwd: dir, input: '{}', env: { ...env, ...over }, encoding: 'utf8' });
  return { gate, env, run };
}

test('stop-gate resolve o nanoctl via NANO_CLI e roda o check (verde libera, vermelho bloqueia)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nano-stop-nanocli-'));
  try {
    const fake = path.join(dir, 'fake-cli.mjs');
    writeFileSync(fake, FAKE_CLI);
    const mark = path.join(dir, 'cli-ran');
    const { run } = resolutionFixture(dir, { NANO_CLI: `"${process.execPath}" "${fake}"`, FAKE_MARK: mark });
    const green = run({ FAKE_EXIT: '0' });
    assert.equal(green.status, 0);
    assert.equal(existsSync(mark), true, 'o check rodou via NANO_CLI');
    rmSync(mark, { force: true });
    const red = run({ FAKE_EXIT: '1' });
    assert.equal(red.status, 2);
    assert.equal(existsSync(mark), true, 'o check rodou via NANO_CLI mesmo no vermelho');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stop-gate resolve o nanoctl via node_modules/.bin do projeto quando NANO_CLI está ausente', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nano-stop-localbin-'));
  try {
    const binDir = path.join(dir, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    writeLocalBin(binDir);
    const mark = path.join(dir, 'bin-ran');
    // PATH sem nanoctl: o único caminho ao verde é o bin local.
    const { run } = resolutionFixture(dir, { NANO_BIN_MARK: mark, PATH: path.join(dir, 'no-such-bin') });
    const green = run({ NANO_BIN_EXIT: '0' });
    assert.equal(green.status, 0);
    assert.equal(existsSync(mark), true, 'o bin local rodou o check');
    rmSync(mark, { force: true });
    const red = run({ NANO_BIN_EXIT: '1' });
    assert.equal(red.status, 2);
    assert.equal(existsSync(mark), true, 'o bin local rodou o check mesmo no vermelho');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stop-gate prioriza NANO_CLI sobre node_modules/.bin (ordem de resolução)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nano-stop-order-'));
  try {
    const binDir = path.join(dir, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    writeLocalBin(binDir);
    const fake = path.join(dir, 'fake-cli.mjs');
    writeFileSync(fake, FAKE_CLI);
    const cliMark = path.join(dir, 'cli-ran');
    const binMark = path.join(dir, 'bin-ran');
    const { run } = resolutionFixture(dir, { NANO_CLI: `"${process.execPath}" "${fake}"`, FAKE_MARK: cliMark, FAKE_EXIT: '0', NANO_BIN_MARK: binMark, NANO_BIN_EXIT: '0' });
    const result = run();
    assert.equal(result.status, 0);
    assert.equal(existsSync(cliMark), true, 'NANO_CLI rodou');
    assert.equal(existsSync(binMark), false, 'o bin local não foi consultado');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stop-gate fica VERMELHO (fail-closed) quando o nanoctl não existe em lugar nenhum', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nano-stop-missing-'));
  try {
    // NANO_CLI ausente, sem node_modules/.bin, PATH sem npx/nanoctl.
    const { run } = resolutionFixture(dir, { PATH: path.join(dir, 'no-such-bin') });
    const result = run();
    assert.equal(result.status, 2, 'sem nanoctl o gate segue vermelho (nunca auto-verde)');
    assert.match(result.stderr, /não encontrado/, 'a mensagem distingue ausência de check vermelho');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
