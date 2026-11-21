// Generates .nano/commands.yml: package-manager defaults + gate overrides from
// the detected stack (stack-defs). Detection feeds the catalog.

function runPrefix(pm) {
  return pm === 'npm' ? 'npm run' : pm === 'yarn' ? 'yarn' : pm === 'bun' ? 'bun run' : 'pnpm';
}

function baseCommands(pm) {
  const run = runPrefix(pm);
  return {
    install: { description: 'Instala dependências.', command: pm ? `${pm} install` : 'echo "configure install"', timeout: 300 },
    lint: { description: 'Roda lint.', command: `${run} lint`, timeout: 180 },
    typecheck: { description: 'Verifica tipos.', command: `${run} typecheck`, timeout: 180 },
    test: { description: 'Roda testes.', command: `${run} test`, timeout: 300 },
    coverage: { description: 'Roda coverage.', command: `${run} test:coverage`, timeout: 300 },
    build: { description: 'Gera build.', command: `${run} build`, timeout: 300 },
    audit: { description: 'Auditoria de dependências (falha em vuln high/critical).', command: pm ? `${pm} audit --audit-level=high` : 'echo "configure audit"', timeout: 180 },
    e2e: { description: 'Smoke E2E do fluxo crítico.', command: `${run} e2e`, timeout: 600 }
  };
}

function applyStackGates(commands, stack) {
  for (const [name, command] of Object.entries(stack?.gates ?? {})) {
    const current = commands[name] ?? { description: `Gate ${name} da stack.`, timeout: 300 };
    commands[name] = { ...current, description: `${current.description} (stack: ${stack.id})`, command };
  }
  return commands;
}

// A stack hint (e.g. a parallel test runner) becomes a comment: a suggestion,
// not a default — it depends on an installed plugin and order-independent tests.
//
// `heavy: true` puts the command in the cross-session queue (spec 006): suites,
// builds and e2e are what make two sessions on one machine fight for memory.
const HEAVY = new Set(['test', 'coverage', 'build', 'e2e']);

function serializeCommand(name, cmd, hint) {
  const comment = hint ? `  # dica: ${hint}\n` : '';
  const heavy = HEAVY.has(name) ? '    heavy: true\n' : '';
  return `${comment}  ${name}:\n    description: ${cmd.description}\n    command: ${cmd.command}\n    safe: true\n${heavy}    timeout_seconds: ${cmd.timeout}\n`;
}

// `parallel: true`: direct children run concurrently and ALL failures show up.
// No `test`: `coverage` already runs the same suite (the min_coverage gate
// reuses its result). Parallel children must not share a database, port or
// output directory — stateful integration goes into a composed child of its own
// (serial). Spec 004.
const CHECK_BLOCK = '  check:\n    description: Validação completa (paralela; coverage roda a suíte uma vez).\n    safe: true\n    parallel: true\n    composed_of:\n      - lint\n      - typecheck\n      - coverage\n      - build\n';
const FORBIDDEN_BLOCK = 'forbidden_commands:\n  force_push:\n    pattern: git push --force\n    reason: Push forçado exige autorização humana.\n  no_verify:\n    pattern: --no-verify\n    reason: Não é permitido pular hooks.\n';

export function catalogYaml(pm, stack) {
  const commands = applyStackGates(baseCommands(pm), stack);
  const hints = stack?.hints ?? {};
  const body = Object.entries(commands).map(([name, cmd]) => serializeCommand(name, cmd, hints[name])).join('');
  return `commands:\n${body}${CHECK_BLOCK}${FORBIDDEN_BLOCK}`;
}
