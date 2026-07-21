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

export function isCodeFile(file) {
  return /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|php|java|cs)$/.test(file);
}
