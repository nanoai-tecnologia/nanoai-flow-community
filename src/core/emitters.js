import path from 'node:path';
import { readText, readBytes, writeText, writeBytes, exists } from './fs.js';
import { detectStacksDetailed } from './stacks.js';
import { claudeHookTarget, codexHookTarget, gateScriptTargets } from './cc-hooks.js';
import { readSkills } from './skills.js';

const MODEL_DIR = (root) => path.join(root, '.nano', 'model');

export const DEFAULT_RULES = `# Instruções AI-First

Este projeto usa **Nano Flow**. O contrato operacional vive em \`.nano/\` e as ferramentas MCP \`nano_*\` (server \`nano-flow\`) são o caminho oficial para operar o projeto.

> Fonte única: \`.nano/model/rules.md\`; edite lá e rode \`nanoctl emit\`.

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com \`nano_inspect\` (\`commands\`) e execute via \`nano_check\` (\`command\`).
2. **Toda alteração de código termina com validação.** Rode \`nano_check\`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** \`nano_start\` com o id da issue: ele diz se ela está pronta (DoR), fixa a faixa e devolve \`next\`. Issue não pronta = resolva o blocker antes; não comece.
4. **Toda tarefa concluída gera evidência.** Rode \`nano_receipt\`; sem receipt a tarefa não está pronta.
5. **Respeite \`.nano/policies/\` e \`.nano/permissions.yml\`.** Em conflito entre pedido e policy, aponte antes de agir.
6. **Merge/deploy em produção é humano.** Agentes abrem, revisam e corrigem PRs, mas não mergeiam produção.
7. **Trabalho paralelo exige coordenação umbrella.** Uma issue, branch e worktree por executor; worktree não isola refs Git, portas, bancos, containers, filas ou credenciais.
8. **Código e testes existentes prevalecem sobre instrução desatualizada.** Divergiu: siga o código e reporte a divergência.
9. **⚠️ Ação bloqueada pra IA (gate que nega, passo humano-only — merge/publish/mover dinheiro/deleção — ou política): não trave nem fique só pedindo.** Entregue o comando exato pronto pro humano rodar, ou peça permissão pra rodá-lo.
10. **Nunca re-tente CI no escuro.** Antes de re-rodar job vermelho, leia os logs, ache a causa raiz e corrija o que não é transitório. Retry cego queima tempo.
11. **Tempo ocioso vira performance.** Com folga, meça e corte custo do flow e dos projetos adotantes — build/test/CI, tokens, latência. Orçamento de performance é contínuo.

## Próximo passo e faixas

Siga \`next[0]\` de cada resposta; \`tool: null\` = pare e peça decisão humana; \`fix\` diz o que corrigir. Faixa da issue (\`tier\`): \`trivial\` = check + receipt; \`standard\` = start → check → accept → receipt; \`complex\` = spec + ExecPlan antes. O diff prova a faixa; nunca afrouxe teste, coverage ou policy.

## Fluxo padrão (SDD)

1. \`nano_inspect\` — entender antes de mexer.
2. **Spec antes do código:** \`nano_plan\` (\`spec\`); preencha \`specs/NNN-slug/\`; mudança complexa mantém o ExecPlan vivo.
3. Decisão técnica relevante? \`nano_plan\` (\`adr\`).
4. Tarefa grande? \`nano_plan\` (\`work_item\` com \`spec\`, depois \`decompose\`).
5. **Gate de entrada:** \`nano_start\` — só comece a codar com a issue pronta e o card movido.
6. Em trabalho paralelo, veja a capacidade (\`resources: true\`), crie a worktree com \`nano_plan\` (\`worktree\`) e coordene recursos externos.
7. Implementar respeitando runbooks e o escopo de \`.nano/agents/\`.
8. \`nano_check\` → \`nano_accept\` → \`nano_receipt\`.

Memória sob demanda: \`.nano/memory/index.md\`.

O ciclo é simétrico: \`nano_inspect\` (\`trace\`, planejamento) → \`nano_start\` (entrada/DoR) → \`nano_accept\` (saída/DoD). O engine não escreve no board: emite o protocolo e você executa.
`;

