import path from 'node:path';
import { readText, exists } from './fs.js';
import { parseYaml } from './yaml.js';

export async function readPolicy(root, name) {
  const file = path.join(root, '.nano', 'policies', `${name}.yml`);
  if (!(await exists(file))) return { rules: {} };
  const parsed = parseYaml(await readText(file));
  return parsed?.rules ? parsed : { ...parsed, rules: {} };
}

export async function readQuality(root) {
  return readPolicy(root, 'quality');
}

export async function readSecurity(root) {
  return readPolicy(root, 'security');
}

export async function readArchitecture(root) {
  return readPolicy(root, 'architecture');
}

export function ruleEnabled(policy, name, fallback = false) {
  const rule = policy?.rules?.[name];
  if (rule === undefined) return fallback;
  return Boolean(rule?.enabled ?? rule);
}

export function numericRule(policy, name, fallback) {
  const rule = policy?.rules?.[name];
  if (!rule?.enabled) return fallback;
  if (typeof rule.value === 'number') return rule.value;
  if (typeof rule.minimum === 'number') return rule.minimum;
  return fallback;
}

// The rule object for `name` (its keys beyond `enabled` configure the gate),
// or an empty object when absent or when the rule is a bare boolean.
export function ruleConfig(policy, name) {
  const rule = policy?.rules?.[name];
  return rule && typeof rule === 'object' ? rule : {};
}

export function isCodeFile(file) {
  return /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|php|java|cs)$/.test(file);
}

// Globs the policy keeps out of static analysis, for a generated artifact that
// is committed on purpose (what `.gitignore` cannot express). It sits at the top
// of `quality.yml`, outside `rules`, because it is not a rule with a limit but
// the cut of where the rules apply:
//
//     exclude:
//       - "public/js/app.js"
//       - "public/css/**"
export function excludePaths(policy) {
  const list = policy?.exclude;
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
}
