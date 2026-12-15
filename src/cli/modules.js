// Lazy module loaders for the CLI (spec 006, CA-15). A CLI run loads only what
// its subcommand uses, so `help`/`--help` and light subcommands skip ~150 ms of
// core imports. Every entry is a literal dynamic import on purpose: graph.js
// reads `import('...')` as an edge, so the code graph — and `check --affected`
// — still sees every module the CLI can reach.
export const load = {
  adr: () => import('../core/adr.js'),
  affectedRun: () => import('../core/affected-run.js'),
  artifacts: () => import('../core/artifacts.js'),
  assess: () => import('../core/assess.js'),
  bench: () => import('../core/bench.js'),
  checks: () => import('../core/checks.js'),
  ci: () => import('../core/ci.js'),
  commands: () => import('../core/commands.js'),
  detect: () => import('../core/detect.js'),
  emitters: () => import('../core/emitters.js'),
  evolution: () => import('../core/evolution.js'),
  flow: () => import('../core/flow.js'),
  gates: () => import('../core/gates.js'),
  flowCli: () => import('./flow-cli.js'),
  fs: () => import('../core/fs.js'),
  git: () => import('../core/git.js'),
  graphQuery: () => import('../core/graph-query.js'),
  history: () => import('../core/history.js'),
  hooks: () => import('../core/hooks.js'),
  init: () => import('../core/init.js'),
  inspect: () => import('../core/inspect.js'),
  integrations: () => import('../core/integrations.js'),
  engineUpdate: () => import('../core/engine-update.js'),
  mcp: () => import('../core/mcp.js'),
  memory: () => import('../core/memory.js'),
  observability: () => import('../core/observability.js'),
  onboarding: () => import('../core/onboarding.js'),
  onboardingGuide: () => import('../core/onboarding-guide.js'),
  overrides: () => import('../core/overrides.js'),
  pqc: () => import('../core/pqc.js'),
  receiptStats: () => import('../core/receipt-stats.js'),
  runner: () => import('../core/runner.js'),
  runtime: () => import('../core/runtime.js'),
  scaffold: () => import('../core/scaffold.js'),
  scm: () => import('../core/scm.js'),
  scmRead: () => import('../core/scm-read.js'),
  scmStatus: () => import('../core/scm-status.js'),
  scmWait: () => import('../core/scm-wait.js'),
  sbom: () => import('../core/sbom.js'),
  scope: () => import('../core/scope.js'),
  specs: () => import('../core/specs.js'),
  stacks: () => import('../core/stacks.js'),
  sync: () => import('../core/sync.js'),
  tier: () => import('../core/tier.js'),
  trace: () => import('../core/trace.js'),
  watch: () => import('../core/watch.js'),
  workItems: () => import('../core/work-items.js')
};

// `call('runner', 'runCommand', root, id)` = load the module, call the export.
export async function call(key, fn, ...args) {
  const module = await load[key]();
  return module[fn](...args);
}
