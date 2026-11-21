import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyToolList as toolList } from '../src/core/mcp.js';
import { CAPABILITIES } from '../src/core/capabilities.js';

// CA-20: every new parameter of spec 005 exists on both surfaces — as a property
// of the MCP tool schema and as a flag in the CLI help of the same capability.

export const FLOW_PARAMS = [
  ['nano_run_check', 'detail', '--detail'],
  ['nano_run_check', 'issue', '--issue'],
  ['nano_run_check', 'ciRound', '--ci-round'],
  ['nano_doctor', 'detail', '--detail'],
  ['nano_overview', 'detail', '--detail'],
  ['nano_start', 'detail', '--detail'],
  ['nano_accept', 'issue', '--issue'],
  ['nano_generate_receipt', 'issue', '--issue'],
  ['nano_generate_receipt', 'usageFrom', '--usage-from'],
  ['nano_generate_receipt', 'stats', 'receipt stats'],
  ['nano_generate_receipt', 'by', '--by'],
  ['nano_generate_receipt', 'since', '--since'],
  ['nano_start', 'tier', '--tier']
];

for (const [tool, param, flag] of FLOW_PARAMS) {
  test(`paridade spec 005: ${tool}.${param} ↔ ${flag}`, () => {
    const schema = toolList().find((item) => item.name === tool)?.inputSchema;
    assert.ok(schema?.properties?.[param], `${tool} sem ${param}`);
    const capability = CAPABILITIES.find((item) => item.mcp.includes(tool));
    assert.ok(capability.help.includes(flag), `help de ${capability.name} sem ${flag}`);
  });
}

test('detail é enum curto concise|full nas tools que o aceitam', () => {
  for (const tool of toolList().filter((item) => item.inputSchema.properties.detail)) {
    assert.deepEqual(tool.inputSchema.properties.detail.enum, ['concise', 'full'], tool.name);
  }
});
