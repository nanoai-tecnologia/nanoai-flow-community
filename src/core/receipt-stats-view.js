// Human view of `nanoctl receipt stats` (ui-contract of specs 005 and 007):
// the first line is the billed cost per accepted task (median · p90), then the
// small-sample warning, autonomy (trips to a human, time without one) and only
// then tokens by type. The per-tier and per-model tables of spec 005 follow.

const money = (value) => value.toFixed(4);
const thousands = (value) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function costLine(cost, reason, label) {
  const where = label ? ` [${label}]` : '';
  if (!cost) return `custo faturado por tarefa aceita${where}: — (${reason})`;
  return `custo faturado por tarefa aceita${where}: ${cost.currency} ${money(cost.median)} · ${money(cost.p90)} (mediana · p90; p25 ${money(cost.p25)} · p75 ${money(cost.p75)} · cv ${cost.cv.toFixed(2)})`;
}

// Spec 008, RF-RCP-3: next to the headline, what the attempts that never reached accept cost.
function failedLine(cost, reason) {
  if (cost === undefined) return [];
  if (!cost) return [`custo das tentativas sem aceite: — (${reason})`];
  return [`custo das tentativas sem aceite: ${cost.currency ?? '—'} ${money(cost.amount)} em ${cost.sessions} sessão(ões)`];
}

function autonomyLine(autonomy) {
  if (!autonomy) return 'autonomia: — (sem receipts com autonomy: gere o receipt com --issue)';
  const { humanSteps: human, unattendedMaxS: alone } = autonomy;
  return `autonomia (mediana · p90): idas ao humano ${human.median} · ${human.p90} · sem intervenção ${alone.median} s · ${alone.p90} s`;
}

const tokensLine = (tokens) => `tokens por tipo: ${Object.entries(tokens).map(([key, value]) => `${key} ${thousands(value)}`).join(' · ')}`;

function block(view, label) {
  return [costLine(view.billedCostPerAccepted, view.reason, label), ...failedLine(view.failedAttemptCost, view.failedReason), ...(view.warnings ?? []).map((text) => `⚠ ${text}`), autonomyLine(view.autonomy), tokensLine(view.tokens)];
}

const groupLabel = (key) => `faixa ${key.tier} · tools ${key.toolsHash ? key.toolsHash.slice(7, 19) : 'sem manifesto'}`;

// Spec 005 table: median / p90 per group.
const fmt = (spread, digits = 0) => (spread?.median == null ? '—' : `${spread.median.toFixed(digits)} / ${spread.p90.toFixed(digits)}`);

function rows(title, groups = {}) {
  const lines = Object.entries(groups).map(([key, item]) => `  ${key.padEnd(16)} ${String(item.tasks).padStart(6)}  ${(item.cost ? `${item.cost.currency} ${fmt(item.cost, 4)}` : '—').padEnd(24)} ${fmt(item.tokens).padEnd(20)} ${fmt(item.turns).padEnd(12)} ${fmt(item.cacheReadRatio ?? item.cacheHitRate, 2)}`);
  return [`${title} (mediana / p90)`, `  ${'grupo'.padEnd(16)} ${'tarefas'.padStart(6)}  ${'custo'.padEnd(24)} ${'tokens'.padEnd(20)} ${'turnos'.padEnd(12)} cache`, ...lines];
}

// One manifest: the headline covers every task, then each tier. Several
// manifests: no line mixes them, each group carries its own headline.
function headline(stats) {
  const groups = stats.groups ?? [];
  if (!stats.overall) return groups.flatMap((group) => block(group, groupLabel(group.key)));
  const whole = { billedCostPerAccepted: stats.billedCostPerAccepted, reason: stats.billedCostReason, failedAttemptCost: stats.failedAttemptCost, failedReason: stats.failedAttemptCostReason, warnings: stats.warnings, autonomy: stats.overall.autonomy, tokens: stats.tokens };
  const perGroup = groups.length > 1 ? groups.flatMap((group) => ['', ...block(group, groupLabel(group.key))]) : [];
  return [...block(whole), ...perGroup];
}

export function renderStats(stats) {
  if (stats.status !== 'passed') return `receipt stats: ${stats.reason}\nreceipts: ${stats.receipts ?? 0} · sem usage: ${stats.withoutUsage ?? 0}`;
  const blocks = [headline(stats)];
  if (stats.overall) blocks.push(rows('Geral', { todas: stats.overall }));
  if (stats.byTier) blocks.push(rows('Por faixa', stats.byTier));
  if (stats.byModel) blocks.push(rows('Por modelo', stats.byModel));
  const footer = `receipts: ${stats.receipts} · tarefas aceitas: ${stats.accepted} · sem usage: ${stats.withoutUsage}${String(stats.billedCostReason ?? '').includes('pricing.yml') ? ' · declare preços em .nano/pricing.yml' : ''}`;
  return [...blocks.map((block) => block.join('\n')), footer].join('\n\n');
}
