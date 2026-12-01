import path from 'node:path';
import { readText, writeText, exists } from './fs.js';
import { detectStacks, stackEntryPoints } from './stacks.js';
import { listCommands } from './commands.js';
import { assess } from './assess.js';
import { gitRun } from './git.js';

async function owners(root) {
  const file = path.join(root, '.nano', 'CODEOWNERS');
  if (!(await exists(file))) return [];
  return (await readText(file)).split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [pattern, ...who] = line.split(/\s+/);
      return { area: pattern, owners: who.join(' ') };
    })
    .filter((entry) => entry.owners);
}

function firstTask(report) {
  if (!report.total) return 'Nenhum gap pendente. Comece pela próxima feature: `nanoctl spec create <nome>` e depois `nanoctl work-item create <título> --spec <id>`.';
  const item = report.items[0];
  return `Feche o gap mais crítico (${item.severity.toUpperCase()}): **${item.item}**\n   - como: \`${item.fix}\`\n   - depois valide: \`nanoctl check\` e gere evidência: \`nanoctl receipt\``;
}

function commandText(command) {
  if (command.command) return command.command;
  if (command.composed_of?.length) return `composto: ${command.composed_of.join(' → ')}`;
  return 'configuração incompleta';
}

function setupBlock(commands) {
  const steps = [];
  if (commands.install) steps.push(`nanoctl commands run install   # ${commandText(commands.install)}`);
  steps.push('nanoctl doctor                 # saúde e maturidade do projeto');
  steps.push('nanoctl check                  # capabilities e gates precisam estar verdes');
  return `\`\`\`bash\n${steps.join('\n')}\n\`\`\``;
}

function commandsBlock(commands) {
  const core = ['check', 'test', 'lint', 'coverage', 'e2e', 'audit'].filter((name) => commands[name]);
  return core.map((name) => `- \`nanoctl commands run ${name}\` → ${commandText(commands[name])}`).join('\n') || '- (catálogo vazio — rode `nanoctl init`)';
}

function ownersBlock(entries) {
  if (!entries.length) return '- (sem CODEOWNERS — rode `nanoctl sync --apply`)';
  return entries.map((entry) => `- \`${entry.area}\` → ${entry.owners}`).join('\n');
}

const CHECKLIST = ['- [ ] Setup rodou e `nanoctl check` está verde', '- [ ] Li as regras emitidas da fonte `.nano/model/rules.md`', '- [ ] Li OVERVIEW.md e MIGRATION.md', '- [ ] Entendi o fluxo: spec/ExecPlan → work-item → worktree → trace → accept → receipt', '- [ ] Criei minha worktree: `nanoctl worktree create feat <id> "<título>"`', '- [ ] Coordenei portas, bancos, containers e outros recursos que a worktree não isola', '- [ ] Fechei minha primeira task com receipt'].join('\n');

async function buildGuide(root) {
  const stacks = (await detectStacks(root)).map((stack) => stack.id);
  const entries = await stackEntryPoints(root);
  const commands = await listCommands(root).catch(() => ({}));
  const report = await assess(root, { write: false });
  const commit = (await gitRun(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim() || null;
  return { stacks, entries, commands, report, commit, codeowners: await owners(root) };
}

function render(data) {
  const stamp = data.commit ? `Gerado do commit ${data.commit}` : 'Gerado sem git';
  const entries = data.entries.map((entry) => `\`${entry.file}\``).join(', ') || '(nenhum)';
  return [
    `# ONBOARDING — primeiro dia\n\n> ${stamp} (${new Date().toISOString()}). Regenere com \`nanoctl onboarding\`.`,
    `## 1. O projeto em um minuto\n\nStacks: **${data.stacks.join(', ')}** · entry points: ${entries} · maturidade atual: **${data.report.score}/100** (${data.report.total} gaps abertos em MIGRATION.md).`,
    `## 2. Setup\n\n${setupBlock(data.commands)}`,
    `## 3. Comandos do dia a dia\n\n${commandsBlock(data.commands)}\n\nNunca invente comando: \`.nano/commands.yml\` é a fonte. Agentes usam \`nano_inspect\` (\`commands\`).`,
    '## 4. Como trabalhamos\n\nIdeia → Brief → Spec/ExecPlan → Work item → Worktree → Código → Trace → Accept → Check → Receipt → Change Request → Review → Merge humano. Em paralelo: uma issue, branch, worktree e responsabilidade por executor; runtime e serviços externos continuam compartilhados.',
    `## 5. Sua primeira task\n\n1. ${firstTask(data.report)}`,
    `## 6. Quem procurar\n\n${ownersBlock(data.codeowners)}`,
    `## 7. Checklist do primeiro dia\n\n${CHECKLIST}`
  ].join('\n\n');
}

export async function onboardingGuide(root, options = {}) {
  const data = await buildGuide(root);
  const markdown = render(data);
  if (options.write !== false) await writeText(path.join(root, 'ONBOARDING.md'), markdown);
  return { stacks: data.stacks, gaps: data.report.total, score: data.report.score, codeowners: data.codeowners.length, file: options.write === false ? null : 'ONBOARDING.md' };
}
