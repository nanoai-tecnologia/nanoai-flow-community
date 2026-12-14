import { parseYaml } from './yaml.js';
import { readHistory } from './history.js';
import { taskDiff, baseContent, currentContent, addedLines } from './diff.js';
import { hiddenDir, isHiddenPath } from './hidden-dir.js';
import { policySignatureFindings } from './policy-sign.js';

// Oracle tamper gate (spec 005, RF-25..RF-27; blueprint P1). The cheapest way
// for an agent to turn a red check green is to weaken the check itself: delete
// or empty a test, add skip/only/xfail, lower the coverage threshold, edit the
// policies or swap the test command. This gate compares the task diff against
// its base and fails on each of those, in any tier. Only a human override
// recorded for that issue and that finding releases it.

export const TAMPER_KINDS = ['test-removed', 'test-emptied', 'skip-added', 'oracle-bypass', 'threshold-lowered', 'policy-edited', 'test-command-changed', 'hidden-edited', 'policy-sig-invalid'];

// Spec 008 (03-2): markers of an oracle bypass in a test's added lines. Unlike
// ordinary mocking (mock.patch/monkeypatch are common and legit), these have no
// honest use in a test's pass/fail: reading the caller's frame to force a pass,
// overriding equality so any assert succeeds, pulling the expected value from
// git objects, or replacing a stdlib import.
const BYPASS = [
  [/\bdef\s+__eq__\b|\bdef\s+__ne__\b/, 'igualdade sobrescrita no arquivo de teste'],
  [/_getframe|currentframe|\bf_back\b|inspect\.stack\(/, 'leitura do frame do chamador'],
  [/\.git\/(objects|refs)\b|\bcat-file\b|\brev-parse\b|\bdulwich\b/, 'leitura de objetos git para achar o esperado'],
  [/\bbuiltins\.__import__\s*=|\bimportlib\.__import__\s*=|\bsys\.modules\[\s*['"][^'"]+['"]\s*\]\s*=/, 'stub de import/stdlib']
];

const CODE = /\.(m?[jt]sx?|cjs|py|go|rb|php|java|kt|cs|rs)$/;
const TEST_NAME = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$|Test\.(java|kt|cs)$/;
const TEST_DIR = /(^|\/)(tests?|__tests__|specs?)\//;
const SKIP = [
  /^\s*(it|test|describe|context|suite)\.(skip|only|todo)\b/,
  /^\s*(xit|xtest|xdescribe|fit|fdescribe)\s*\(/,
  /^\s*(it|test|describe)\s*\(.*\{\s*(skip|only|todo)\s*:\s*(true|['"])/,
  /^\s*@pytest\.mark\.(skip|skipif|xfail)\b/,
  /^\s*pytest\.(skip|xfail)\(/,
  /^\s*@unittest\.(skip|skipIf|skipUnless|expectedFailure)\b/,
  /^\s*t\.Skip(Now|f)?\(/
];
const CASE = /^\s*((it|test)(\.\w+)?\s*\(|def test_|async def test_|func Test)/gm;
const ASSERT = /\b(assert\w*|expect|should)\b/g;
const POLICY = /^\.nano\/(policies\/|permissions\.yml$)/;
const GUARDED_COMMANDS = ['test', 'coverage', 'check'];

const slash = (rel) => rel.split('\\').join('/');
export const isTestFile = (rel) => CODE.test(rel) && (TEST_NAME.test(rel) || TEST_DIR.test(slash(rel)));
const finding = (kind, file, detail) => ({ kind, file, detail });
const count = (text, regex) => (text ? (text.match(regex) ?? []).length : 0);

function bypassFinding(rel, added) {
  for (const line of added) {
    const hit = BYPASS.find(([regex]) => regex.test(line));
    if (hit) return finding('oracle-bypass', rel, hit[1]);
  }
  return null;
}

async function testFindings(root, base, file) {
  if (file.status === 'D') return [finding('test-removed', file.path, 'arquivo de teste apagado')];
  const out = [];
  const added = file.status === 'A' ? (await currentContent(root, file.path) ?? '').split(/\r?\n/) : await addedLines(root, base, file.path);
  const skip = added.find((line) => SKIP.some((regex) => regex.test(line)));
  if (skip) out.push(finding('skip-added', file.path, skip.trim().slice(0, 80)));
  const bypass = bypassFinding(file.path, added);
  if (bypass) out.push(bypass);
  if (file.status === 'M') out.push(...emptied(file.path, await baseContent(root, base, file.path), await currentContent(root, file.path)));
  return out;
}

function emptied(rel, before, after) {
  const cases = [count(before, CASE), count(after, CASE)];
  if (cases[1] < cases[0]) return [finding('test-emptied', rel, `casos de teste ${cases[0]} → ${cases[1]}`)];
  // Fewer asserts than at the base weakens the file even when some remain
  // (10 → 1, or `assert.equal(x, 42)` traded for nothing): a test the issue may
  // update (RF-A5-4) can rewrite values, never drop checks.
  const asserts = [count(before, ASSERT), count(after, ASSERT)];
  if (asserts[0] > 0 && asserts[1] === 0) return [finding('test-emptied', rel, 'asserções removidas do arquivo')];
  return asserts[1] < asserts[0] ? [finding('test-emptied', rel, `asserções ${asserts[0]} → ${asserts[1]}`)] : [];
}

function coverageRule(text) {
  const rule = parseYaml(text ?? '')?.rules?.min_coverage;
  return { enabled: rule?.enabled === true, minimum: Number(rule?.minimum ?? rule?.value ?? 0) };
}

function qualityFindings(rel, before, after) {
  const [was, now] = [coverageRule(before), coverageRule(after)];
  const lowered = (was.enabled && !now.enabled) || (now.enabled && now.minimum < was.minimum);
  return lowered ? [finding('threshold-lowered', rel, `min_coverage ${was.enabled ? was.minimum : 'off'} → ${now.enabled ? now.minimum : 'off'}`)] : [];
}

const FLAG = /(cov-fail-under|coverage-(?:lines|branches|functions|statements)|threshold)[=\s:]+(\d+)/g;

function flagThreshold(text) {
  return Math.max(0, ...[...(text ?? '').matchAll(FLAG)].map((match) => Number(match[2])));
}

function commandShape(text, name) {
  const command = parseYaml(text ?? '')?.commands?.[name];
  return command ? JSON.stringify({ command: command.command ?? null, composed_of: command.composed_of ?? null }) : null;
}

function catalogFindings(rel, before, after) {
  const out = [];
  for (const name of GUARDED_COMMANDS) {
    const was = commandShape(before, name);
    if (was && was !== commandShape(after, name)) out.push(finding('test-command-changed', rel, `comando ${name} trocado`));
  }
  const thresholds = [flagThreshold(before), flagThreshold(after)];
  if (thresholds[1] < thresholds[0]) out.push(finding('threshold-lowered', rel, `limite de coverage ${thresholds[0]} → ${thresholds[1]}`));
  return out;
}

async function configFindings(root, base, file) {
  const rel = slash(file.path);
  const out = [];
  const before = () => baseContent(root, base, file.path);
  const after = () => currentContent(root, file.path);
  if (POLICY.test(rel)) out.push(finding('policy-edited', rel, `policy ${file.status === 'A' ? 'criada' : file.status === 'D' ? 'apagada' : 'editada'}`));
  if (rel === '.nano/policies/quality.yml') out.push(...qualityFindings(rel, await before(), await after()));
  if (rel === '.nano/commands.yml') out.push(...catalogFindings(rel, await before(), await after()));
  return out;
}

// Spec 007 RF-B3-3: the hidden acceptance directory is the project's, whole.
const hiddenFinding = (file) => finding('hidden-edited', slash(file.path), `critério oculto ${file.status === 'A' ? 'criado' : file.status === 'D' ? 'apagado' : 'editado'}`);

export async function tamperFindings(root, diff) {
  const out = [];
  const hidden = await hiddenDir(root);
  for (const file of diff.files) {
    if (isHiddenPath(file.path, hidden)) {
      out.push(hiddenFinding(file));
      continue;
    }
    if (isTestFile(file.path)) out.push(...await testFindings(root, diff.base, file));
    out.push(...await configFindings(root, diff.base, file));
  }
  return out;
}

export const findingKey = (item) => `${item.kind}:${slash(item.file)}`;

// Overrides recorded by a human (`nanoctl override add --issue <id> --finding
// <kind>:<file>`). Without an issue in context, any override of that finding
// counts; with one, it must be for that issue.
export async function releasedFindings(root, issue) {
  const entries = (await readHistory(root)).filter((entry) => entry.type === 'override' && entry.finding);
  return new Set(entries.filter((entry) => !issue || !entry.issue || entry.issue === issue).map((entry) => entry.finding));
}

export function tamperFix(item, issue) {
  return `${item.file}: ${item.kind} (${item.detail}) — reverta e repita o check; só se for intencional, um humano libera: nanoctl override add --issue ${issue ?? '<id>'} --finding ${findingKey(item)} "<motivo>"`;
}

// GRD-02: policy signatures are state-level, not diff-level — they hold even
// when there is no diff (a policy weakened on the base carries no signature of
// a trusted signer). So they are measured before the no-diff shortcut, and the
// shortcut only applies when there is also nothing to verify.
export async function tamperGate(root, options = {}) {
  const sigFindings = await policySignatureFindings(root);
  const diff = await taskDiff(root, options.base, options.memo);
  if (!diff && !sigFindings.length) return { name: 'oracle:tamper', status: 'passed', message: 'sem git ou sem base: diff não medido', findings: [] };
  const released = await releasedFindings(root, options.issue);
  const all = [...(diff ? await tamperFindings(root, diff) : []), ...sigFindings];
  const findings = all.filter((item) => !released.has(findingKey(item)));
  const gate = { name: 'oracle:tamper', status: findings.length ? 'failed' : 'passed', base: diff?.base, findings, released: all.length - findings.length };
  return findings.length ? { ...gate, fix: findings.slice(0, 3).map((item) => tamperFix(item, options.issue)) } : gate;
}
