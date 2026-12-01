import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CAPABILITIES, MCP_ONLY_TOOLS, TRANSPORT_ONLY, CAPABILITY_EDITIONS, EDITIONS, CAPABILITY_OFFERING, OFFERINGS, capabilityOffering, renderHelp, offeringForCli, offeringForTool } from '../src/core/capabilities.js';
import { legacyToolList as toolList } from '../src/core/mcp.js';
import { main } from '../src/cli/main.js';
import { initProject } from '../src/core/init.js';

// Rule architecture-mcp-core: CLI and MCP are thin shells over the core and
// every capability shows up on both. Exceptions are declared, never implicit.

function captureHelp() {
  const lines = [];
  const original = console.log;
  console.log = (text) => lines.push(String(text));
  try {
    main(['help']);
  } finally {
    console.log = original;
  }
  return lines.join('\n');
}

const declaredTools = CAPABILITIES.flatMap((capability) => capability.mcp);

test('paridade: toda capability declarada existe como tool MCP', () => {
  const tools = new Set(toolList().map((tool) => tool.name));
  const missing = declaredTools.filter((name) => !tools.has(name));
  assert.deepEqual(missing, [], `capability sem tool MCP: ${missing.join(', ')}`);
});

test('paridade: nenhuma tool MCP órfã — toda tool está declarada', () => {
  const known = new Set([...declaredTools, ...MCP_ONLY_TOOLS]);
  const orphans = toolList().map((tool) => tool.name).filter((name) => !known.has(name));
  assert.deepEqual(orphans, [], `tool MCP não declarada em capabilities.js: ${orphans.join(', ')}`);
});

test('paridade: toda capability aparece no help completo (registry)', () => {
  const help = renderHelp('full');
  const missing = CAPABILITIES.filter((capability) => !help.includes(capability.cli)).map((c) => c.name);
  assert.deepEqual(missing, [], `capability fora do help: ${missing.join(', ')}`);
});

test('edição: help da Community lista a oferta Community e não cita Professional', () => {
  const help = captureHelp(); // main help sem overlay = edição community
  for (const c of CAPABILITIES.filter((c) => CAPABILITY_OFFERING[c.name] === 'COMMUNITY')) {
    assert.ok(help.includes(c.cli), `esperado no help Community: ${c.cli}`);
  }
  assert.ok(!/Professional/.test(help), 'Professional deixou de ser edição (ADR 0008)');
  // Every capability is offered in Community, so there is no Enterprise note.
  assert.ok(!help.includes('Enterprise ('), 'sem capability Enterprise, o help não traz a nota do overlay');
});

test('edição: gate mapeia CLI e tool para a oferta', () => {
  assert.equal(offeringForCli('check'), 'COMMUNITY');
  assert.equal(offeringForCli('overview'), 'COMMUNITY');
  assert.equal(offeringForCli('trace'), 'COMMUNITY');
  assert.equal(offeringForCli('mcp'), 'COMMUNITY'); // transporte
  assert.equal(offeringForTool('nano_run_check'), 'COMMUNITY');
  assert.equal(offeringForTool('nano_overview'), 'COMMUNITY');
  assert.equal(offeringForTool('nano_read_file'), 'COMMUNITY'); // file-op core
});

test('oferta: capability sem classificação fica fora da Community', () => {
  assert.equal(capabilityOffering('capability-inexistente'), 'ENTERPRISE');
});

test('paridade: o agent via MCP consegue instanciar e endurecer um projeto', () => {
  const tools = new Set(toolList().map((tool) => tool.name));
  for (const name of ['nano_init', 'nano_scaffold', 'nano_install_hooks', 'nano_create_baseline', 'nano_generate_ci']) {
    assert.ok(tools.has(name), `${name} ausente: agent no MCP não consegue operar o projeto`);
  }
});

test('edição: toda capability tem edição válida (SHARED_CORE/COMMUNITY)', () => {
  const missing = CAPABILITIES.filter((c) => !CAPABILITY_EDITIONS[c.name]).map((c) => c.name);
  assert.deepEqual(missing, [], `capability sem edição: ${missing.join(', ')}`);
  for (const [name, edition] of Object.entries(CAPABILITY_EDITIONS)) {
    assert.ok(EDITIONS.includes(edition), `${name}: edição inválida ${edition}`);
    assert.ok(['SHARED_CORE', 'COMMUNITY'].includes(edition), `${name}: kernel só tem SHARED_CORE/COMMUNITY (Enterprise vive no overlay)`);
  }
});

test('edição: nenhuma chave órfã em CAPABILITY_EDITIONS', () => {
  const names = new Set(CAPABILITIES.map((c) => c.name));
  const orphans = Object.keys(CAPABILITY_EDITIONS).filter((k) => !names.has(k));
  assert.deepEqual(orphans, [], `edição para capability inexistente: ${orphans.join(', ')}`);
});

