// Decisions the agent declares when it closes a task (`decisions` on the
// receipt, spec 006 RF-21). They are the raw material of the repository memory:
// what was decided, why, and which files it touched. Only what the agent
// declared here enters the receipt — never its transcript.

const MAX_DECISIONS = 20;
const MAX_TEXT = 500;

const text = (value) => (typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '');

export function normalizeDecisions(raw) {
  const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new Error('decisions deve ser uma lista de { what, why, files }');
  return list.slice(0, MAX_DECISIONS).map((item) => ({
    what: text(item?.what), why: text(item?.why),
    files: Array.isArray(item?.files) ? item.files.filter((file) => typeof file === 'string' && file.trim()).map((file) => file.trim().replace(/\\/g, '/')) : []
  })).filter((item) => item.what);
}

export function renderDecisions(decisions) {
  if (!decisions.length) return '# Agent Decisions\n\nNenhuma decisão foi registrada neste receipt.\n';
  const blocks = decisions.map((item, index) => {
    const lines = [`## ${index + 1}. ${item.what}`];
    if (item.why) lines.push('', `Por quê: ${item.why}`);
    if (item.files.length) lines.push('', `Arquivos: ${item.files.map((file) => `\`${file}\``).join(', ')}`);
    return lines.join('\n');
  });
  return `# Agent Decisions\n\n${blocks.join('\n\n')}\n`;
}
