import path from 'node:path';
import { promises as fs } from 'node:fs';
import { exists, readText, listFiles } from './fs.js';
import { readCommands, readPermissions, readProject } from './config.js';
import { readSecurity, readArchitecture, ruleEnabled } from './policy.js';
import { listSpecs } from './specs.js';
import { hasHook } from './git.js';
import { checkKernelUpdate } from './kernel-update.js';
import { contractsGate } from './governance.js';
import { neutralityGate } from './neutrality.js';
import { observability } from './observability.js';
import { checkAdvisories } from './check-advisories.js';

const has = (root, rel) => exists(path.join(root, rel));

async function nonEmpty(root, rel) {
  const file = path.join(root, rel);
  return (await exists(file)) && (await readText(file)).trim().length > 0;
}

async function contains(root, rel, pattern) {
  return (await nonEmpty(root, rel)) && pattern.test(await readText(path.join(root, rel)));
}

async function catalogCommand(root, name) {
  const commands = (await readCommands(root))?.commands ?? {};
  const command = commands[name];
  return Boolean(command && (command.command || (Array.isArray(command.composed_of) && command.composed_of.length)));
}

async function ciConfigured(root) {
  const declared = (await readProject(root))?.ci?.config_path;
  const candidates = [declared, '.nano/ci'].filter(Boolean);
  for (const rel of candidates) {
    const target = path.join(root, rel);
    if (!(await exists(target))) continue;
    const stat = await fs.stat(target);
    if (stat.isFile() && (await readText(target)).trim()) return true;
    if (stat.isDirectory() && (await listFiles(target)).length) return true;
  }
  return false;
}

async function contractsValid(root) {
  if (!(await has(root, 'contracts'))) return false;
  return (await contractsGate(root)).status === 'passed';
}

async function humanMergeGate(root) {
  const permissions = await readPermissions(root);
  const list = permissions?.human_approval_required ?? [];
  return Array.isArray(list) && list.includes('deploy_production');
}

function item(name, stage, check) {
  return { name, stage, check };
}

function level1(root, architecture) {
  return [
    item('change request template', 'válido', () => nonEmpty(root, '.nano/change-request-template.md')),
    item('DoD do squad', 'válido', () => contains(root, 'squad/dod.md', /-\s*\[[ xX]\]/)),
    item('convenção de branch', 'válido', () => Promise.resolve(ruleEnabled(architecture, 'branch_convention', false)))
  ];
}

function level2(root) {
  return [
    item('Makefile', 'válido', () => nonEmpty(root, 'Makefile')),
    item('.env.example', 'válido', () => nonEmpty(root, '.env.example')),
    item('catálogo com check', 'executável', () => catalogCommand(root, 'check')),
    item('CI configurado', 'executável', () => ciConfigured(root))
  ];
}

function level3(root, architecture) {
  return [
    item('SDD template', 'válido', () => listSpecs(root).then((specs) => specs.includes('000-template'))),
    item('contrato de ExecPlan', 'válido', () => contains(root, '.agent/PLANS.md', /documento vivo|plano é vivo/i)),
    item('contrato umbrella', 'válido', () => contains(root, 'docs/ai-first/umbrella-worktrees.md', /worktree.*não.*sandbox/is)),
    item('ADRs', 'presente', () => has(root, 'docs/adr')),
    item('CODEOWNERS', 'válido', () => nonEmpty(root, '.nano/CODEOWNERS')),
    item('merge produção humano', 'válido', () => humanMergeGate(root)),
    item('spec-link obrigatório', 'válido', () => Promise.resolve(ruleEnabled(architecture, 'require_spec_link', false)))
  ];
}

function level4(root, security) {
  return [
    item('agents com escopo', 'válido', () => has(root, '.nano/agents')),
    item('skills/model versionado', 'presente', () => has(root, '.nano/model')),
    item('Agent Skills portátil', 'válido', () => nonEmpty(root, '.agents/skills/nano-project-workflow/SKILL.md')),
    item('gates de host portáteis', 'válido', () => nonEmpty(root, '.nano/hooks/pre-bash.mjs')),
    item('secret scan', 'executável', () => Promise.resolve(ruleEnabled(security, 'secret_scan', false))),
    item('prompt injection scan', 'executável', () => Promise.resolve(ruleEnabled(security, 'prompt_injection_scan', true))),
    item('pre-commit hook', 'comprovado', () => hasHook(root, 'pre-commit'))
  ];
}

