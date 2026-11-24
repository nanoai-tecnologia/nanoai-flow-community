// Receipt format (spec 006, frente 5; RF-27, RF-28, RF-21): command output is
// cut to its last 40 lines with the count of what was dropped, decisions given
// by the agent become `agent-decisions.md`, and each receipt is one compact
// JSONL line. No tabular/TOON format: compact JSON only (ADR 0010).

export const TAIL_LINES = 40;
// A failing command in the JSONL line keeps a shorter tail than the folder
// receipt (RF-28 vs RF-27, CA-22: line <= 20% of the folder bytes). Measured on
// the engine repo with a failing check of ~500 stdout lines: a 40-line tail put
// the line at ~22% of the folder; 20 lines brings it to ~18%. Runners print
// what matters to a failure (assertion, stack, summary) in their last lines, so
// 20 still carries the diagnosis; layout dir/both keep the 40-line checks.json
// and `detail: "full"` keeps the whole output there.
export const LINE_TAIL_LINES = 20;
export const LAYOUTS = ['jsonl', 'dir', 'both'];
const STREAMS = ['stdout', 'stderr'];

export function tail(text, max = TAIL_LINES) {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const omitted = Math.max(0, lines.length - max);
  return { text: lines.slice(omitted).join('\n'), omitted };
}

// Cutting an output that was already cut adds to the lines omitted before, so
// `omittedLines` always counts against the original output.
function truncateStreams(value, max) {
  const out = { ...value };
  const omittedLines = { ...(value.omittedLines ?? {}) };
  for (const stream of STREAMS) {
    if (typeof value[stream] !== 'string') continue;
    const cut = tail(value[stream], max);
    out[stream] = cut.text;
    if (cut.omitted) omittedLines[stream] = (omittedLines[stream] ?? 0) + cut.omitted;
  }
  return Object.keys(omittedLines).length ? { ...out, omittedLines } : out;
}

// Walks any payload (check result, receipt) and cuts every stdout/stderr.
export function truncateOutputs(value, max = TAIL_LINES) {
  if (Array.isArray(value)) return value.map((item) => truncateOutputs(item, max));
  if (!value || typeof value !== 'object') return value;
  const walked = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncateOutputs(item, max)]));
  return STREAMS.some((stream) => typeof value[stream] === 'string') ? truncateStreams(walked, max) : walked;
}

export function normalizeDecisions(decisions) {
  if (!Array.isArray(decisions)) return [];
  return decisions.filter((item) => item && (item.what || item.why)).map((item) => ({
    what: String(item.what ?? '').trim(),
    why: String(item.why ?? '').trim(),
    files: Array.isArray(item.files) ? item.files.map(String) : []
  }));
}

export function renderDecisions(decisions = []) {
  if (!decisions.length) return '# Agent Decisions\n\nNenhuma decisão registrada pelo agente neste receipt.\n';
  const blocks = decisions.map((item, index) => {
    const files = item.files.length ? `\n  - Arquivos: ${item.files.map((file) => `\`${file}\``).join(', ')}` : '';
    return `${index + 1}. **${item.what}**\n  - Por quê: ${item.why || '—'}${files}`;
  });
  return `# Agent Decisions\n\n${blocks.join('\n')}\n`;
}

// Gate names a check ran (receipt `harness.gates`, spec 007 RF-A2-2). Per-file
// size violations are findings, not gates.
export function activeGates(checks = []) {
  const names = checks.map((item) => item?.name).filter((name) => name && !/^(file|function):/.test(name));
  return [...new Set(names)].sort();
}

const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);

// `harness.gates` is exactly the gate names of `checks`: the line leaves it out
// (RF-28 keeps the line small) and the reader puts it back (expandLine).
function lineHarness(summary) {
  const gates = summary.harness?.gates;
  if (!Array.isArray(gates) || !sameList(gates, activeGates(summary.checks))) return {};
  const { gates: derived, ...harness } = summary.harness;
  return { harness };
}

export function expandLine(receipt) {
  if (!receipt?.harness || receipt.harness.gates) return receipt;
  return { ...receipt, harness: { ...receipt.harness, gates: activeGates(receipt.checks) } };
}

// One JSONL line: the summary plus the failing command outputs, cut to the
// shorter line tail (LINE_TAIL_LINES).
export function receiptLine(summary, check) {
  const failures = (check?.checks ?? []).filter((item) => item.status === 'failed' && item.result).map((item) => ({ name: item.name, result: truncateOutputs(item.result, LINE_TAIL_LINES) }));
  return JSON.stringify({ ...summary, ...lineHarness(summary), ...(failures.length ? { failures } : {}) });
}
