import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextConditionalGate, contextFreshGate } from '../src/core/context.js';
import { conditionalFindings, citedCommands } from '../src/core/context-rules.js';
import { DEFAULT_RULES, emit } from '../src/core/emitters.js';
import { readQuality } from '../src/core/policy.js';
import { initProject } from '../src/core/init.js';
import { runGates } from '../src/core/gates.js';
import { conciseCheck } from '../src/core/concise.js';

// Spec 007, A1: rules the agent follows (CA-04, CA-05, CA-06).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRECEDENCE = /\*\*Código e testes existentes prevalecem sobre instrução desatualizada\.\*\* Divergiu: siga o código e reporte a divergência\./;

async function project(rules, catalog) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-rules-'));
  await mkdir(path.join(dir, '.nano', 'model'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), rules);
  if (catalog) await writeFile(path.join(dir, '.nano', 'commands.yml'), catalog);
  return dir;
}

const quality = (rules = {}) => ({ rules });
const CATALOG = 'commands:\n  test:\n    command: npm test\n    safe: true\n  lint:\n    command: npx eslint .\n    affected_command: npx eslint {tests}\n    safe: true\n';

test('CA-04: regras emitidas num projeto novo trazem a precedência do código entre as obrigatórias', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-rules-init-'));
  await initProject(dir, { yes: true, ide: 'all' });
  for (const file of ['AGENTS.md', 'CLAUDE.md', '.nano/model/rules.md']) {
    const text = (await readFile(path.join(dir, file), 'utf8')).replace(/\r\n/g, '\n');
    const mandatory = text.match(/## Regras obrigatórias\n[\s\S]*?(?=\n## )/)?.[0] ?? '';
    assert.match(mandatory, PRECEDENCE, `${file}: regra de precedência fora das obrigatórias`);
  }
});

test('CA-04: regras emitidas do próprio repo do engine trazem a precedência do código', async () => {
  for (const file of ['AGENTS.md', 'CLAUDE.md', '.nano/model/rules.md']) {
    assert.match(await readFile(path.join(ROOT, file), 'utf8'), PRECEDENCE, file);
  }
});

test('CA-04: cenário — instrução desatualizada contra código atual: a regra emitida manda seguir o código e reportar', async () => {
  // The rules still say tests live in `test/`; the code moved them to `tests/`.
  const stale = DEFAULT_RULES.replace('## Próximo passo e faixas', 'Os testes ficam em `test/unit.test.js`.\n\n## Próximo passo e faixas');
  const dir = await project(stale);
  await mkdir(path.join(dir, 'tests'), { recursive: true });
  await writeFile(path.join(dir, 'tests', 'unit.test.js'), 'export {};\n');
  await emit(dir, { ide: 'claude' });
  const emitted = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(emitted, /Os testes ficam em `test\/unit\.test\.js`/, 'instrução desatualizada segue emitida');
  assert.match(emitted, PRECEDENCE, 'a regra emitida manda seguir o código e reportar a divergência');
  const fresh = await contextFreshGate(dir, quality());
  assert.equal(fresh.status, 'failed', 'a instrução desatualizada é apontada pelo context:fresh');
  assert.ok(fresh.findings.some((item) => item.cited === 'test/unit.test.js'), JSON.stringify(fresh.findings));
  assert.equal((await contextConditionalGate(dir, quality())).status, 'passed', 'a regra de precedência é prescritiva');
});

test('CA-05: context:conditional-rules avisa em regra condicional e nunca reprova', async () => {
  const dir = await project('# Regras\n\n- Quando o teste falhar, rode de novo.\n1. Se houver migração, peça revisão.\n- Caso falte spec, crie uma.\n- Rode o lint if the CI asks.\n');
  const gate = await contextConditionalGate(dir, quality());
  assert.equal(gate.status, 'warning');
  assert.deepEqual(gate.findings.map((item) => item.line), [3, 4, 5, 6]);
  assert.match(gate.fix[0], /conditional_allow/);
});

test('CA-05: context:conditional-rules passa na forma prescritiva e ignora "se" pronome e bloco de código', async () => {
  const dir = await project('# Regras\n\n- **Sempre** rode o check quando mudar código.\n- Nunca faça deploy se o check falhou.\n1. **Antes de commitar, rode o check.** Quando falhar, corrija.\n- O start diz se a issue está pronta.\n- Isso se aplica a todo módulo.\n\n```\n- quando isto estiver num bloco, não conta\n```\n\nQuando estiver fora de lista, também não conta.\n');
  const gate = await contextConditionalGate(dir, quality());
  assert.equal(gate.status, 'passed', JSON.stringify(gate.findings));
});

