import path from 'node:path';
import { promises as fs } from 'node:fs';
import { writeText, exists, readText } from './fs.js';
import { detectStacks, detectStacksDetailed, stackEntryPoints } from './stacks.js';
import { listCommands } from './commands.js';
import { listSpecs } from './specs.js';
import { gitRun, isIgnored } from './git.js';
import { renderProtocol } from './protocol.js';
import { collectRoutes, renderRoutes } from './routes.js';
import { trend } from './history.js';
import { projectLang, t } from './lang.js';

const SKIP = new Set(['.git', 'node_modules', 'dist', '.worktrees', 'vendor', '__pycache__']);
const FILE_CAP = 12;

// The tree describes the project to whoever is reading it. A build cache in
// there is not a description, it is noise the reader has to filter out — so the
// same rule applies here as in the walk: what the project ignores, we omit.
async function visibleEntries(root, dir) {
  const entries = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => !SKIP.has(e.name));
  const verdicts = await Promise.all(entries.map((e) => isIgnored(root, path.join(dir, e.name))));
  return entries.filter((_, index) => !verdicts[index]);
}

async function treeLines(root, dir, depth, prefix, out) {
  const entries = await visibleEntries(root, dir);
  const dirs = entries.filter((e) => e.isDirectory());
  const files = entries.filter((e) => e.isFile());
  for (const file of files.slice(0, FILE_CAP)) out.push(`${prefix}${file.name}`);
  if (files.length > FILE_CAP) out.push(`${prefix}… (+${files.length - FILE_CAP} arquivos)`);
  for (const sub of dirs) {
    out.push(`${prefix}${sub.name}/`);
    if (depth > 1) await treeLines(root, path.join(dir, sub.name), depth - 1, `${prefix}  `, out);
  }
}

async function tree(root, depth = 2) {
  const out = [];
  await treeLines(root, root, depth, '', out);
  return out;
}

async function scripts(root) {
  const pkg = await readText(path.join(root, 'package.json'), '');
  try {
    return Object.keys(JSON.parse(pkg).scripts ?? {});
  } catch {
    return [];
  }
}

async function countDir(root, rel, filter = () => true) {
  const dir = path.join(root, rel);
  if (!(await exists(dir))) return 0;
  return (await fs.readdir(dir)).filter(filter).length;
}

async function gitStamp(root) {
  const result = await gitRun(root, ['rev-parse', '--short', 'HEAD']);
  return result.ok ? result.stdout.trim() : null;
}

export async function buildOverview(root) {
  const stacks = await detectStacks(root);
  const scoreTrend = await trend(root, 'score');
  return {
    generatedAt: new Date().toISOString(),
    commit: await gitStamp(root),
    lang: await projectLang(root),
    trend: scoreTrend,
    stacks: stacks.map((s) => s.id),
    stacksDetailed: await detectStacksDetailed(root),
    entryPoints: await stackEntryPoints(root),
    routes: await collectRoutes(root, stacks),
    scripts: await scripts(root),
    commands: Object.keys(await listCommands(root)),
    specs: (await listSpecs(root)).length,
    adrs: await countDir(root, 'docs/adr', (n) => n.endsWith('.md')),
    workItems: await countDir(root, '.nano/work-items', (n) => n.endsWith('.md')),
    tree: await tree(root)
  };
}

function summaryLine(data) {
  const tendency = data.trend ? ` · score ${data.trend.arrow} (${data.trend.previous}→${data.trend.current})` : '';
  return `Stacks: ${data.stacks.join(', ') || 'generic'} · ${data.entryPoints.length} entry points · ${data.routes.length} rotas · ${data.commands.length} comandos · ${data.specs} specs · ${data.adrs} ADRs${tendency}.`;
}

function stacksSection(data) {
  const detailed = data.stacksDetailed.filter((d) => d.dir !== '.');
  const subdirLines = detailed.map((d) => `- \`${d.dir}\`: ${d.stacks.join(', ')}`).join('\n');
  return data.stacks.map((s) => `- ${s}`).join('\n') + (subdirLines ? `\n\nSubdiretórios:\n${subdirLines}` : '');
}

function renderSections(data) {
  const L = t(data.lang);
  const entries = data.entryPoints.map((e) => `- \`${e.file}\` (${e.stack})`).join('\n') || '- (nenhum detectado)';
  const nextSteps = ['- `nanoctl doctor` — score + lacunas', '- `nanoctl assess` — gaps em MIGRATION.md', '- `nanoctl check` — todos os gates', '- `nanoctl bench` — medir ganho do contexto'].join('\n');
  return [
    `## ${L.summary}\n\n${summaryLine(data)}`,
    `## ${L.stacks}\n\n${stacksSection(data)}`,
    `## ${L.entries}\n\n${entries}`,
    `## ${L.routes}\n\n${renderRoutes(data.routes)}`,
    `## ${L.commands}\n\n${data.commands.map((c) => `- ${c}`).join('\n') || '- (catálogo vazio)'}`,
    `## ${L.scripts}\n\n${data.scripts.map((s) => `- ${s}`).join('\n') || '- (sem package.json ou sem scripts)'}`,
    `## ${L.structure}\n\n\`\`\`\n${data.tree.join('\n')}\n\`\`\``,
    `## ${L.next}\n\n${nextSteps}`
  ].join('\n\n');
}

export function renderOverview(data, options = {}) {
  const head = `# OVERVIEW\n\n> ${t(data.lang).stamp(data.commit)} (${data.generatedAt})\n`;
  const protocol = options.deep ? renderProtocol('overview') : '';
  return `${head}\n${renderSections(data)}\n${protocol}`;
}

// Read-only unless `write: true` (spec 005): an MCP read must not leave a file
// in the tree. The CLI passes write: true (no --json) and keeps OVERVIEW.md.
// With deep, the layer-2 protocol comes back in the result, file or not.
export async function overview(root, options = {}) {
  const data = await buildOverview(root);
  const file = options.write === true ? path.join(root, 'OVERVIEW.md') : null;
  if (file) await writeText(file, renderOverview(data, options));
  return { ...data, file, deep: Boolean(options.deep), ...(options.deep ? { protocol: renderProtocol('overview') } : {}) };
}
