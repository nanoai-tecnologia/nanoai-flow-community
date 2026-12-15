import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, exists, listFiles } from './fs.js';
import { parseYaml } from './yaml.js';
import { specExists } from './specs.js';
import { currentBranch, validBranchName } from './git.js';
import { ruleEnabled, ruleConfig } from './policy.js';

// Context gates over the emitted files (spec 006 front 2) live in context.js.
export { contextFiles, contextCacheGate, contextBudgetGate, contextFreshGate, contextConditionalGate, contextMcpBudgetGate } from './context.js';

async function contractFiles(root) {
  const dir = path.join(root, 'contracts');
  if (!(await exists(dir))) return [];
  return (await listFiles(dir)).filter((file) => /\.(json|ya?ml)$/.test(file));
}

function validateContract(rel, text) {
  const doc = rel.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  if (!rel.includes('openapi')) return doc;
  if (!doc.openapi && !doc.swagger) throw new Error('contrato openapi sem campo openapi/swagger');
  if (!doc.paths) throw new Error('contrato openapi sem paths');
  return doc;
}

export async function contractsGate(root) {
  const findings = [];
  for (const file of await contractFiles(root)) {
    const rel = path.relative(root, file);
    try {
      validateContract(rel, await readText(file));
    } catch (error) {
      findings.push({ file: rel, error: error.message });
    }
  }
  return { name: 'contracts:valid', status: findings.length ? 'failed' : 'passed', findings };
}

async function workItemFiles(root) {
  const dir = path.join(root, '.nano', 'work-items');
  if (!(await exists(dir))) return [];
  return (await fs.readdir(dir)).filter((name) => name.endsWith('.md')).map((name) => path.join(dir, name));
}

async function missingSpecLink(root, file) {
  const text = await readText(file);
  if (!/^Status:\s*open/m.test(text)) return null;
  const ref = text.match(/^Spec:\s*(\S+)/m)?.[1];
  if (ref && ref !== 'PENDENTE' && (await specExists(root, ref))) return null;
  return { file: path.basename(file), spec: ref ?? null };
}

export async function specLinkGate(root, architecture) {
  if (!ruleEnabled(architecture, 'require_spec_link', false)) return { name: 'workitems:spec-link', status: 'passed' };
  const findings = [];
  for (const file of await workItemFiles(root)) {
    const finding = await missingSpecLink(root, file);
    if (finding) findings.push(finding);
  }
  return { name: 'workitems:spec-link', status: findings.length ? 'failed' : 'passed', findings };
}

function validateAgentDoc(name, doc) {
  if (!doc?.role) return { file: name, error: 'sem campo role' };
  if (!Array.isArray(doc.allowed_paths) || !doc.allowed_paths.length) return { file: name, error: 'sem allowed_paths' };
  return null;
}

export async function agentsGate(root) {
  const dir = path.join(root, '.nano', 'agents');
  if (!(await exists(dir))) return { name: 'agents:scope', status: 'passed' };
  const findings = [];
  for (const name of (await fs.readdir(dir)).filter((entry) => /\.ya?ml$/.test(entry))) {
    const finding = validateAgentDoc(name, parseYaml(await readText(path.join(dir, name))));
    if (finding) findings.push(finding);
  }
  return { name: 'agents:scope', status: findings.length ? 'failed' : 'passed', findings };
}

// Least-privilege over tools, the sibling of allowed_paths: when the rule is on,
// each role must declare which tools it may use, and no tool may sit in both
// allowed_tools and forbidden_tools. Closes AIVSS #1 (Tool Misuse) / #2 (Access
// Control): without the declaration an agent inherits every harness tool.
function validateAgentTools(name, doc) {
  const allowed = Array.isArray(doc?.allowed_tools) ? doc.allowed_tools : null;
  if (!allowed || !allowed.length) return { file: name, message: 'sem allowed_tools (declare as ferramentas de menor privilégio)' };
  const forbidden = Array.isArray(doc?.forbidden_tools) ? doc.forbidden_tools : [];
  const overlap = allowed.filter((tool) => forbidden.includes(tool));
  if (overlap.length) return { file: name, message: `tool em allowed_tools e forbidden_tools: ${overlap.join(', ')}` };
  return null;
}

export async function toolPermissionGate(root, architecture) {
  if (!ruleEnabled(architecture, 'tool_permission', false)) return { name: 'agents:tool-permission', status: 'passed' };
  const dir = path.join(root, '.nano', 'agents');
  if (!(await exists(dir))) return { name: 'agents:tool-permission', status: 'passed' };
  const findings = [];
  for (const name of (await fs.readdir(dir)).filter((entry) => /\.ya?ml$/.test(entry))) {
    const finding = validateAgentTools(name, parseYaml(await readText(path.join(dir, name))));
    if (finding) findings.push(finding);
  }
  return { name: 'agents:tool-permission', status: findings.length ? 'failed' : 'passed', findings };
}

export async function branchGate(root, architecture) {
  if (!ruleEnabled(architecture, 'branch_convention', false)) return { name: 'git:branch-convention', status: 'passed' };
  const branch = await currentBranch(root);
  if (!branch) return { name: 'git:branch-convention', status: 'passed', message: 'sem repositório git' };
  const valid = validBranchName(branch, ruleConfig(architecture, 'branch_convention'));
  return { name: 'git:branch-convention', status: valid ? 'passed' : 'failed', branch };
}
