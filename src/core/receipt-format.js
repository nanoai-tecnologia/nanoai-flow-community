// Receipt format (spec 006, frente 5; RF-27, RF-28, RF-21): command output is
// cut to its last 40 lines with the count of what was dropped, decisions given
// by the agent become `agent-decisions.md`, and each receipt is one compact
// JSONL line. No tabular/TOON format: compact JSON only (ADR 0010).

export const TAIL_LINES = 40;
export const LAYOUTS = ['jsonl', 'dir', 'both'];
const STREAMS = ['stdout', 'stderr'];

export function tail(text, max = TAIL_LINES) {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const omitted = Math.max(0, lines.length - max);
  return { text: lines.slice(omitted).join('\n'), omitted };
}

function truncateStreams(value) {
  const out = { ...value };
  const omittedLines = {};
  for (const stream of STREAMS) {
    if (typeof value[stream] !== 'string') continue;
    const cut = tail(value[stream]);
    out[stream] = cut.text;
    if (cut.omitted) omittedLines[stream] = cut.omitted;
  }
  return Object.keys(omittedLines).length ? { ...out, omittedLines } : out;
}

// Walks any payload (check result, receipt) and cuts every stdout/stderr.
export function truncateOutputs(value) {
  if (Array.isArray(value)) return value.map(truncateOutputs);
  if (!value || typeof value !== 'object') return value;
  const walked = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncateOutputs(item)]));
  return STREAMS.some((stream) => typeof value[stream] === 'string') ? truncateStreams(walked) : walked;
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

// One JSONL line: the summary plus the failing command outputs, cut.
export function receiptLine(summary, check) {
  const failures = (check?.checks ?? []).filter((item) => item.status === 'failed' && item.result).map((item) => ({ name: item.name, result: truncateOutputs(item.result) }));
  return JSON.stringify({ ...summary, ...(failures.length ? { failures } : {}) });
}
