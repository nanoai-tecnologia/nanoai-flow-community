import path from 'node:path';
import { declaredRunners, isLockfile, isRequirements, runnerLockSlice, PY_RUNNER_REQ } from './test-runners.js';

// Project manifests that also hold test-runner config (spec 007, RF-A5-1).
// `jest.setupFiles` in package.json or `addopts` under [tool.pytest.ini_options]
// change how the existing tests run as much as a jest.config.js or pytest.ini
// does, so that slice is an oracle — and so is the runner's version, declared
// or locked (test-runners.js). Other dependencies, the package version and the
// other scripts stay code: an agent adds a dependency without asking a human.
// Files the slice points to are oracles too (oracle-refs.js).

const PACKAGE_KEYS = ['jest', 'mocha', 'ava', 'c8', 'nyc', 'vitest', 'tap', 'jasmine', 'karma', 'playwright', 'cypress'];
// `npm test` also runs pretest and posttest.
const TEST_SCRIPT = /^(pre|post)?(test|coverage)(:|$)/;
// Scripts a test script runs by name: `npm run unit`, `yarn unit`, `run-s a b`.
const RUN_SCRIPT = /\b(?:npm|pnpm|yarn|bun)\s+(?:run(?:-script)?\s+)?([\w:.-]+)/g;
const RUN_ALL = /\b(?:run-s|run-p|npm-run-all)\s+([^&|;]+)/g;
const SECTIONS = {
  'pyproject.toml': /^tool\.(pytest|coverage)(\.|$)/,
  'setup.cfg': /^(tool:pytest|pytest|coverage:.+)$/
};
// Outside a matching section, any line naming the runner still counts: TOML
// dotted keys (`pytest.ini_options.addopts` under [tool]), inline tables and
// the runner's own requirement. `"pytest-mock>=3"` names a helper and stays free.
const MENTION = /^(?:tool\s*\.\s*)?["']?(?:pytest|coverage)["']?\s*[.=]|^tool\s*=\s*\{.*\b(?:pytest|coverage)\b/;
const BOM = /^\uFEFF/;

export const isManifest = (rel) => {
  const name = path.posix.basename(rel);
  return name === 'package.json' || Object.hasOwn(SECTIONS, name) || isLockfile(name) || isRequirements(name);
};

function scriptsRun(body) {
  const names = [...body.matchAll(RUN_SCRIPT)].map((match) => match[1]);
  for (const match of body.matchAll(RUN_ALL)) names.push(...match[1].trim().split(/\s+/).filter((word) => !word.startsWith('-')));
  return names;
}

// Test scripts plus every script they run by name, transitively.
function testScripts(scripts) {
  const picked = new Set(Object.keys(scripts).filter((name) => TEST_SCRIPT.test(name)));
  const queue = [...picked];
  while (queue.length) {
    for (const name of scriptsRun(String(scripts[queue.shift()] ?? ''))) {
      if (!Object.hasOwn(scripts, name) || picked.has(name)) continue;
      picked.add(name);
      queue.push(name);
    }
  }
  return [...picked].sort().map((name) => [name, scripts[name]]);
}

function packageSlice(text) {
  let pkg;
  try {
    pkg = JSON.parse(text.replace(BOM, ''));
  } catch {
    // Unreadable as JSON: no way to tell the slices apart, so all of it counts.
    return text.trim() ? { unparsable: text } : null;
  }
  const slice = Object.fromEntries(PACKAGE_KEYS.filter((key) => pkg?.[key] !== undefined).map((key) => [key, pkg[key]]));
  const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? testScripts(pkg.scripts) : [];
  if (scripts.length) slice.scripts = Object.fromEntries(scripts);
  const runners = declaredRunners(pkg);
  if (Object.keys(runners).length) slice.runners = runners;
  return Object.keys(slice).length ? slice : null;
}

// `[ tool."pytest".ini_options ]` → `tool.pytest.ini_options`; null when not a header.
function headerName(line) {
  const match = line.match(/^\[\[?([^[\]]+)\]\]?\s*(?:[#;].*)?$/);
  return match ? match[1].replace(/["'\s]/g, '') : null;
}

// Brackets and multi-line strings of the value lines, so a line inside them
// never reads as a header or a comment.
function nextState(state, line) {
  const quotes = (line.match(/"""|'''/g) ?? []).length;
  const bare = line.replace(/"[^"]*"|'[^']*'/g, '');
  const depth = state.string ? state.depth : Math.max(0, state.depth + (bare.match(/\[/g) ?? []).length - (bare.match(/\]/g) ?? []).length);
  return { depth, string: quotes % 2 ? !state.string : state.string };
}

// Lines of the matching sections and lines naming the runner elsewhere;
// comments and blank lines dropped: editing a comment changes no test run.
function sectionSlice(text, header) {
  const lines = [];
  let inside = false;
  let state = { depth: 0, string: false };
  for (const raw of text.replace(BOM, '').split(/\r?\n/)) {
    const line = raw.trim();
    const name = state.depth || state.string ? null : headerName(line);
    if (name !== null) inside = header.test(name);
    else state = nextState(state, line);
    const comment = !state.string && /^[#;]/.test(line);
    if (line && !comment && (inside || MENTION.test(line) || PY_RUNNER_REQ.test(line))) lines.push(name !== null ? `[${name}]` : line);
  }
  return lines.length ? lines : null;
}

function sliceOf(name, text) {
  if (name === 'package.json') return packageSlice(text);
  if (Object.hasOwn(SECTIONS, name)) return sectionSlice(text, SECTIONS[name]);
  return runnerLockSlice(name, text.replace(BOM, ''));
}

/** The test-config slice of a manifest as a stable string, or null when it holds none. */
export function testConfigSlice(rel, text) {
  const slice = sliceOf(path.posix.basename(rel), text);
  return slice === null ? null : JSON.stringify(slice);
}
