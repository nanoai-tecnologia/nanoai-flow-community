import path from 'node:path';
import { promises as fs } from 'node:fs';
import { isTestFile } from './tamper.js';
import { isManifest, testConfigSlice } from './test-manifest.js';

// Files the test config points to — jest setupFiles/globalSetup, a mocha
// `require`, `node --import ./preload.mjs --test`, a pytest `-p` plugin, the
// tsconfig ts-jest reads — change every existing test as much as the config
// does, so they are oracles whole, wherever they live (also under build/ or
// dist/, which the walk skips). So are the configs a runner reads on its own
// once it is in use: babel config under jest (babel-jest), .swcrc under
// @swc/jest, tsconfig.json under ts-jest/ts-node, a vite config naming vitest.
// Package names the setup loads (preset, testEnvironment, `--require tsx`) go
// to the runner fingerprint (oracle-runners.js). Everything is read from test
// configs, the manifests' test slices and the catalog's test commands — never
// from a manifest's other keys. Known limit: one level, a file imported by a
// setup file does not count.

const ROOT_DIR = /["'`](<rootDir>\/[^"'`\s*?{}]+)["'`]/g;
const RELATIVE = /(?:^|[\s"'`=,:([])(\.{1,2}\/[^\s"'`,)\]}*?]+)/g;
const PLUGIN = /(?:^|[\s"'[,])-p\s*["']?([A-Za-z_][\w.]*)/g;
const PYTEST_PLUGINS = /pytest_plugins\s*=\s*([^\n]+)/g;
const FLAG = /(?:^|[\s"'])(?:-c|--config|--rootdir|--require|-r|--import|--loader|--experimental-loader|-P|--plugin)[=\s]+["']?([^\s"']+)/g;
const QUOTED = /["'`]([^"'`\s]+)["'`]/g;
const PACKAGE = /^(?:@[\w.-]+\/)?[\w][\w.-]*$/;
const ENVIRONMENT = /["']?testEnvironment["']?\s*:\s*["']([\w-]+)["']/g;
const COMMAND_WORD = /^[\w./-]+\.\w+$/;
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.json', '.py', '/index.js', '/index.ts', '/__init__.py'];
const BABEL = ['babel.config.js', 'babel.config.cjs', 'babel.config.mjs', 'babel.config.json', 'babel.config.cts', '.babelrc', '.babelrc.json', '.babelrc.js', '.babelrc.cjs', '.babelrc.mjs'];
const VITE = ['vite.config.js', 'vite.config.ts', 'vite.config.mjs', 'vite.config.mts', 'vite.config.cjs', 'vite.config.cts'];
const VITEST = /\btest\s*:|\bvitest\b/;

const read = (root, rel) => fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
const isFile = (file) => fs.stat(file).then((stat) => stat.isFile(), () => false);
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

// Root-relative POSIX path of `spec` seen from `dir`, or null outside the root.
function inside(dir, spec) {
  const rel = path.posix.normalize(spec.startsWith('<rootDir>/') ? path.posix.join(dir, spec.slice(10)) : path.posix.join(dir, spec));
  return rel.startsWith('..') || path.posix.isAbsolute(rel) ? null : rel.replace(/^\.\//, '');
}

async function resolveFile(root, rel) {
  if (!rel) return null;
  for (const ext of EXTENSIONS) if (await isFile(path.join(root, rel + ext))) return rel + ext;
  return null;
}

// `a.b` (pytest module) → its path under the root.
const modulePath = (name) => name.split('.').join('/');

function specsOf(text, dir) {
  const specs = [...text.matchAll(ROOT_DIR), ...text.matchAll(RELATIVE)].map((match) => inside(dir, match[1]));
  for (const match of text.matchAll(FLAG)) specs.push(inside(dir, match[1]));
  for (const match of text.matchAll(PLUGIN)) specs.push(modulePath(match[1]));
  for (const match of text.matchAll(PYTEST_PLUGINS)) specs.push(...[...match[1].matchAll(/["']([\w.]+)["']/g)].map((name) => modulePath(name[1])));
  return specs;
}

function packagesOf(text) {
  const names = [...text.matchAll(QUOTED), ...text.matchAll(FLAG)].map((match) => match[1]).filter((name) => PACKAGE.test(name));
  for (const match of text.matchAll(ENVIRONMENT)) names.push(`jest-environment-${match[1]}`);
  return names;
}

// [{ dir, text }] the paths are read from: configs whole, manifests by slice.
async function sources(root, walked, commandText) {
  const out = [{ dir: '', text: commandText }];
  for (const rel of walked) {
    if (isTestFile(rel) && !rel.endsWith('conftest.py')) continue;
    const text = await read(root, rel);
    const slice = text !== null && isManifest(rel) ? testConfigSlice(rel, text) : text;
    const dir = path.posix.dirname(rel);
    if (slice) out.push({ dir: dir === '.' ? '' : dir, text: slice });
  }
  return out;
}

async function conditional(root, text, dirs) {
  const out = [];
  if (/\bjest\b/.test(text)) out.push(...BABEL);
  if (/@swc\/jest|\bswc\b/.test(text)) out.push('.swcrc');
  if (/\bts-(?:jest|node)\b/.test(text)) out.push('tsconfig.json');
  for (const dir of dirs) for (const name of VITE) if (VITEST.test((await read(root, join(dir, name))) ?? '')) out.push(join(dir, name));
  return out;
}

/** `{ files, packages }`: root-relative files the test setup points to or reads, existing only, and package names it loads. */
export async function referencedFiles(root, walked, commandText) {
  const all = await sources(root, walked.filter((rel) => !rel.startsWith('.nano/')), commandText);
  const text = all.map((source) => source.text).join('\n');
  const words = commandText.split(/\s+/).map((word) => word.replace(/^['"]|['"]$/g, '')).filter((word) => COMMAND_WORD.test(word));
  const specs = [...all.flatMap((source) => specsOf(source.text, source.dir)), ...words.map((word) => inside('', word))];
  specs.push(...await conditional(root, text, new Set(['', ...all.map((source) => source.dir)])));
  const found = new Set();
  for (const spec of specs) {
    const rel = await resolveFile(root, spec);
    if (rel) found.add(rel);
  }
  return { files: [...found].sort(), packages: [...new Set(packagesOf(text))] };
}
