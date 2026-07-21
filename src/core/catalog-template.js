// Gera .nano/commands.yml: defaults por package manager + overrides dos gates
// da stack detectada (stack-defs). Detecção alimenta o catálogo.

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

function serializeCommand(name, cmd) {
  return `  ${name}:\n    description: ${cmd.description}\n    command: ${cmd.command}\n    safe: true\n    timeout_seconds: ${cmd.timeout}\n`;
}

const CHECK_BLOCK = '  check:\n    description: Validação completa.\n    safe: true\n    composed_of:\n      - lint\n      - typecheck\n      - test\n      - coverage\n      - build\n';
const FORBIDDEN_BLOCK = 'forbidden_commands:\n  force_push:\n    pattern: git push --force\n    reason: Push forçado exige autorização humana.\n  no_verify:\n    pattern: --no-verify\n    reason: Não é permitido pular hooks.\n';

export function catalogYaml(pm, stack) {
  const commands = applyStackGates(baseCommands(pm), stack);
  const body = Object.entries(commands).map(([name, cmd]) => serializeCommand(name, cmd)).join('');
  return `commands:\n${body}${CHECK_BLOCK}${FORBIDDEN_BLOCK}`;
}
