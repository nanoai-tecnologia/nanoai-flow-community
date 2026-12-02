import { matchesAny } from './scope.js';

// Autonomy by plane (spec 007, RF-B7-1..RF-B7-4). Every action `next` can ask
// for belongs to a class, and every class to a plane. The data plane (patching
// code, rerunning checks, updating the board, opening a PR, writing evidence)
// may run unattended; the control plane (what decides whether the work is
// good: CI, policies, permissions, gates, budgets, the eval suite, plus
// irreversible or external actions) is always human. That rule lives here, in
// code: `.nano/permissions.yml` can make a data class `human`, never a control
// class `auto`.

export const DATA_ACTIONS = ['patch_code', 'rerun_checks', 'update_board', 'open_pr', 'record_evidence'];
export const CONTROL_ACTIONS = ['ci_config', 'repo_governance', 'harness_config', 'policies', 'permissions', 'gates', 'budgets', 'eval_suite', 'merge_production', 'deploy_production', 'secrets', 'data_migrations', 'publish'];

// Files whose change is a control-plane action. Budgets live in
// .nano/policies/ceremony.yml, so `policies` covers them. Spec 008 F6 adds who
// may merge (branch protection, ownership) and what the agent itself may do
// (its rules, scope, hooks and tool config), since both decide, not do, the work.
const CONTROL_PATHS = [
  ['ci_config', ['.github/workflows/**', '.github/actions/**', '.gitlab-ci.yml', '.gitlab/ci/**', 'bitbucket-pipelines.yml', '.circleci/**', 'azure-pipelines.yml', 'Jenkinsfile', '.buildkite/**', '.drone.yml', '.travis.yml', '.nano/ci/**']],
  // Who may merge and who owns what: branch protection and rulesets as code, CODEOWNERS, repo settings.
  ['repo_governance', ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS', '.github/settings.yml', '.github/settings.yaml', '.github/rulesets/**', '.github/branch-protection.yml', '.gitlab/**/*protection*']],
  // The agent's own contract, scope, hooks and tool config: changing them changes what the agent is allowed to do.
  ['harness_config', ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '**/CLAUDE.md', '**/AGENTS.md', '.github/copilot-instructions.md', '.mcp.json', '.claude/**', '.cursor/**', '.windsurf/**', '.nano/agents/**', '.nano/hooks/**', '.nano/model/**']],
  ['policies', ['.nano/policies/**']],
  ['permissions', ['.nano/permissions.yml']],
  ['gates', ['.nano/commands.yml', '.nano/baseline.json']],
  // `.nano/hidden/**` holds the hidden acceptance checks (spec 007 B3): oracles
  // the agent must not see or edit, so changing them is never data-plane work.
  ['eval_suite', ['.nano/evals/**', '.nano/evolution/**', '.nano/hidden/**']],
  ['secrets', ['.env', '.env.*', '**/.env', '**/.env.*', '**/*.pem', '**/*.key']],
  ['data_migrations', ['migrations/**', '**/migrations/**']]
];

export const planeOf = (action) => {
  if (CONTROL_ACTIONS.includes(action)) return 'control';
  return DATA_ACTIONS.includes(action) ? 'data' : null;
};

/** Control-plane class a file belongs to, or null. */
export function controlActionFor(file) {
  const rel = String(file ?? '').split('\\').join('/').replace(/^\.\//, '');
  return CONTROL_PATHS.find(([, globs]) => matchesAny(rel, globs))?.[0] ?? null;
}

// `action_autonomy` may group classes by plane (`data:`/`control:`) or list
// them flat; the grouping in the file never decides the plane.
function declared(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const flat = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value && typeof value === 'object') Object.assign(flat, value);
    else flat[key] = value;
  }
  return flat;
}

/**
 * Effective level per class: `{ levels: { patch_code: 'auto', ci_config: 'human', … }, ignored: [...] }`.
 * `ignored` lists the control classes the file tried to set to `auto`.
 */
export function actionAutonomy(permissions) {
  const raw = declared(permissions?.action_autonomy);
  const levels = {};
  for (const action of DATA_ACTIONS) levels[action] = !(action in raw) || raw[action] === 'auto' ? 'auto' : 'human';
  for (const action of CONTROL_ACTIONS) levels[action] = 'human';
  const ignored = CONTROL_ACTIONS.filter((action) => raw[action] === 'auto');
  return { levels, ignored };
}

/** Why a class needs a human, or null when it may run unattended. */
export function humanReason(action, autonomy) {
  const plane = planeOf(action);
  if (!plane || autonomy.levels[action] === 'auto') return null;
  if (plane === 'data') return `${action}: human em permissions.yml action_autonomy`;
  const ignored = autonomy.ignored.includes(action) ? '; auto ignorado' : '';
  return `plano de controle (${action}) é sempre humano${ignored}`;
}