test('edição: valores são SHARED_CORE, COMMUNITY e ENTERPRISE (ADR 0008)', () => {
  assert.deepEqual(EDITIONS, ['SHARED_CORE', 'COMMUNITY', 'ENTERPRISE']);
  assert.deepEqual(OFFERINGS, ['COMMUNITY', 'ENTERPRISE']);
});

test('oferta: toda capability tem oferta válida (COMMUNITY/ENTERPRISE)', () => {
  const missing = CAPABILITIES.filter((c) => !CAPABILITY_OFFERING[c.name]).map((c) => c.name);
  assert.deepEqual(missing, [], `capability sem oferta: ${missing.join(', ')}`);
  for (const [name, offering] of Object.entries(CAPABILITY_OFFERING)) {
    assert.ok(OFFERINGS.includes(offering), `${name}: oferta inválida ${offering}`);
  }
});

test('oferta: Community é o core inteiro — SDD, análise e doctor completo (ADR 0008 §2)', () => {
  for (const name of ['spec', 'adr', 'work-item', 'trace', 'overview', 'assess', 'onboarding', 'bench', 'doctor']) {
    assert.equal(CAPABILITY_OFFERING[name], 'COMMUNITY', `${name} deve ser oferta Community`);
  }
  // What Enterprise adds (advanced packs, specialized roles, organizational
  // policies, Intelligence MCP) is overlay content, not a CLI capability; remote
  // SCM is Community, enabled per provider by credential (umbrella ADR 0012).
  const enterprise = Object.entries(CAPABILITY_OFFERING).filter(([, o]) => o !== 'COMMUNITY').map(([n]) => n);
  assert.deepEqual(enterprise, [], `capability fora da Community sem decisão de produto: ${enterprise.join(', ')}`);
});

test('oferta: nenhuma chave órfã em CAPABILITY_OFFERING', () => {
  const names = new Set(CAPABILITIES.map((c) => c.name));
  const orphans = Object.keys(CAPABILITY_OFFERING).filter((k) => !names.has(k));
  assert.deepEqual(orphans, [], `oferta para capability inexistente: ${orphans.join(', ')}`);
});

test('exceções de paridade são explícitas e justificadas', () => {
  assert.ok(MCP_ONLY_TOOLS.length > 0);
  assert.ok(TRANSPORT_ONLY.length > 0);
  for (const item of [...MCP_ONLY_TOOLS, ...TRANSPORT_ONLY]) assert.equal(typeof item, 'string');
});

// CLI routing through main(), moved here from the unit tests (units,
// coverage-branches, edition) so those import only the modules they test.

test('main cobre help, detect, doctor e commands list', async () => {
  await main([]);
  await main(['detect']);
  await main(['doctor']);
  await main(['commands', 'list']);
});

test('main lança erro para comando desconhecido', async () => {
  await assert.rejects(() => main(['xablau']), /Unknown command/);
});

// Exercises spec/scope/… through the CLI. They are Community offering
// (ADR 0008), so no edition override is needed.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-cov-'));

test('main roteia comandos de governança sem erro', async () => {
  const root = await dir();
  const cwd = process.cwd();
  process.chdir(root);
  try {
    await main(['init', '--yes']);
    await main(['spec', 'create', 'auth']);
    await main(['milestone', 'create', 'M inicial']);
    await main(['brief', 'create', 'proj']);
    await main(['decision', 'add', 'usar node test']);
    await main(['scope', 'roles']);
    await main(['scaffold']);
  } finally {
    process.chdir(cwd);
  }
});

test('main comando desconhecido lança', async () => {
  await assert.rejects(() => main(['inexistente', 'sub']), /Unknown command/);
});

function withoutEdition(fn) {
  const prev = process.env.NANOAI_EDITION;
  delete process.env.NANOAI_EDITION;
  try { return fn(); } finally {
    if (prev !== undefined) process.env.NANOAI_EDITION = prev;
  }
}

test('CLI: Community executa comando de análise sem aviso de edição', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-ed-'));
  await initProject(root, {});
  const prevCwd = process.cwd();
  const prevExit = process.exitCode;
  const errs = [];
  const origErr = console.error;
  const origLog = console.log;
  console.error = (m) => errs.push(String(m));
  console.log = () => {};
  let exit;
  try {
    process.chdir(root);
    await withoutEdition(() => main(['overview', '--json']));
    exit = process.exitCode;
  } finally {
    process.chdir(prevCwd);
    console.error = origErr;
    console.log = origLog;
    process.exitCode = prevExit;
  }
  assert.notEqual(exit, 2);
  assert.ok(!errs.join('\n').includes('Enterprise'), errs.join('\n'));
});
