import path from 'node:path';
import { readQuality, isCodeFile, excludePaths } from './policy.js';
import { readText } from './fs.js';
import { analyzableFiles } from './sources.js';
import { taskDiff, currentContent, addedLinesWithNumbers } from './diff.js';
import { blockIndex, clonesInChange, definedSymbols, reuseSignal } from './duplication.js';

// QG-03 — quality:duplication. Measures block duplication the change introduces
// and a reuse signal (calls in the added code to symbols the project already
// defines). Attacks the write-only pattern (GitClear: duplication +81%, reuse
// -35%). Opt-in: silent until quality.yml declares a `duplication` rule.
// Advisory by default; `mode: enforce` fails when new clones exceed `max_blocks`.

function parseRule(rule) {
  return {
    mode: rule?.mode === 'enforce' ? 'enforce' : 'advisory',
    maxBlocks: Number.isFinite(rule?.max_blocks) ? rule.max_blocks : 0,
    size: Number.isFinite(rule?.min_block_lines) ? Math.max(3, rule.min_block_lines) : 6,
    reuse: rule?.reuse !== false
  };
}

async function corpus(root, quality) {
  const files = (await analyzableFiles(root, excludePaths(quality))).filter(isCodeFile);
  // POSIX paths to match the git diff's `/`-separated file.path: a Windows `\`
  // key would never equal a changed block's own location, counting it as a clone.
  return Promise.all(files.map(async (file) => ({ file: path.relative(root, file).split(path.sep).join('/'), text: await readText(file) })));
}

async function changedClones(root, diff, size, index) {
  const clones = [];
  for (const file of diff.files) {
    if (!isCodeFile(file.path) || file.status === 'D') continue;
    const text = await currentContent(root, file.path);
    if (text === null) continue;
    const addedSet = file.status === 'A' ? null : new Set((await addedLinesWithNumbers(root, diff.base, file.path)).map((item) => item.line));
    clones.push(...clonesInChange(file.path, text, size, index, addedSet));
  }
  return clones;
}

async function reuseOf(root, diff, files) {
  const defined = definedSymbols(files);
  const added = [];
  for (const file of diff.files) {
    if (!isCodeFile(file.path) || file.status === 'D') continue;
    const lines = file.status === 'A' ? ((await currentContent(root, file.path)) ?? '').split(/\r?\n/) : (await addedLinesWithNumbers(root, diff.base, file.path)).map((item) => item.text);
    added.push(...lines);
  }
  return reuseSignal(added, defined);
}

export async function duplicationGate(root, options = {}) {
  const quality = await readQuality(root);
  const rule = quality?.rules?.duplication;
  if (!rule || !(rule.enabled ?? true)) return null;
  const policy = parseRule(rule);
  const diff = await taskDiff(root, options.base, options.memo);
  if (!diff) return { name: 'quality:duplication', mode: policy.mode, status: 'passed', message: 'sem git ou sem base: diff não medido' };
  const files = await corpus(root, quality);
  const clones = await changedClones(root, diff, policy.size, blockIndex(files, policy.size));
  const metrics = { clones: clones.length, maxBlocks: policy.maxBlocks, ...(policy.reuse ? await reuseOf(root, diff, files) : {}) };
  const over = clones.length > policy.maxBlocks;
  if (policy.mode === 'advisory') return { name: 'quality:duplication', mode: 'advisory', status: 'passed', metrics, advisories: clones };
  const gate = { name: 'quality:duplication', mode: 'enforce', status: over ? 'failed' : 'passed', metrics, violations: over ? clones : [] };
  return over ? { ...gate, fix: clones.slice(0, 3).map((clone) => `${clone.file}:${clone.startLine}-${clone.endLine}: bloco duplicado de ${clone.duplicatedAt[0].file}:${clone.duplicatedAt[0].startLine} — extraia e reutilize`) } : gate;
}
