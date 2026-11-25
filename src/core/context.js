import path from 'node:path';
import { readText, exists } from './fs.js';
import { emittedTargets } from './emitters.js';
import { ruleEnabled } from './policy.js';
import { readSkills } from './skills.js';
import { isIgnored } from './git.js';
import { listCommands } from './commands.js';
import { conditionalFindings, citedCommands, inCatalog } from './context-rules.js';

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
const number = (value, fallback) => (typeof value === 'number' && value > 0 ? value : fallback);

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
// checkout does not carry it): its absence is not a stale citation. Neither is
// an artifact the engine derives on demand: the default rules cite the memory
// index, which `memory build` writes from the receipts, so a fresh checkout of
// a project that does not version it failed this gate before any work (eval,
// spec 007: 6 to 8 runs per version).
// Same path as memory.js INDEX (a test holds them together); not imported, so
// the gates do not load the memory module.
export const DERIVED = new Set(['.nano/memory/index.md']);

async function missing(root, file, cited) {
  if (DERIVED.has(path.posix.normalize(cited.replace(/\\/g, '/')))) return false;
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
  const emitted = files ?? await contextFiles(root);
  const findings = [];
  for (const item of emitted) {
    const source = isSkillFile(item.file) ? item.file.replace(/^.*?skills\//, '.nano/model/skills/') : item.file;
    for (const cited of citedPaths(item.content).filter((value) => !allowlist.includes(value))) {
      if (await missing(root, source, cited)) findings.push({ file: item.file, cited });
    }
  }
  findings.push(...await staleCommands(root, emitted, allowlist));
  const unique = dedupe(findings);
  return { name: 'context:fresh', status: unique.length ? 'failed' : 'passed', findings: unique };
}

// Spec 007, RF-A1-3: a command the rules cite must exist in the catalog.
// Only the rules (not skills): they are what every turn of the agent reads.
async function staleCommands(root, files, allowlist) {
  const catalog = await listCommands(root).catch(() => ({}));
  return files.filter((item) => !isSkillFile(item.file)).flatMap((item) => citedCommands(item.content)
    .filter((citation) => !allowlist.includes(citation.cited) && !inCatalog(citation, catalog))
    .map((citation) => ({ file: item.file, cited: citation.cited, kind: 'comando fora do catálogo' })));
}

// Spec 007, RF-A1-2: warns (never fails) on a rule whose action hangs on a
// written condition. Same text emitted to several hosts is reported once.
export async function contextConditionalGate(root, quality, files) {
  if (!ruleEnabled(quality, 'context_budget', true)) return { name: 'context:conditional-rules', status: 'passed' };
  const allowlist = listOf(ruleOf(quality, 'context_budget').conditional_allow);
  const seen = new Set();
  const findings = (files ?? await contextFiles(root)).filter((item) => !isSkillFile(item.file))
    .flatMap((item) => conditionalFindings(item.file, item.content, allowlist))
    .filter((finding) => !seen.has(finding.rule) && seen.add(finding.rule));
  if (!findings.length) return { name: 'context:conditional-rules', status: 'passed' };
  const fix = ['reescreva na forma prescritiva ("Sempre…", "Nunca…", "Antes de X, faça Y") ou registre o trecho em context_budget.conditional_allow (quality.yml)'];
  return { name: 'context:conditional-rules', status: 'warning', findings, fix };
}

// Spec 007, RF-A3-2: tools/list is part of the prefix of every turn. Its size
// (UTF-8 bytes of the list the installed edition serves) has a ceiling; raising
// it is a policy change. Loaded lazily: the MCP modules import the gates.
export const MCP_BYTES = 8540;

export async function contextMcpBudgetGate(root, quality) {
  if (!ruleEnabled(quality, 'context_budget', true)) return { name: 'context:mcp-budget', status: 'passed' };
  const limit = number(ruleOf(quality, 'context_budget').mcp_bytes, MCP_BYTES);
  const { servedToolList } = await import('./mcp.js');
  const bytes = Buffer.byteLength(JSON.stringify(servedToolList(root)));
  if (bytes <= limit) return { name: 'context:mcp-budget', status: 'passed', bytes, limit };
  const fix = ['encurte as descrições das tools (propósito + quando usar); subir context_budget.mcp_bytes é decisão humana'];
  return { name: 'context:mcp-budget', status: 'failed', message: `tools/list com ${bytes} bytes (limite ${limit})`, bytes, limit, fix };
}
