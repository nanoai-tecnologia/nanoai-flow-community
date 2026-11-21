import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPABILITIES, MCP_ONLY_TOOLS, TRANSPORT_ONLY, CAPABILITY_EDITIONS, EDITIONS, CAPABILITY_OFFERING, OFFERINGS, renderHelp, offeringForCli, offeringForTool } from '../src/core/capabilities.js';
import { legacyToolList as toolList } from '../src/core/mcp.js';
import { main } from '../src/cli/main.js';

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

test('edição: help da Community lista só a oferta Community + nota Professional', () => {
  const help = captureHelp(); // main help sem overlay = edição community
  for (const c of CAPABILITIES.filter((c) => CAPABILITY_OFFERING[c.name] === 'COMMUNITY')) {
    assert.ok(help.includes(c.cli), `esperado no help Community: ${c.cli}`);
  }
  assert.ok(help.includes('Professional'), 'help Community deve citar o Professional');
  // The full help line of a Professional command only exists in the full help,
  // not in the Community offering (at most the root shows up there, in the note).
  const overview = CAPABILITIES.find((c) => c.name === 'overview');
  assert.ok(!help.includes(overview.help), 'linha de help Professional não deve estar na oferta Community');
});

test('edição: gate mapeia CLI e tool para a oferta', () => {
  assert.equal(offeringForCli('check'), 'COMMUNITY');
  assert.equal(offeringForCli('overview'), 'PROFESSIONAL');
  assert.equal(offeringForCli('mcp'), 'COMMUNITY'); // transporte
  assert.equal(offeringForTool('nano_run_check'), 'COMMUNITY');
  assert.equal(offeringForTool('nano_overview'), 'PROFESSIONAL');
  assert.equal(offeringForTool('nano_read_file'), 'COMMUNITY'); // file-op core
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
    assert.ok(['SHARED_CORE', 'COMMUNITY'].includes(edition), `${name}: kernel só tem SHARED_CORE/COMMUNITY (Pro vive no overlay)`);
  }
});

test('edição: nenhuma chave órfã em CAPABILITY_EDITIONS', () => {
  const names = new Set(CAPABILITIES.map((c) => c.name));
  const orphans = Object.keys(CAPABILITY_EDITIONS).filter((k) => !names.has(k));
  assert.deepEqual(orphans, [], `edição para capability inexistente: ${orphans.join(', ')}`);
});

test('oferta: toda capability tem oferta válida (COMMUNITY/PROFESSIONAL)', () => {
  const missing = CAPABILITIES.filter((c) => !CAPABILITY_OFFERING[c.name]).map((c) => c.name);
  assert.deepEqual(missing, [], `capability sem oferta: ${missing.join(', ')}`);
  for (const [name, offering] of Object.entries(CAPABILITY_OFFERING)) {
    assert.ok(OFFERINGS.includes(offering), `${name}: oferta inválida ${offering}`);
  }
});

test('oferta: superfície Community é o fluxo mínimo definido (ADR 0004)', () => {
  const community = Object.entries(CAPABILITY_OFFERING).filter(([, o]) => o === 'COMMUNITY').map(([n]) => n).sort();
  // mcp is TRANSPORT_ONLY (not a capability), so it does not show up here — it is
  // offered implicitly.
  assert.deepEqual(community, ['accept', 'check', 'commands', 'detect', 'doctor', 'emit', 'hooks', 'init', 'receipt', 'start', 'sync'],
    'a oferta Community deve ser exatamente o fluxo mínimo local');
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
