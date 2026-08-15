import { readCommands } from './config.js';
import { readQuality, ruleEnabled } from './policy.js';

// Oracle strength (deterministic): grades how strong the completion oracle is
// for this project. A probabilistic agent only reaches the accuracy its
// verifier can prove — a weak oracle caps the hit rate. This surfaces the
// weakness instead of hiding it. Mechanism lives in the shared core; the
// Professional overlay raises the score by shipping richer commands/policies.

async function catalogCommand(root, name) {
  const command = (await readCommands(root))?.commands?.[name];
  return Boolean(command && (command.command || (Array.isArray(command.composed_of) && command.composed_of.length)));
}

function item(name, ok) {
  return { name, ok: Boolean(ok) };
}

async function strengthItems(root) {
  const quality = await readQuality(root);
  return [
    item('comando check', await catalogCommand(root, 'check')),
    item('comando de testes/coverage', await catalogCommand(root, 'coverage')),
    item('coverage gate (min_coverage)', ruleEnabled(quality, 'min_coverage', false)),
    item('e2e smoke', await catalogCommand(root, 'e2e')),
    item('dependency audit', await catalogCommand(root, 'audit'))
  ];
}

export async function oracleStrength(root) {
  const items = await strengthItems(root);
  const passed = items.filter((entry) => entry.ok).length;
  const missing = items.filter((entry) => !entry.ok).map((entry) => entry.name);
  return { score: Math.round((passed / items.length) * 100), passed, total: items.length, items, missing };
}
