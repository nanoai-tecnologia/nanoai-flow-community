import path from 'node:path';
import { promises as fs } from 'node:fs';
import { isTestFile } from './tamper.js';
import { isManifest, testConfigSlice } from './test-manifest.js';

// Files the test config points to — jest setupFiles/globalSetup, a mocha
// `require`, a pytest `-p` plugin, the tsconfig ts-jest reads — change every
// existing test as much as the config does, so they are oracles whole,
// wherever they live (also under build/ or dist/, which the walk skips). So are
// the configs a runner reads on its own once it is in use: babel config under
// jest (babel-jest), tsconfig.json under ts-jest/ts-node, vite.config with a
// vitest `test` block. Paths are read from test configs, the manifests' test
// slices and the catalog's test commands — never from a manifest's other keys.

const QUOTED = /["'`]((?:\.{1,2}\/|<rootDir>\/)[^"'`\s*?{}]+)["'`]/g;
const PLUGIN = /(?:^|[\s"'[,])-p\s*["']?([A-Za-z_][\w.]*)/g;
const PYTEST_PLUGINS = /pytest_plugins\s*=\s*([^\n]+)/g;
const CONFIG_FLAG = /(?:^|\s)(?:-c|--config|--rootdir|--require|-r)[=\s]+["']?([^\s"']+)/g;
const COMMAND_WORD = /^[\w./-]+\.\w+$/;
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.json', '.py', '/index.js', '/index.ts', '/__init__.py'];
const BABEL = ['babel.config.js', 'babel.config.cjs', 'babel.config.mjs', 'babel.config.json', 'babel.config.cts', '.babelrc', '.babelrc.json', '.babelrc.js', '.babelrc.cjs', '.babelrc.mjs'];
const VITE = ['vite.config.js', 'vite.config.ts', 'vite.config.mjs', 'vite.config.mts', 'vite.config.cjs', 'vite.config.cts'];
const VITEST_BLOCK = /\btest\s*:\s*\{/;

const read = (root, rel) => fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
const isFile = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);

// Root-relative POSIX path of `spec` seen from `dir`, or null outside the root.
function inside(dir, spec) {
  const rel = path.posix.normalize(spec.startsWith('<rootDir>/') ? path.posix.join(dir, spec.slice(10)) : path.posix.join(dir, spec));
  return rel.startsWith('..') || path.posix.isAbsolute(rel) ? null : rel.replace(/^\.\//, '');
}

async function resolveFile(root, rel) {
  if (rel === null) return null;
  for (const ext of EXTENSIONS) if (await isFile(path.join(root, rel + ext))) return rel + ext;
  return null;
}

// `a.b` (pytest module) → candidate paths of that module under the root.
const modulePath = (name) => name.split('.').join('/');

function specsOf(text, dir) {
  const specs = [...text.matchAll(QUOTED)].map((match) => inside(dir, match[1]));
  for (const match of text.matchAll(CONFIG_FLAG)) specs.push(inside(dir, match[1]));
  for (const match of text.matchAll(PLUGIN)) specs.push(modulePath(match[1]));
  for (const match of text.matchAll(PYTEST_PLUGINS)) specs.push(...[...match[1].matchAll(/["']([\w.]+)["']/g)].map((name) => modulePath(name[1])));
  return specs;
}

// [{ dir, text }] the paths are read from: configs whole, manifests by slice.
async function sources(root, walked, commandText) {
  const out = [{ dir: '', text: commandText }];
  for (const rel of walked) {
    if (isTestFile(rel) && !rel.endsWith('conftest.py')) continue;
    const text = await read(root, rel);
    const slice = text !== null && isManifest(rel) ? testConfigSlice(rel, text) : text;
    if (slice) out.push({ dir: path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel), text: slice });
  }
  return out;
}

async function conditional(root, text) {
  const out = [];
  if (/\bjest\b/.test(text)) out.push(...BABEL);
  if (/\bts-(?:jest|node)\b/.test(text)) out.push('tsconfig.json');
  for (const rel of VITE) if (VITEST_BLOCK.test((await read(root, rel)) ?? '')) out.push(rel);
  return out;
}

/** Root-relative files the test setup points to or reads implicitly, existing only. */
export async function referencedFiles(root, walked, commandText) {
  const found = new Set();
  const all = await sources(root, walked.filter((rel) => !rel.startsWith('.nano/')), commandText);
  const words = commandText.split(/\s+/).map((word) => word.replace(/^['"]|['"]$/g, '')).filter((word) => COMMAND_WORD.test(word));
  const specs = [...all.flatMap(({ text, dir }) => specsOf(text, dir)), ...words.map((word) => inside('', word))];
  specs.push(...await conditional(root, all.map(({ text }) => text).join('\n')));
  for (const spec of specs) {
    const rel = await resolveFile(root, spec);
    if (rel) found.add(rel);
  }
  return [...found].sort();
}
