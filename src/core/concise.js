// `detail: "concise"` projections (spec 005, RF-04..RF-06). Concise keeps the
// status, what failed and the actionable gaps; it drops what passed and swaps
// long lists for counts. `full` is the 1.5.0 payload untouched (plus `next`).

export const DETAILS = ['concise', 'full'];

export function detailOf(value) {
  if (value === undefined || value === null || value === '') return 'concise';
  if (!DETAILS.includes(value)) throw new Error(`detail inválido: ${value}. Aceitos: ${DETAILS.join(', ')}`);
  return value;
}

const count = (value) => (Array.isArray(value) ? value.length : 0);

function failedEntry(check) {
  const entry = { name: check.name, ...(check.message ? { message: check.message } : {}), ...(check.failureClass ? { failureClass: check.failureClass } : {}), ...(check.fix ? { fix: check.fix } : {}), ...(check.untrusted ? { untrusted: true } : {}) };
  if (Array.isArray(check.findings) && check.findings.length) entry.findings = check.findings.length;
  if (Array.isArray(check.violations) && check.violations.length) entry.violations = check.violations.slice(0, 3);
  return entry;
}

export function conciseCheck(result) {
  const checks = result.checks ?? [];
  const failed = checks.filter((check) => check.status === 'failed');
  const warnings = checks.filter((check) => check.status === 'warning').map((check) => check.name);
  return {
    schemaVersion: result.schemaVersion, status: result.status, exitCode: result.exitCode,
    projectCommandsRun: result.projectCommandsRun,
    // Spec 006: the affected mode must stay visible, or a subset run reads as full.
    ...(result.affected ? { affected: result.affected } : {}),
    // Spec 007, B1: a reused result must not read as a fresh run.
    ...(result.cached ? { cached: result.cached.map((item) => ({ command: item.command, at: item.at })) } : {}),
    // CI round with a remote SCM: which provider answered, or what would enable it.
    ...(result.remoteCi ? { remoteCi: result.remoteCi } : {}),
    summary: { total: checks.length, failed: failed.length, warnings: warnings.length },
    failed: failed.map(failedEntry),
    ...(warnings.length ? { warnings } : {})
  };
}

export function conciseDoctor(doctor) {
  const { checks, advisories, ...rest } = doctor;
  return { ...rest, ...(count(advisories) ? { advisories: count(advisories) } : {}) };
}

export function conciseOverview(data) {
  const { tree, stacksDetailed, routes, scripts, entryPoints, generatedAt, ...rest } = data;
  return {
    ...rest,
    entryPoints: (entryPoints ?? []).slice(0, 5).map((entry) => entry.file),
    counts: { entryPoints: count(entryPoints), routes: count(routes), scripts: count(scripts), tree: count(tree), subprojects: count(stacksDetailed) }
  };
}

// Spec 007 RF-B4-3: concise seed = path, bytes and reason; the ordering rule only in full.
function conciseSeed(seed) {
  const slim = ({ path, bytes, reason }) => ({ path, bytes, reason });
  const { order, ...rest } = seed;
  return { ...rest, files: (seed.files ?? []).map(slim), omitted: (seed.omitted ?? []).map(slim) };
}

export function conciseStart(report) {
  const { protocol, files, ...rest } = report;
  return { ...rest, gaps: (report.gaps ?? []).map(({ evidence, ...gap }) => gap), ...(report.seed ? { seed: conciseSeed(report.seed) } : {}) };
}

// Spec 007, RF-A3-3: fields that change on every call. They go last in each
// object so the bytes before them repeat between answers (prompt cache).
export const VOLATILE_KEYS = ['at', 'ms', 'durationMs', 'queuedMs', 'timeoutExtendedS'];
const VOLATILE = new Set(VOLATILE_KEYS);

const isPlainObject = (value) => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Copy of `value` with every plain object's keys sorted and the volatile ones
// moved to the end (in VOLATILE_KEYS order). Arrays keep their order.
export function stableOrder(value) {
  if (Array.isArray(value)) return value.map(stableOrder);
  if (!isPlainObject(value)) return value;
  const keys = Object.keys(value);
  const ordered = [...keys.filter((key) => !VOLATILE.has(key)).sort(), ...VOLATILE_KEYS.filter((key) => keys.includes(key))];
  return Object.fromEntries(ordered.map((key) => [key, stableOrder(value[key])]));
}

// Spec 007, token economy: the receipt the agent gets back over MCP. The full
// receipt (cache, gates, in-toto, its own decisions echoed) is ~6 KB and was
// written into the context of every task; the agent needs the verdict, what
// failed and where the receipt lives. `detail: "full"` keeps everything.
// Dropped here (kept by `detail: "full"`): cache entries, capabilities, the
// harness manifest, in-toto digests, the checkpoint and the decisions the
// agent itself sent (only their count stays).
const RECEIPT_KEYS = ['schemaVersion', 'status', 'issue', 'tier', 'receiptId', 'headSha', 'exitCode', 'projectCommandsRun', 'usage', 'usageReason'];
const FIX_LINES = 3;
const FIX_MAX = 160;
const clipFix = (fix) => fix?.slice(0, FIX_LINES).map((line) => (line.length > FIX_MAX ? `${line.slice(0, FIX_MAX - 1)}…` : line));

export function conciseReceipt(result) {
  const summary = result.summary;
  const kept = Object.fromEntries(RECEIPT_KEYS.filter((key) => summary[key] !== undefined && summary[key] !== null).map((key) => [key, summary[key]]));
  const failed = (summary.checks ?? []).filter((check) => check.status === 'failed').map((check) => failedEntry({ ...check, fix: clipFix(check.fix) }));
  const { checks, humanSteps, gateFailures } = summary.autonomy ?? {};
  const autonomy = summary.autonomy ? { autonomy: { checks, humanSteps, ...(gateFailures ? { gateFailures } : {}) } } : {};
  const signature = result.signature ? { signature: result.signature } : {};
  return { dir: result.dir, ...signature, summary: { ...kept, failed, ...autonomy, decisions: (summary.decisions ?? []).length }, ...(result.next ? { next: result.next } : {}) };
}