function level5(root) {
  return [
    item('contratos válidos', 'comprovado', () => contractsValid(root)),
    item('E2E smoke', 'executável', () => catalogCommand(root, 'e2e')),
    item('dependency audit', 'executável', () => catalogCommand(root, 'audit')),
    item('coverage gate', 'executável', () => catalogCommand(root, 'coverage')),
    item('neutralidade verificada', 'comprovado', () => neutralityGate(root).then((result) => result.status === 'passed')),
    item('observabilidade declarada', 'comprovado', () => observability(root).then((result) => result.status !== 'failed'))
  ];
}

async function levelChecks(root) {
  const security = await readSecurity(root);
  const architecture = await readArchitecture(root);
  return { 1: level1(root, architecture), 2: level2(root), 3: level3(root, architecture), 4: level4(root, security), 5: level5(root) };
}

async function evalLevel(items) {
  const results = [];
  for (const definition of items) results.push({ name: definition.name, stage: definition.stage, ok: Boolean(await definition.check()) });
  return results;
}

function maturityLevel(byLevel) {
  let level = 0;
  for (const current of [1, 2, 3, 4, 5]) {
    if (byLevel[current].every((check) => check.ok)) level = current;
    else break;
  }
  return level;
}

const LEVEL_NAMES = ['Caótico', 'Organizado', 'Reproduzível', 'Governado', 'AI-First Seguro', 'Enterprise Ready'];

async function tally(root) {
  const specification = await levelChecks(root);
  const byLevel = {};
  const missing = [];
  const checks = [];
  let passed = 0;
  for (const level of [1, 2, 3, 4, 5]) {
    byLevel[level] = await evalLevel(specification[level]);
    for (const check of byLevel[level]) {
      checks.push({ level, ...check });
      if (check.ok) passed += 1;
      else missing.push({ level, stage: check.stage, item: check.name });
    }
  }
  return { byLevel, missing, checks, passed, total: checks.length };
}

// Basic doctor (Community offering, ADR 0004 §5): confirms the install is
// standing. Five-level maturity, history and organizational recommendations are
// a Professional offering — the engine above stays in the shared core.
function basicItems(root) {
  return [
    item('instalação válida', 'válido', () => nonEmpty(root, '.nano/project.yml')),
    item('policies presentes', 'válido', () => policiesPresent(root)),
    item('hooks instalados', 'comprovado', () => hasHook(root, 'pre-commit')),
    item('comandos configurados', 'executável', () => catalogCommand(root, 'check')),
    item('gates aprovados', 'comprovado', () => essentialGates(root)),
    item('receipt existente', 'comprovado', () => hasReceipt(root))
  ];
}

async function policiesPresent(root) {
  const files = ['quality', 'security', 'architecture'].map((p) => `.nano/policies/${p}.yml`);
  for (const rel of files) if (!(await nonEmpty(root, rel))) return false;
  return nonEmpty(root, '.nano/permissions.yml');
}

async function essentialGates(root) {
  if ((await contractsGate(root)).status !== 'passed') return false;
  return (await neutralityGate(root)).status === 'passed';
}

async function hasReceipt(root) {
  const dir = path.join(root, '.nano', 'receipts');
  return (await exists(dir)) && (await fs.readdir(dir)).length > 0;
}

export async function doctorBasic(root) {
  const items = await evalLevel(basicItems(root));
  const passed = items.filter((i) => i.ok).length;
  const missing = items.filter((i) => !i.ok).map((i) => ({ stage: i.stage, item: i.name }));
  return { mode: 'basic', status: missing.length ? 'degraded' : 'ok', passed, total: items.length, missing, checks: items };
}

export async function doctorScore(root, options = {}) {
  if (options.basic) return doctorBasic(root);
  const { byLevel, missing, checks, passed, total } = await tally(root);
  const level = maturityLevel(byLevel);
  // update stays out of checks/score: a new version is information, not a
  // nonconformity.
  const update = await checkKernelUpdate(root, options);
  // advisories stay out too: check performance is a cost, not a nonconformity.
  const advisories = await checkAdvisories(root);
  return { score: Math.round((passed / total) * 100), level, levelName: LEVEL_NAMES[level], passed, total, missing, checks, advisories, ...(update ? { update } : {}) };
}
