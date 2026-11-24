import { failedLeaves, infraReason } from './failure-class.js';
import { controlActionFor } from './planes.js';

// CI repair with abstention (spec 007, RF-B7-6..RF-B7-9). Reads the output of
// a failed command gate and decides whether an unattended repair is worth
// suggesting: only a test, lint or type failure localized in files the issue
// touched. Infra, environment/dependency, flaky, outside-the-diff and
// control-plane failures are not; neither is a failure with no location in the
// repository or too many failing tests (low confidence). Abstaining and
// handing the evidence to a human beats a confident wrong patch.

const TAIL_LINES = 400;
const MAX_TESTS = 5;
const MAX_EVIDENCE = 3;

// A package or tool missing from the environment, not a bug in the diff. A
// relative or absolute module path is the code's own import: that is code.
const ENVIRONMENT = /Cannot find (?:module|package) '(?![./]|[A-Za-z]:[\\/])[^']+'|No module named|command not found|is not recognized as an internal or external command|npm ERR! code E(?:404|RESOLVE|NOTFOUND|INTEGRITY)|\bERESOLVE\b|Unsupported engine|cannot find package "[^"]+" in any of/i;

const LOCATION = /(?:file:\/\/\/?)?((?:[A-Za-z]:)?[\w@.+\-\\/]*[\w-]\.[A-Za-z]\w{0,5})(?::(\d+)(?::\d+)?|\((\d+),\d+\))/g;

// [pattern, kind]: group 1 is the failing test (or rule/code).
const TESTS = [
  [/^\s*not ok \d+ - (.+?)\s*$/, 'test'],
  [/^\s*✖ (?!failing tests)(.+?)(?: \([\d.]+m?s\))?\s*$/, 'test'],
  [/^\s*● (?!Console\b)(.+?)\s*$/, 'test'],
  [/^\s*(?:FAIL|×)\s+(.+? > .+?)(?: \d+m?s)?\s*$/, 'test'],
  [/^FAILED (\S+::\S+)/, 'test'],
  [/^\s*--- FAIL: (\S+)/, 'test']
];
const TSC = [/^(.+?\.[cm]?tsx?)\((\d+),\d+\): error (TS\d+)/, /^(.+?\.[cm]?tsx?):(\d+):\d+ - error (TS\d+)/];
const LINT_FILE = /^((?:[A-Za-z]:)?[^\s:]+\.[A-Za-z]\w{0,5})\s*$/;
const SKIPPED = /#\s*(?:SKIP|TODO)\b/i;
const LINT_ERROR =/^\s+(\d+):\d+\s+error\s+.+?\s{2,}([\w@/-]+)\s*$/;

const slash = (value) => String(value ?? '').split('\\').join('/');

