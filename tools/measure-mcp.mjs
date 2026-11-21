#!/usr/bin/env node
// Measures MCP response size (characters of the text envelope) for the flow
// tools, the same way the spec 005 baseline was taken. Prints JSON.
import { dispatch } from '../src/core/mcp.js';

const ROOT = process.cwd();
const CALLS = [
  ['nano_inspect_project', {}],
  ['nano_doctor', {}],
  ['nano_list_commands', {}],
  ['nano_overview', { write: false }],
  ['nano_run_check', { skipProjectCommands: true }]
];

async function size(name, args) {
  const result = await dispatch(ROOT, { method: 'tools/call', params: { name, arguments: args } });
  return result.content[0].text.length;
}

async function main() {
  process.env.NANOAI_EDITION = process.env.NANOAI_EDITION ?? 'professional';
  const list = await dispatch(ROOT, { method: 'tools/list' });
  const out = { toolsList: { tools: list.tools.length, chars: JSON.stringify(list).length } };
  for (const [name, args] of CALLS) out[name] = await size(name, args);
  console.log(JSON.stringify(out, null, 2));
}

await main();
