// digest.md of an evolution cycle (spec 007, RF-C1-6, RF-C1-17): at most N
// grouped gaps, the signals read and how to schedule the cycle. Plain text the
// human (and the host agent) reads; the proposals are the machine side.

const pct = (value) => `${Math.round(Number(value) * 100)}%`;
const sign = (direction) => (direction === 'down' ? 'cai' : 'sobe');

export const SCHEDULE_LINES = [
  'O engine não traz agendador. Rode o ciclo com a agenda do projeto, por exemplo:',
  '',
  '- cron local: `0 6 * * 1 cd <projeto> && nanoctl evolve scan`',
  '- job agendado do CI do projeto (gatilho de agenda semanal) rodando `nanoctl evolve scan`',
  '- tarefa agendada do host do agente, que depois lê este digest e as propostas',
  '',
  'Depois da janela de cada proposta implementada: `nanoctl evolve verify --issue <id>`.'
];

function signalLine(signals) {
  const evalText = signals.evalState.matrix ? `eval: ${signals.evalState.path}` : `eval: ${signals.evalState.error}`;
  return `Sinais: ${signals.receipts.length} receipts, ${signals.runs.length} execuções (runs.jsonl), ${signals.failures.length} falhas assinadas (failures.jsonl), ${signals.memory.length} entradas de memória; ${evalText}.`;
}

function row(gap, index) {
  const scope = gap.proposal.issues[0];
  return `| ${index + 1} | ${gap.title.replace(/\|/g, '/')} | ${gap.kind} | ${gap.rank.frequency} | ${gap.rank.trend} | ${gap.rank.score} | ${scope.humanOnly ? 'policy (human-only)' : scope.scope} | \`${scope.id}\` |`;
}

function evidenceLine(evidence) {
  const parts = [`${evidence.count} ocorrência(s)`];
  if (evidence.issues?.length) parts.push(`issues ${evidence.issues.join(', ')}`);
  if (evidence.receipts?.length) parts.push(`receipts ${evidence.receipts.join(', ')}`);
  if (evidence.runs?.length) parts.push(`runs ${evidence.runs.join(', ')}`);
  if (evidence.items?.length) parts.push(`itens: ${evidence.items.join('; ')}`);
  if (evidence.tasks?.length) parts.push(`tarefas ${evidence.tasks.join(', ')}`);
  return parts.join(' · ');
}

function section(gap, index) {
  const issue = gap.proposal.issues[0];
  const p = issue.prediction;
  return [
    `### ${index + 1}. ${gap.title}`,
    '',
    `- Evidência: ${evidenceLine(issue.evidence)}`,
    `- Predição: \`${p.metric}\` ${sign(p.direction)} ≥ ${pct(p.delta)} em ${p.window} dias`,
    `- Escopo: ${issue.scope}${issue.humanOnly ? ` — **human-only** (${issue.scopeReason})` : ''}`,
    `- Proposta: \`.nano/evolution/proposals/${issue.id}.json\``,
    ''
  ];
}

export function renderDigest({ at, gaps, total, signals, top }) {
  const rows = gaps.map(row);
  return [
    '# Digest de auto-evolução',
    '',
    `> Gerado por \`nanoctl evolve scan\` em ${at}. Zero-token: o engine mede, agrupa e propõe; o agente do host implementa; merge, release e plano de controle são humanos.`,
    '',
    signalLine(signals),
    '',
    `## Gaps (${gaps.length} de ${total}; limite ${top} por ciclo)`,
    '',
    ...(rows.length ? ['| # | Gap | Tipo | Ocorrências | Tendência | Score | Escopo | Proposta |', '|---|---|---|---|---|---|---|---|', ...rows, ''] : ['Nenhum gap reproduzido neste ciclo.', '']),
    ...(total > gaps.length ? [`${total - gaps.length} gap(s) ficaram fora do limite; aparecem no próximo ciclo se persistirem.`, ''] : []),
    ...gaps.flatMap(section),
    '## Agendamento',
    '',
    ...SCHEDULE_LINES,
    ''
  ].join('\n');
}
