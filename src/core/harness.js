import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { detectEdition } from './edition.js';
import { readModel } from './emitters.js';
import { readCeremony } from './ceremony.js';
import { activeGates } from './receipt-format.js';

// Harness manifest of a receipt (spec 007, RF-A2-2): what the agent ran with.
// Two receipts with different manifests measure different harnesses, so
// `receipt stats` never groups them together (toolsHash is in the group key).

const ENGINE_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const sha256 = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

// The tools/list this installation serves, answered the way the MCP server
// answers it (edition filter included). Dynamic import: mcp.js reaches the flow
// layer, which imports the receipt. Once spec 007 A3 lands, this becomes
// `servedToolList(root)` from mcp.js.
export async function servedTools(root) {
  const { dispatch } = await import('./mcp.js');
  return (await dispatch(root, { method: 'tools/list' })).tools;
}

// Rules as emitted (.nano/model/rules.md, or the default), line endings
// normalized so a CRLF checkout hashes the same.
async function rulesHash(root) {
  return sha256(String(await readModel(root)).replace(/\r\n/g, '\n'));
}

export async function harnessOf(root, { check, tier } = {}) {
  const [tools, rules, effectiveTier] = await Promise.all([
    servedTools(root), rulesHash(root), tier ?? readCeremony(root).then((ceremony) => ceremony.default_tier)
  ]);
  return { engine: ENGINE_VERSION, edition: detectEdition(root), tier: effectiveTier, toolsHash: sha256(JSON.stringify(tools)), rulesHash: rules, gates: activeGates(check?.checks) };
}
