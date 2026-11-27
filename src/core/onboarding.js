import path from 'node:path';
import { exists } from './fs.js';
import { readCommands, readProject } from './config.js';
import { readSecurity, ruleEnabled } from './policy.js';
import { listSpecs } from './specs.js';
import { IDE_MARKERS } from './emitters.js';
import { hasHook } from './git.js';

const IDE_FILES = { agents: 'AGENTS.md', codex: '.codex/hooks.json', claude: 'CLAUDE.md', cursor: '.cursor/rules/nano.mdc', copilot: '.github/copilot-instructions.md', windsurf: '.windsurf/rules/nano.md', zed: '.rules', jetbrains: '.junie/guidelines.md' };
const has = (root, rel) => exists(path.join(root, rel));

async function fraction(checks) {
  const results = await Promise.all(checks);
  return results.filter(Boolean).length / checks.length;
}

async function orchestration(root) {
  const commands = (await readCommands(root))?.commands ?? {};
  return fraction([Boolean(commands.check), Boolean(commands.test), has(root, '.nano/project.yml')]);
}

// No OVERVIEW.md here: nano_overview is read-only by default (spec 005), so a
// project driven only through MCP never writes it.
async function context(root) {
  return fraction([has(root, '.nano/model/rules.md'), has(root, 'ONBOARDING.md'), has(root, 'squad/workflow.md')]);
}

async function governance(root) {
  return fraction([listSpecs(root).then((specs) => specs.length > 0), has(root, 'docs/adr'), has(root, '.nano/policies/quality.yml'), has(root, '.nano/agents')]);
}

async function security(root) {
  const policy = await readSecurity(root);
  return fraction([Promise.resolve(ruleEnabled(policy, 'secret_scan', false)), hasHook(root, 'pre-commit')]);
}

async function evidence(root) {
  return fraction([has(root, '.nano/receipts'), (async () => Boolean((await readCommands(root))?.commands?.coverage))()]);
}

export async function toolCoverage(root) {
  const configured = (await readProject(root))?.agents?.targets;
  const targets = Array.isArray(configured) && configured.length ? configured : ['agents'];
  const perTool = [];
  for (const ide of targets) {
    const file = IDE_FILES[ide];
    perTool.push({ ide, file: file ?? null, present: Boolean(file) && await has(root, file) });
  }
  const covered = perTool.filter((tool) => tool.present).length;
  return { covered, required: perTool.length, total: perTool.length, perTool, fraction: perTool.length ? covered / perTool.length : 0 };
}

const WEIGHTS = { orchestration: 20, context: 15, governance: 15, security: 15, evidence: 15, toolCoverage: 20 };

export async function onboardingScore(root) {
  const coverage = await toolCoverage(root);
  const dims = {
    orchestration: await orchestration(root), context: await context(root), governance: await governance(root),
    security: await security(root), evidence: await evidence(root), toolCoverage: coverage.fraction
  };
  const score = Object.entries(dims).reduce((acc, [name, value]) => acc + value * WEIGHTS[name], 0);
  const dimensions = Object.entries(dims).map(([name, value]) => ({ name, weight: WEIGHTS[name], pct: Math.round(value * 100) }));
  return { score: Math.round(score), dimensions, toolCoverage: coverage, markers: Object.keys(IDE_MARKERS) };
}
