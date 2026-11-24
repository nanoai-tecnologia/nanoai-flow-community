import path from 'node:path';
import { readText, exists } from './fs.js';
import { parseYaml } from './yaml.js';

// Prices belong to the project (spec 005, RF-10): .nano/pricing.yml, per model,
// per 1M tokens. The engine ships no price table — prices change and are per
// provider. No price for a model = no cost, plus a warning; never a guess.

const KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'];

export async function readPricing(root) {
  const file = path.join(root, '.nano', 'pricing.yml');
  if (!(await exists(file))) return null;
  return parseYaml(await readText(file)) ?? {};
}

export function validatePricing(pricing) {
  const errors = [];
  if (!pricing?.currency || typeof pricing.currency !== 'string') errors.push('pricing.yml: currency ausente');
  if (!pricing?.models || typeof pricing.models !== 'object') errors.push('pricing.yml: models ausente');
  for (const [model, price] of Object.entries(pricing?.models ?? {})) {
    for (const key of KEYS) {
      if (price?.[key] !== undefined && !(Number(price[key]) >= 0)) errors.push(`pricing.yml: models.${model}.${key} inválido`);
    }
  }
  return errors;
}

export function modelCost(tokens, price) {
  return KEYS.reduce((sum, key) => sum + ((tokens?.[key] ?? 0) * Number(price?.[key] ?? 0)) / 1_000_000, 0);
}

export function costOf(usage, pricing) {
  const warnings = [];
  const entries = Object.entries(usage.perModel ?? {});
  if (!entries.length) return { cost: null, warnings: ['uso sem tokens por modelo: custo não calculado'] };
  let amount = 0;
  for (const [model, tokens] of entries) {
    const price = pricing.models?.[model];
    if (!price) warnings.push(`modelo sem preço em .nano/pricing.yml: ${model}`);
    else amount += modelCost(tokens, price);
  }
  if (warnings.length) return { cost: null, warnings };
  return { cost: { currency: pricing.currency, amount: Number(amount.toFixed(6)) }, warnings };
}

export async function priceUsage(root, usage) {
  const pricing = await readPricing(root);
  if (!pricing) return { cost: null, warnings: ['sem .nano/pricing.yml: custo não calculado'] };
  const errors = validatePricing(pricing);
  if (errors.length) return { cost: null, warnings: errors };
  return costOf(usage, pricing);
}