test('CA-05: allowlist context_budget.conditional_allow do quality.yml libera o trecho; padrão é vazio', async () => {
  const dir = await project('# Regras\n\n- Quando aplicável, confirme a observabilidade.\n- Se houver migração, peça revisão.\n');
  assert.equal((await contextConditionalGate(dir, quality())).findings.length, 2);
  await mkdir(path.join(dir, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'policies', 'quality.yml'), 'rules:\n  context_budget:\n    enabled: true\n    conditional_allow:\n      - Quando aplicável\n');
  const gate = await contextConditionalGate(dir, await readQuality(dir));
  assert.deepEqual(gate.findings.map((item) => item.rule), ['Se houver migração, peça revisão.']);
  const all = quality({ context_budget: { enabled: true, conditional_allow: ['Quando aplicável', 'Se houver migração'] } });
  assert.equal((await contextConditionalGate(dir, all)).status, 'passed');
});

test('CA-05: mesma regra emitida para vários hosts gera um aviso só', async () => {
  const dir = await project('# Regras\n\n- Quando o teste falhar, rode de novo.\n');
  await emit(dir, { ide: 'all' });
  const gate = await contextConditionalGate(dir, quality());
  assert.equal(gate.findings.length, 1, JSON.stringify(gate.findings));
});

test('CA-05: o aviso aparece no check sem reprová-lo', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-rules-check-'));
  await initProject(dir, { yes: true });
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), `${DEFAULT_RULES}\n- Quando o teste falhar, rode de novo.\n`);
  const result = await runGates(dir, { skipProjectCommands: true });
  const gate = result.checks.find((check) => check.name === 'context:conditional-rules');
  assert.equal(gate.status, 'warning');
  assert.ok(conciseCheck(result).warnings.includes('context:conditional-rules'));
  assert.ok(!conciseCheck(result).failed.some((check) => check.name === 'context:conditional-rules'));
});

test('conditionalFindings devolve arquivo, linha e trecho da regra', () => {
  assert.deepEqual(conditionalFindings('AGENTS.md', '# R\n\n- **Quando** der erro, pare.\n'), [{ file: 'AGENTS.md', line: 3, rule: 'Quando der erro, pare.' }]);
});

test('CA-06: regra que cita comando fora do catálogo reprova context:fresh', async () => {
  const dir = await project('# Regras\n\n- Rode `npm run lint:fix` antes do PR.\n- Para deploy, `nanoctl commands run deploy`.\n', CATALOG);
  const gate = await contextFreshGate(dir, quality());
  assert.equal(gate.status, 'failed');
  const commands = gate.findings.filter((item) => item.kind === 'comando fora do catálogo').map((item) => item.cited);
  assert.deepEqual([...new Set(commands)].sort(), ['nanoctl commands run deploy', 'npm run lint:fix']);
});

test('CA-06: comando do catálogo, comando do engine e placeholder passam no context:fresh', async () => {
  const dir = await project('# Regras\n\n- Rode `npm test`, `npm test -- --watch`, `npx eslint src/a.js` ou `nanoctl commands run lint`.\n- Propague com `nanoctl emit`; rode `nanoctl commands run <nome>` e `nano_check` (`command`).\n', CATALOG);
  const gate = await contextFreshGate(dir, quality());
  assert.equal(gate.status, 'passed', JSON.stringify(gate.findings));
});

test('CA-06: allowlist do context_fresh libera o comando citado; sem catálogo, comando citado reprova', async () => {
  const dir = await project('# Regras\n\n- Rode `make release`.\n');
  assert.equal((await contextFreshGate(dir, quality())).status, 'failed');
  const allow = quality({ context_fresh: { enabled: true, allowlist: ['make release'] } });
  assert.equal((await contextFreshGate(dir, allow)).status, 'passed');
});

test('citedCommands separa nome do catálogo de linha de shell e pula bloco de código', () => {
  const cited = citedCommands('`nanoctl commands run test` `pnpm  build` `nanoctl emit` `src/a.js`\n```\n`npm run x`\n```\n');
  assert.deepEqual(cited.map(({ kind, value }) => [kind, value]), [['name', 'test'], ['shell', 'pnpm build']]);
});

test('gates de regras passam no próprio repo do engine e num projeto recém-iniciado', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-rules-fresh-'));
  await initProject(dir, { yes: true });
  for (const root of [ROOT, dir]) {
    const policy = await readQuality(root);
    for (const gate of [contextConditionalGate, contextFreshGate]) {
      const result = await gate(root, policy);
      assert.equal(result.status, 'passed', `${root} ${result.name}: ${JSON.stringify(result.findings)}`);
    }
  }
});
