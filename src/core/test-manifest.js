import path from 'node:path';

// Project manifests that also hold test-runner config (spec 007, RF-A5-1).
// `jest.setupFiles` in package.json or `addopts` under [tool.pytest.ini_options]
// change how the existing tests run as much as a jest.config.js or pytest.ini
// does, so that slice is an oracle. Dependencies, version and the other
// scripts stay code: an agent adds a dependency without asking a human.

const PACKAGE_KEYS = ['jest', 'mocha', 'ava', 'c8', 'nyc', 'vitest', 'tap', 'jasmine', 'karma', 'playwright', 'cypress'];
// `npm test` also runs pretest and posttest.
const TEST_SCRIPT = /^(pre|post)?(test|coverage)(:|$)/;
const SECTIONS = {
  'pyproject.toml': /^\[tool\.(pytest|coverage)(\.|\])/,
  'setup.cfg': /^\[(tool:pytest|pytest|coverage:[^\]]+)\]/
};

export const isManifest = (rel) => path.posix.basename(rel) === 'package.json' || path.posix.basename(rel) in SECTIONS;

function packageSlice(text) {
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    // Unreadable as JSON: no way to tell the slices apart, so all of it counts.
    return text.trim() ? { unparsable: text } : null;
  }
  const slice = Object.fromEntries(PACKAGE_KEYS.filter((key) => pkg?.[key] !== undefined).map((key) => [key, pkg[key]]));
  const scripts = Object.entries(pkg?.scripts ?? {}).filter(([name]) => TEST_SCRIPT.test(name)).sort(([a], [b]) => a.localeCompare(b));
  if (scripts.length) slice.scripts = Object.fromEntries(scripts);
  return Object.keys(slice).length ? slice : null;
}

// Lines of the matching sections, comments and blank lines dropped: editing a
// comment does not change how the tests run.
function sectionSlice(text, header) {
  const lines = [];
  let inside = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) inside = header.test(line);
    if (inside && line && !/^[#;]/.test(line)) lines.push(line);
  }
  return lines.length ? lines : null;
}

/** The test-config slice of a manifest as a stable string, or null when it holds none. */
export function testConfigSlice(rel, text) {
  const name = path.posix.basename(rel);
  const slice = name === 'package.json' ? packageSlice(text) : sectionSlice(text, SECTIONS[name]);
  return slice === null ? null : JSON.stringify(slice);
}
