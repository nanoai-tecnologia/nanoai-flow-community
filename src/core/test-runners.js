// Test runner packages (spec 007, RF-A5-1): their declared and locked versions
// are part of a manifest's test slice, and their installed copy is
// fingerprinted (oracle-runners.js). Swapping or patching the runner changes
// how every existing test runs; a test helper such as pytest-mock does not
// and stays a free dependency.

// Runners and the packages they load on every run (snapshot, mocks,
// environments, reporters, transforms): version in the slice, copy fingerprinted.
export const NPM_RUNNERS = [
  'jest', 'jest-cli', 'jest-circus', 'jest-runner', 'jest-runtime', 'jest-config', 'jest-snapshot', 'jest-mock',
  'jest-environment-node', 'jest-environment-jsdom', '@jest/core', '@jest/expect', '@jest/reporters', '@jest/transform',
  'expect', 'babel-jest', 'ts-jest', 'vitest', '@vitest/runner', '@vitest/expect', '@vitest/snapshot', '@vitest/spy',
  'mocha', 'ava', 'c8', 'nyc', 'tap', '@playwright/test'
];
// Helpers a test imports or a loader flag names: installing one is free (a
// new test file uses it), but patching a copy present at start fails the gate.
export const NPM_HELPERS = ['chai', 'sinon', '@jest/globals', '@swc/jest', 'ts-node', 'tsx', '@babel/register'];
export const PY_RUNNERS = ['pytest', 'coverage', 'pytest-cov'];
export const PY_RUNNER_MODULES = ['pytest', '_pytest', 'pluggy', 'coverage', 'pytest_cov'];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// `"pytest>=8",`, `pytest==8.0`, `pytest = "^8"`, `"coverage[toml]"`; not `pytest-mock`.
export const PY_RUNNER_REQ = new RegExp(`^["']?(?:${PY_RUNNERS.map(escape).join('|')})["']?\\s*(?:[<>=!~;[,"']|$)`, 'i');
// A lock block header starting with the runner's own name (`jest@^29:`,
// `"jest@^29", …`, pnpm `/jest@29.7.0:`), not `@types/jest@`.
const NPM_HEADER = new RegExp(`^\\s*["']?\\/?(?:${NPM_RUNNERS.map(escape).join('|')})@`);

const LOCK_NAMES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml'];
export const isLockfile = (name) => LOCK_NAMES.includes(name);
export const isRequirements = (name) => /^requirements[\w.-]*\.txt$/i.test(name);

const runnerOf = (key) => NPM_RUNNERS.find((name) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`) || key === name);

/** Runner entries of declared dependencies in a package.json. */
export function declaredRunners(pkg) {
  const out = {};
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, range] of Object.entries(pkg?.[field] ?? {})) if (NPM_RUNNERS.includes(name)) out[`${field}:${name}`] = range;
  }
  return out;
}

function npmLockSlice(text) {
  let lock;
  try {
    lock = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return text.trim() ? [text] : null;
  }
  // Version and integrity only: a registry switch (`resolved`) or a lockfile v2
  // to v3 conversion (drops `dependencies`) changes no runner.
  const pick = ([key, value]) => (runnerOf(key) ? [[key, { version: value?.version, integrity: value?.integrity }]] : []);
  const entries = Object.entries(lock?.packages ?? lock?.dependencies ?? {}).flatMap(pick);
  return entries.length ? entries.sort(([a], [b]) => a.localeCompare(b)) : null;
}

// yarn.lock and pnpm-lock.yaml: a block is a header line naming `<runner>@`
// plus every following line indented deeper.
function blockLockSlice(text) {
  const lines = [];
  let header = -1;
  for (const raw of text.split(/\r?\n/)) {
    const indent = raw.length - raw.trimStart().length;
    if (header >= 0 && raw.trim() && indent <= header) header = -1;
    if (header < 0 && NPM_HEADER.test(raw)) header = indent;
    if (header >= 0 && raw.trim()) lines.push(raw.trimEnd());
  }
  return lines.length ? lines : null;
}

/** Runner lines of a lockfile or requirements file, or null without any. */
export function runnerLockSlice(name, text) {
  if (isRequirements(name)) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => PY_RUNNER_REQ.test(line));
    return lines.length ? lines : null;
  }
  return name.endsWith('.json') ? npmLockSlice(text) : blockLockSlice(text);
}
