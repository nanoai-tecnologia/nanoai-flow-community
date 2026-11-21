import path from 'node:path';
import { readText, exists } from './fs.js';
import { emittedTargets } from './emitters.js';
import { ruleEnabled } from './policy.js';
import { readSkills } from './skills.js';
import { isIgnored } from './git.js';

// Context gates (spec 006 front 2, blueprint P3). What the engine emits for the
// agent (AGENTS.md, CLAUDE.md, host rules, skills) is the stable prefix of every
// prompt. A date, an id or an absolute path in it changes the prefix between
// sessions or machines and throws the prompt cache away (cache reads cost ~0.1×).
// The same files must also stay short (an index, not a manual) and must not
// point at files that no longer exist.

const VOLATILE = [
  { kind: 'data/hora ISO', regex: /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g },
  { kind: 'UUID', regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { kind: 'hash', regex: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}\b/gi },
  { kind: 'timestamp', regex: /\b\d{10,13}\b/g },
  { kind: 'caminho absoluto', regex: /(?:\b[A-Za-z]:[\\/]|(?<![\w.~-])\/(?:Users|home|root|tmp|var|private|opt|mnt|srv)\/)[^\s`'")\]]*/g },
  { kind: 'contador', regex: /\b(?:run|build|execu[çc][ãa]o|itera[çc][ãa]o|turno|turn|sess[ãa]o|session|contador|counter)\s*(?:#|n[º°o]\.?)\s*\d+/gi }
];

const ruleOf = (quality, name) => (quality?.rules?.[name] && typeof quality.rules[name] === 'object' ? quality.rules[name] : {});
const listOf = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
const isSkillFile = (file) => /(^|\/)skills\//.test(file);

// Text the agent loads. Hook scripts and settings never reach the prompt.
export async function contextFiles(root) {
  const targets = (await emittedTargets(root)).filter((target) => !Buffer.isBuffer(target.content) && /\.(md|mdc|txt)$|(^|\/)\.rules$/.test(target.file));
  const files = [];
  for (const target of targets) {
    const full = path.join(root, target.file);
    const onDisk = (await exists(full)) ? await readText(full) : null;
    files.push({ file: target.file, content: target.content });
    if (onDisk !== null && onDisk !== target.content) files.push({ file: target.file, content: onDisk, onDisk: true });
  }
  return files;
}

export function volatileFindings(file, text, allowlist = []) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (allowlist.some((entry) => line.includes(entry))) return;
    for (const { kind, regex } of VOLATILE) {
      for (const match of line.matchAll(regex)) findings.push({ file, line: index + 1, kind, match: match[0] });
    }
  });
  return findings;
}

const dedupe = (findings) => [...new Map(findings.map((item) => [JSON.stringify(item), item])).values()];

export async function contextCacheGate(root, quality, files) {
  if (!ruleEnabled(quality, 'context_cache_stable', true)) return { name: 'context:cache-stable', status: 'passed' };
  const allowlist = listOf(ruleOf(quality, 'context_cache_stable').allowlist);
  const findings = dedupe((files ?? await contextFiles(root)).flatMap((item) => volatileFindings(item.file, item.content, allowlist)));
  return { name: 'context:cache-stable', status: findings.length ? 'failed' : 'passed', findings };
}

// A module is one file of the skill, SKILL.md included: SkillsBench measured
// focused skills (≤ 3 modules) beating exhaustive bundles.
export function budgetFindings(files, skills, limits) {
  const findings = [];
  for (const item of files.filter((entry) => !isSkillFile(entry.file) && !limits.allowlist.includes(entry.file))) {
    const lines = item.content.split(/\r?\n/).length - (item.content.endsWith('\n') ? 1 : 0);
    const bytes = Buffer.byteLength(item.content);
    if (lines > limits.maxLines) findings.push({ file: item.file, kind: 'linhas', value: lines, limit: limits.maxLines });
    if (bytes > limits.maxBytes) findings.push({ file: item.file, kind: 'bytes', value: bytes, limit: limits.maxBytes });
  }
  for (const skill of skills.filter((entry) => !limits.allowlist.includes(entry.name))) {
    if (skill.files.length > limits.maxModules) findings.push({ file: `.nano/model/skills/${skill.name}`, kind: 'módulos de skill', value: skill.files.length, limit: limits.maxModules });
  }
  return dedupe(findings);
}

export async function contextBudgetGate(root, quality, files) {
  if (!ruleEnabled(quality, 'context_budget', true)) return { name: 'context:budget', status: 'passed' };
  const rule = ruleOf(quality, 'context_budget');
  const number = (value, fallback) => (typeof value === 'number' && value > 0 ? value : fallback);
  const limits = { maxLines: number(rule.max_lines, 100), maxBytes: number(rule.max_bytes, 12000), maxModules: number(rule.max_skill_modules, 3), allowlist: listOf(rule.allowlist) };
  const findings = budgetFindings(files ?? await contextFiles(root), await readSkills(path.join(root, '.nano', 'model')), limits);
  return { name: 'context:budget', status: findings.length ? 'failed' : 'passed', findings };
}

const PLACEHOLDER = /[<>*{}$|]|NNN|\.\.\.|^~|^[a-z][\w+.-]*:/i;

// Paths a context file cites: relative markdown links and backticked paths
// that contain a slash. Placeholders (`specs/NNN-slug/`, `<id>`), globs and
// URLs are templates, not citations.
export function citedPaths(text) {
  const links = [...text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map((match) => match[1]);
  const ticks = [...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1]).filter((value) => value.includes('/') && /^[\w.-]/.test(value));
  return [...new Set([...links, ...ticks])].filter((value) => !PLACEHOLDER.test(value) && !path.isAbsolute(value));
}

// A path the project gitignores is a local artifact (`init` creates it, the
// checkout does not carry it): its absence is not a stale citation.
async function missing(root, file, cited) {
  const candidates = [path.join(root, cited), path.join(root, path.dirname(file), cited)];
  for (const candidate of candidates) {
    if (await exists(candidate)) return false;
  }
  return !(await isIgnored(root, cited));
}

// Without `.nano/model/rules.md` the emitted text is the engine default, which
// cites the contract `init` creates; that is the project's missing setup, not a
// stale citation, and doctor already reports it.
export async function contextFreshGate(root, quality, files) {
  if (!ruleEnabled(quality, 'context_fresh', true)) return { name: 'context:fresh', status: 'passed' };
  if (!(await exists(path.join(root, '.nano', 'model', 'rules.md')))) return { name: 'context:fresh', status: 'passed', message: 'sem .nano/model/rules.md: texto padrão do engine' };
  const allowlist = listOf(ruleOf(quality, 'context_fresh').allowlist);
  const findings = [];
  for (const item of files ?? await contextFiles(root)) {
    const source = isSkillFile(item.file) ? item.file.replace(/^.*?skills\//, '.nano/model/skills/') : item.file;
    for (const cited of citedPaths(item.content).filter((value) => !allowlist.includes(value))) {
      if (await missing(root, source, cited)) findings.push({ file: item.file, cited });
    }
  }
  const unique = dedupe(findings);
  return { name: 'context:fresh', status: unique.length ? 'failed' : 'passed', findings: unique };
}