/** Repository-relative path of an output path, or null when it is outside the repository. */
export function repoPath(file, root) {
  let rel = slash(file).replace(/^file:\/\/\/?/, '').replace(/\/{2,}/g, '/');
  const base = root ? slash(root).replace(/\/$/, '') : '';
  if (base && rel.toLowerCase().startsWith(`${base.toLowerCase()}/`)) rel = rel.slice(base.length + 1);
  if (base && /^\/[A-Za-z]:\//.test(rel) && rel.slice(1).toLowerCase().startsWith(`${base.toLowerCase()}/`)) rel = rel.slice(base.length + 2);
  rel = rel.replace(/^\.\//, '');
  if (/^(?:\/|[A-Za-z]:\/)/.test(rel) || rel.startsWith('node:') || rel.startsWith('internal/') || rel.includes('node_modules/')) return null;
  return rel;
}

/** Output of the failed leaves of a command gate (tail), or null when the gate carries none. */
export function failureOutput(check) {
  if (!check?.result) return null;
  const leaves = failedLeaves(check.command ?? check.name, check.result);
  const text = leaves.map(({ result }) => `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error ?? ''}`).join('\n');
  return text.split(/\r?\n/).slice(-TAIL_LINES).join('\n');
}

function pushLocation(found, file, line, root) {
  const rel = repoPath(file, root);
  if (!rel || !Number(line)) return;
  if (!found.some((item) => item.file === rel && item.line === Number(line))) found.push({ file: rel, line: Number(line) });
}

// One finding: its kind (first one wins), the test or rule, and a location.
function found(state, kind, name, location, root) {
  state.kind ??= kind;
  state.tests.add(name);
  if (location) pushLocation(state.locations, location[0], location[1], root);
}

// A tsc error or a lint error under the file line before it; true when it was one.
function scanCompiler(text, state, root) {
  const tsc = TSC.map((pattern) => text.match(pattern)).find(Boolean);
  if (tsc) return found(state, 'type', tsc[3], [tsc[1], tsc[2]], root) ?? true;
  const lint = text.match(LINT_ERROR);
  if (lint && state.lintFile) return found(state, 'lint', `lint ${lint[2]}`, [state.lintFile, lint[1]], root) ?? true;
  const file = text.match(LINT_FILE);
  if (file) state.lintFile = file[1];
  return false;
}

function scanLine(text, state, root) {
  if (scanCompiler(text, state, root)) return;
  const test = SKIPPED.test(text) ? null : TESTS.map(([pattern, kind]) => [text.match(pattern), kind]).find(([match]) => match);
  if (test) found(state, test[1], test[0][1].trim(), null, root);
  for (const match of text.matchAll(LOCATION)) pushLocation(state.locations, match[1], match[2] ?? match[3], root);
}

/** `{ kind, tests, locations }` read from a failure output. */
export function parseFailure(output, root) {
  const state = { kind: null, tests: new Set(), locations: [], lintFile: null };
  for (const text of String(output ?? '').split(/\r?\n/)) scanLine(text, state, root);
  return { kind: state.kind ?? 'test', tests: [...state.tests], locations: state.locations };
}

const at = (location) => `${location.file}:${location.line}`;
const inList = (list, file) => list.some((item) => item === file || item.endsWith(`/${file}`));

function verdict(eligible, reason, parsed, extra = {}) {
  const evidence = parsed.locations.slice(0, MAX_EVIDENCE).map(at);
  return { eligible, ...(reason ? { reason } : {}), kind: parsed.kind, test: parsed.tests[0] ?? null, tests: parsed.tests.length, evidence, ...extra };
}

function locate(parsed, scope) {
  const control = parsed.locations.map((location) => [location, controlActionFor(location.file)]).find(([, action]) => action);
  if (control) return verdict(false, `falha em arquivo do plano de controle (${control[0].file})`, parsed, { control: control[1], at: at(control[0]) });
  if (!scope.changed) return verdict(false, 'sem diff da issue para localizar a falha', parsed);
  const inside = parsed.locations.find((location) => inList(scope.changed, location.file) || inList(scope.reaching ?? [], location.file));
  if (!inside) return verdict(false, 'falha fora do diff da issue', parsed);
  return verdict(true, null, parsed, { at: at(inside) });
}

/**
 * Repair verdict of a failed command gate. `scope`: `{ root, changed, reaching, flaky }`
 * (`changed` null without git). `{ eligible, reason?, kind, test, at?, control?, evidence }`.
 */
export function repairPlan(check, scope = {}) {
  const output = failureOutput(check) ?? '';
  const parsed = parseFailure(output, scope.root);
  if (check?.failureClass === 'infra') return verdict(false, `infra: ${infraLabel(check)}`, parsed);
  if (ENVIRONMENT.test(output)) return verdict(false, 'ambiente/dependência ausente', parsed);
  if (scope.flaky) return verdict(false, 'instável: a mesma árvore já passou', parsed);
  if (!parsed.locations.length) return verdict(false, 'baixa confiança: nenhum arquivo:linha no repositório', parsed);
  if (parsed.tests.length > MAX_TESTS) return verdict(false, `baixa confiança: ${parsed.tests.length} testes falhando`, parsed);
  return locate(parsed, scope);
}

function infraLabel(check) {
  const reasons = failedLeaves(check.command ?? check.name, check.result).map((leaf) => infraReason(leaf.result)).filter(Boolean);
  return [...new Set(reasons)].join(', ') || check.message || check.name;
}