export async function readModel(root) {
  const file = path.join(MODEL_DIR(root), 'rules.md');
  return (await exists(file)) ? readText(file) : DEFAULT_RULES;
}

function skillTargets(prefix, skills) {
  return skills.flatMap((skill) => skill.files.map((file) => ({
    file: `${prefix}/${skill.name}/${file.relative}`, content: file.content
  })));
}

function claudeTargets(rules, skills) {
  return [{ file: 'CLAUDE.md', content: rules }, claudeHookTarget(), ...skillTargets('.claude/skills', skills)];
}

function agentsTargets(rules, skills) {
  return [{ file: 'AGENTS.md', content: rules }, ...skillTargets('.agents/skills', skills)];
}

function codexTargets(rules, skills) {
  return [{ file: 'AGENTS.md', content: rules }, codexHookTarget(), ...skillTargets('.agents/skills', skills)];
}

function criticalSection(rules) {
  // Normalize EOL before matching: a CRLF checkout (Windows) must emit the same
  // scope as an LF one (Linux); otherwise this \n-anchored regex misses and the
  // lockfile (spec 008 08-6) diverges across OSes.
  return rules.replace(/\r\n?/g, '\n').match(/## Regras obrigatórias\n[\s\S]*?(?=\n## |$)/)?.[0]?.trim() ?? null;
}

function scopeContent(rules, dir, rootFile) {
  const critical = criticalSection(rules);
  if (!critical) return null;
  return [
    `# Contexto local — ${dir}`,
    critical,
    `> Escopo local: regras críticas duplicadas da raiz. Contexto completo: releia o \`${rootFile}\` da raiz.`,
    '> Entrega exige `nano_check` verde e `nano_receipt`.',
    '> Fonte única: `.nano/model/rules.md` — edite lá e rode `nanoctl emit`.'
  ].join('\n\n') + '\n';
}

async function scopeTargets(root, rules, fileName) {
  const detailed = await detectStacksDetailed(root);
  return detailed
    .filter((entry) => entry.dir !== '.')
    .map((entry) => ({ file: `${entry.dir}/${fileName}`, content: scopeContent(rules, entry.dir, fileName), createOnly: true }))
    .filter((target) => target.content);
}

function cursorTarget(rules) {
  const front = '---\ndescription: Regras AI-First do projeto\nglobs: ["**/*"]\nalwaysApply: true\n---\n\n';
  return [{ file: '.cursor/rules/nano.mdc', content: front + rules }];
}

const EMITTERS = {
  codex: (rules, skills) => codexTargets(rules, skills),
  claude: (rules, skills) => claudeTargets(rules, skills),
  cursor: (rules) => cursorTarget(rules),
  copilot: (rules) => [{ file: '.github/copilot-instructions.md', content: rules }],
  agents: (rules, skills) => agentsTargets(rules, skills),
  windsurf: (rules) => [{ file: '.windsurf/rules/nano.md', content: rules }],
  zed: (rules) => [{ file: '.rules', content: rules }],
  jetbrains: (rules) => [{ file: '.junie/guidelines.md', content: rules }]
};

export const IDE_MARKERS = {
  claude: 'CLAUDE.md', codex: '.codex', cursor: '.cursor', copilot: '.github/copilot-instructions.md', agents: 'AGENTS.md',
  windsurf: '.windsurf', zed: '.rules', jetbrains: '.junie'
};

export async function customEmitters(root) {
  const file = path.join(root, '.nano', 'emitters.json');
  if (!(await exists(file))) return {};
  const parsed = JSON.parse(await readText(file));
  const map = {};
  for (const item of Array.isArray(parsed) ? parsed : []) {
    if (item?.id && item?.file) map[item.id] = (rules) => [{ file: item.file, content: rules }];
  }
  return map;
}

async function allEmitters(root) {
  return { ...EMITTERS, ...(await customEmitters(root)) };
}

export async function detectIdes(root) {
  const found = [];
  for (const [ide, marker] of Object.entries(IDE_MARKERS)) {
    if (await exists(path.join(root, marker))) found.push(ide);
  }
  return found.length ? found : ['agents'];
}

function selectIdes(requested, detected, emitters) {
  if (!requested || requested === 'auto') return [...new Set([...detected, ...Object.keys(emitters).filter((id) => !EMITTERS[id])])];
  if (requested === 'all') return Object.keys(emitters);
  const list = requested.split(',').map((value) => value.trim()).filter((value) => emitters[value]);
  if (!list.length) throw new Error(`IDE inválido: ${requested}. Use: ${Object.keys(emitters).join(', ')}, all, auto`);
  return list;
}

async function planTargets(root, ides, emitters) {
  const rules = await readModel(root);
  const skills = await readSkills(MODEL_DIR(root));
  const targets = [];
  for (const ide of ides) {
    for (const target of emitters[ide](rules, skills)) targets.push({ ide, ...target });
  }
  if (ides.includes('claude')) {
    for (const target of await scopeTargets(root, rules, 'CLAUDE.md')) targets.push({ ide: 'claude', ...target });
  }
  if (ides.some((ide) => ['agents', 'codex'].includes(ide))) {
    for (const target of await scopeTargets(root, rules, 'AGENTS.md')) targets.push({ ide: 'agents', ...target });
  }
  if (ides.some((ide) => ['claude', 'agents', 'codex'].includes(ide))) {
    for (const target of gateScriptTargets()) targets.push({ ide: 'shared', ...target });
  }
  return [...new Map(targets.map((target) => [target.file, target])).values()];
}

async function targetChange(root, target) {
  const full = path.join(root, target.file);
  const current = (await exists(full)) ? await readBytes(full) : null;
  if (current === null) return { ...target, action: 'create' };
  const expected = Buffer.isBuffer(target.content) ? target.content : Buffer.from(target.content);
  if (current.equals(expected) || target.createOnly) return { ...target, action: 'unchanged' };
  return { ...target, action: 'update' };
}

async function writeTarget(root, target) {
  const file = path.join(root, target.file);
  if (Buffer.isBuffer(target.content)) return writeBytes(file, target.content);
  return writeText(file, target.content);
}

export async function emit(root, options = {}) {
  const emitters = await allEmitters(root);
  const ides = selectIdes(options.ide, await detectIdes(root), emitters);
  const planned = await Promise.all((await planTargets(root, ides, emitters)).map((target) => targetChange(root, target)));
  const writes = planned.filter((target) => target.action !== 'unchanged');
  let lock = null;
  if (!options.dryRun) {
    for (const target of writes) await writeTarget(root, target);
    const { writeConfigLock } = await import('./config-lock.js'); // spec 008 08-6; dynamic to avoid a cycle
    lock = await writeConfigLock(root);
    const { writeSbom } = await import('./sbom.js'); // spec 009: keep the CycloneDX SBOM fresh with the config lock
    await writeSbom(root);
  }
  return {
    ides,
    dryRun: Boolean(options.dryRun),
    lock,
    changes: planned.map(({ ide, file, action }) => ({ ide, file, action }))
  };
}

// Every file the engine emits for any host (rules, scoped copies, skills), with
// the content it would write: what the context gates audit.
export async function emittedTargets(root) {
  const emitters = await allEmitters(root);
  return planTargets(root, Object.keys(emitters), emitters);
}

export async function seedModel(root) {
  await writeText(path.join(MODEL_DIR(root), 'rules.md'), DEFAULT_RULES);
  return { file: path.join(MODEL_DIR(root), 'rules.md') };
}
