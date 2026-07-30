import path from 'node:path';
import { writeText, readText, exists } from './fs.js';
import { detectStacks } from './stacks.js';
import { BENCH_TASKS } from './bench-tasks.js';
import { projectLang, t } from './lang.js';

// Dataset extensible without touching the kernel: .nano/bench-tasks.json (same
// format).
async function customTasks(root) {
  const file = path.join(root, '.nano', 'bench-tasks.json');
  if (!(await exists(file))) return [];
  const parsed = JSON.parse(await readText(file));
  return (Array.isArray(parsed) ? parsed : []).filter((task) => task?.id && task?.prompt && Array.isArray(task.rubric));
}

// Bench de acertividade zero-token: o kernel monta o harness (tasks + rubric +
// protocol); the host agent — already the IDE model — runs both phases and
// judges. Delta = percentage points gained WITH the kernel context vs WITHOUT.

export function tasksFor(stackIds, extra = []) {
  return [...BENCH_TASKS, ...extra].filter((task) => (task.stacks ?? ['*']).includes('*') || task.stacks.some((s) => stackIds.includes(s)));
}

function renderTask(task, index) {
  const rubric = task.rubric.map((r) => `  - [ ] ${r}`).join('\n');
  return `### T${index + 1} — ${task.title} (\`${task.id}\`)\n\n> ${task.prompt}\n\nRubrica (1 ponto cada):\n${rubric}\n\n| Fase | Pontos | /${task.rubric.length} |\n|---|---|---|\n| A (sem contexto) | | |\n| B (com contexto) | | |\n`;
}

function renderProtocolBlock(total) {
  return [
    '## Protocolo (agent host executa — kernel não chama LLM)',
    '',
    '1. **Fase A (sem contexto):** responda cada task usando SÓ conhecimento geral — ignore CLAUDE.md, .nano/ e qualquer arquivo do kernel. Anote os pontos da rubrica.',
    '2. **Fase B (com contexto):** responda cada task usando o contexto completo do projeto (CLAUDE.md, catálogo, policies, specs). Anote os pontos.',
    `3. **Resultado:** some os pontos (máx ${total} por fase). Delta = %B − %A em pontos percentuais.`,
    '4. Preencha as tabelas acima e a tabela final. Registre o resultado em docs/bench-campanhas.md.',
    '',
    '| Métrica | Valor |',
    '|---|---|',
    '| Total A | |',
    '| Total B | |',
    '| Delta (pp) | |'
  ].join('\n');
}

function renderBlindProtocol() {
  return [
    '## Protocolo cego (medição defensável)',
    '',
    'O delta acima é direcional. Para virar número defensável, a campanha precisa de:',
    '',
    '1. **Juiz ≠ autor.** Quem pontua a rubrica não pode ser quem escreveu as respostas nem quem mantém o kernel.',
    '2. **Respostas anonimizadas.** Rotule as fases como X/Y em ordem aleatória por task; o juiz não sabe qual teve contexto.',
    '3. **n mínimo.** Cada task roda pelo menos 2 vezes por fase (modelos ou sessões distintas); reporte média, não melhor caso.',
    '4. **Registro da campanha.** Data, modelo, executor, juiz e planilha de pontos em `docs/bench-campanhas.md` — sem registro, o número não existe.',
    '5. **Pós-adoção, meça overrides.** Cada correção humana em output de agente: `nanoctl override add "<o que foi corrigido>"`; acompanhe a taxa com `nanoctl override stats`.'
  ].join('\n');
}

export async function bench(root, options = {}) {
  const stackIds = (await detectStacks(root)).map((s) => s.id);
  const requested = options.stack ? [options.stack] : stackIds;
  const tasks = tasksFor(requested, await customTasks(root));
  const total = tasks.reduce((acc, task) => acc + task.rubric.length, 0);
  const lang = t(await projectLang(root));
  const body = tasks.map((task, index) => renderTask(task, index)).join('\n');
  const markdown = `# BENCH\n\n> ${lang.benchHead}\n\nStacks: ${requested.join(', ')} · ${tasks.length} tasks · ${total} pontos por fase.\n\n${body}\n${renderProtocolBlock(total)}\n\n${renderBlindProtocol()}\n`;
  if (options.write !== false) await writeText(path.join(root, 'BENCH.md'), markdown);
  return { stacks: requested, tasks: tasks.length, points: total, file: options.write === false ? null : path.join(root, 'BENCH.md') };
}
