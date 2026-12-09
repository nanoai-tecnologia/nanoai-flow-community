import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, exists } from './fs.js';
import { globToRegex } from './scope.js';
import { STACK_DEFS } from './stack-defs.js';
import { GENERATED_DIRS } from './generated-dirs.js';

// Data-driven detection engine: no stack name lives here. Rules come from
// stack-defs.js + .nano/stacks.json (per-project extension, same format).

async function rootEntries(root) {
  try {
    return new Set(await fs.readdir(root));
  } catch {
    return new Set();
  }
}

async function ruleMatches(root, entries, rule) {
  if (!rule) return false;
  if (rule.always) return true;
  if (rule.anyOf) return anyMatch(root, entries, rule.anyOf);
  if (rule.allOf) return allMatch(root, entries, rule.allOf);
  if (rule.file) return exists(path.join(root, rule.file));
  if (rule.glob) return [...entries].some((name) => globToRegex(rule.glob).test(name));
  if (rule.fileContains) return fileContains(root, rule.fileContains);
  return false;
}

async function anyMatch(root, entries, rules) {
  for (const rule of rules) if (await ruleMatches(root, entries, rule)) return true;
  return false;
}

async function allMatch(root, entries, rules) {
  for (const rule of rules) if (!(await ruleMatches(root, entries, rule))) return false;
  return true;
}

async function fileContains(root, { file, pattern }) {
  const text = await readText(path.join(root, file), '');
  return text ? new RegExp(pattern, 'im').test(text) : false;
}

async function customStacks(root) {
  const file = path.join(root, '.nano', 'stacks.json');
  if (!(await exists(file))) return [];
  const parsed = JSON.parse(await readText(file));
  return Array.isArray(parsed) ? parsed : [];
}

function applySupersedes(matched) {
  return matched.filter((def) => !matched.some((other) => other !== def && (other.supersedes ?? []).includes(def.id)));
}

export async function detectStacks(root) {
  const defs = [...(await customStacks(root)), ...STACK_DEFS];
  const entries = await rootEntries(root);
  const matched = [];
  for (const def of defs) {
    if (await ruleMatches(root, entries, def.detect)) matched.push(def);
  }
  const surviving = applySupersedes(matched);
  const real = surviving.filter((def) => def.id !== 'generic');
  return (real.length ? real : surviving).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
}

export async function primaryStack(root) {
  const stacks = await detectStacks(root);
  return stacks[0] ?? null;
}

// Generated dirs (shared) plus the project-structure dirs a stack scan never
// descends into: the contract, docs, tests and specs are not app source.
const SKIP_DIRS = new Set([...GENERATED_DIRS, '.nano', 'docs', 'tests', 'specs']);
const DETAIL_CAP = 30;

async function subdirs(root, depth) {
  if (depth <= 0) return [];
  const out = [];
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const dirs = entries.filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of dirs) {
    const full = path.join(root, entry.name);
    out.push(full, ...(await subdirs(full, depth - 1)));
  }
  return out;
}

export async function detectStacksDetailed(root, depth = 2) {
  const results = [{ dir: '.', stacks: (await detectStacks(root)).map((s) => s.id) }];
  for (const dir of (await subdirs(root, depth)).slice(0, DETAIL_CAP)) {
    const stacks = await detectStacks(dir);
    const real = stacks.filter((s) => s.id !== 'generic');
    if (real.length) results.push({ dir: path.relative(root, dir).split(path.sep).join('/'), stacks: real.map((s) => s.id) });
  }
  return results;
}

export async function stackEntryPoints(root) {
  const found = [];
  for (const stack of await detectStacks(root)) {
    for (const entry of stack.entryPoints ?? []) {
      if (await exists(path.join(root, entry))) found.push({ stack: stack.id, file: entry });
    }
  }
  return found;
}
