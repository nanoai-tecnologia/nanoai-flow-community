// D65: `nanoctl <subcommand> --help` (and `-h`) has no side effects.
// Each case runs the CLI in a temporary project, snapshots the filesystem
// before and after (recursive listing + content hash) and demands zero changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAPABILITIES } from '../src/core/capabilities.js';
import { parseArgs } from '../src/cli/args.js';

const run = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url));
// Project script that leaves a trace: if any catalog command runs, the snapshot shows it.
const MARKER_SCRIPT = 'node -e "require(\'fs\').writeFileSync(\'MARKER\',\'x\')"';

const INVOCATIONS = [
  ['init', '--yes'], ['detect'], ['stacks'], ['inspect', '--resources'], ['graph', 'impact', 'src/x.js'], ['memory', 'build'], ['doctor', '--save'], ['trace'], ['start', 'ISSUE-1'],
  ['accept'], ['overview'], ['assess'], ['onboarding-score'], ['onboarding'], ['bench'],
  ['observability', '--run'], ['integrations', '--run'], ['emit'], ['emit', '--ide', 'all'],
  ['sync', '--apply', '--force'], ['watch'], ['watch', '--daemon'], ['watch', 'status'],
  ['override', 'add', 'nota'], ['override', 'stats'], ['commands', 'list'], ['commands', 'run', 'test'],
  ['check'], ['receipt'], ['ci', 'generate', '--provider', 'local'], ['spec', 'create', 'x'], ['spec', 'list'],
  ['adr', 'create', 'x'], ['worktree', 'create', 'feature', '1', 'x'], ['work-item', 'create', 'x'],
  ['work-item', 'decompose', 'x'], ['change-request', 'create', '--title', 't'],
  ['change-request', 'review', '1', '--state', 'approved'], ['scaffold'], ['hooks', 'install'],
  ['baseline', 'create'], ['scope', 'check', 'reviewer'], ['scope', 'roles'], ['milestone', 'create', 'x'],
  ['brief', 'create', 'x'], ['decision', 'add', 'x'], ['runtime', 'start'], ['mcp'], ['help'], []
];

// A single sandbox (the project plus its parent dir, to catch writes outside it):
// the baseline is captured once and every case must leave it identical.
let sandbox;
let project;
let baseline;

test.before(async () => {
  sandbox = await mkdtemp(path.join(tmpdir(), 'nano-help-'));
  project = path.join(sandbox, 'project');
  await mkdir(path.join(project, 'services', 'api'), { recursive: true });
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: MARKER_SCRIPT } }));
  await writeFile(path.join(project, 'services', 'api', 'package.json'), '{"name":"api"}\n');
  await run(process.execPath, [bin, 'init', '--yes'], { cwd: project });
  baseline = Object.fromEntries(await snapshot(sandbox));
});

test.after(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

async function snapshot(dir, prefix = '', out = new Map()) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      out.set(`${rel}/`, 'dir');
      await snapshot(full, `${rel}/`, out);
    } else {
      out.set(rel, createHash('sha256').update(await readFile(full)).digest('hex'));
    }
  }
  return out;
}

function nanoctl(argv) {
  return run(process.execPath, [bin, ...argv], { cwd: project, timeout: 15000 });
}

for (const invocation of INVOCATIONS) {
  for (const flag of ['--help', '-h']) {
    const argv = [...invocation, flag];
    test(`nanoctl ${argv.join(' ')} imprime help, exit 0 e não muta o projeto`, async () => {
      const { stdout } = await nanoctl(argv);
      assert.match(stdout, /Nano AI Code/);
      assert.match(stdout, /Usage|Commands:/);
      assert.deepEqual(Object.fromEntries(await snapshot(sandbox)), baseline);
    });
  }
}

test('emit --help imprime o help do subcomando emit', async () => {
  const { stdout } = await nanoctl(['emit', '--help']);
  assert.match(stdout, /nanoctl emit \[--ide/);
});

test('a tabela de --help cobre todo subcomando registrado no CLI', () => {
  const covered = new Set(INVOCATIONS.map((argv) => argv[0]));
  const registered = CAPABILITIES.flatMap((capability) => capability.cli.split('|').map((cli) => cli.trim().split(' ')[0]));
  const missing = [...registered, 'runtime', 'mcp'].filter((cmd) => !covered.has(cmd));
  assert.deepEqual(missing, []);
});

test('parseArgs: -h/--help nunca vira valor de flag nem consome o próximo token', () => {
  assert.deepEqual(parseArgs(['emit', '--ide', '-h']), { _: ['emit'], ide: true, help: true });
  assert.deepEqual(parseArgs(['check', '--input', '--help']), { _: ['check'], input: true, help: true });
  assert.deepEqual(parseArgs(['--help', 'emit']), { _: ['emit'], help: true });
});
