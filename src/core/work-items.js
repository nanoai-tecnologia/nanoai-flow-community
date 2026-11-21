import path from 'node:path';
import { ensureDir, writeText } from './fs.js';
import { slug } from './text.js';
import { specExists } from './specs.js';

const SCOPE_BLOCK = '## Arquivos permitidos\n- (defina os globs permitidos)\n\n## Arquivos proibidos\n- (defina os globs proibidos)';
const DOD_BLOCK = '## DoD\n- [ ] Lint passou\n- [ ] Testes passaram\n- [ ] Contratos atualizados quando aplicável\n- [ ] nano.run_check passou\n- [ ] Receipt gerado';

function workItemBody(id, title, opts) {
  const branch = `feat/${id.replace('WI-', '')}-${slug(title)}`;
  const head = `# ${title}\n\nStatus: open\nSpec: ${opts.spec ?? 'PENDENTE'}\nMilestone: ${opts.milestone ?? '-'}\nBranch: ${branch}${opts.tier ? `\nTier: ${opts.tier}` : ''}`;
  return `${head}\n\n${SCOPE_BLOCK}\n\n${DOD_BLOCK}\n\n${opts.body ?? ''}`;
}

export async function createWorkItem(root, title, options = {}) {
  const opts = typeof options === 'string' ? { body: options } : options ?? {};
  if (!title) throw new Error('work item precisa de título');
  if (opts.spec && !(await specExists(root, opts.spec))) throw new Error(`spec não encontrada: specs/${opts.spec}`);
  const dir = path.join(root, '.nano/work-items');
  await ensureDir(dir);
  const id = `WI-${Date.now()}`;
  const file = path.join(dir, `${id}-${slug(title)}.md`);
  await writeText(file, `${workItemBody(id, title, opts)}\n`);
  return { id, title, spec: opts.spec ?? null, milestone: opts.milestone ?? null, file };
}

export async function decomposeWorkItem(root, idOrTitle, options = {}) {
  const title = String(idOrTitle ?? '').replace(/^WI-\d+[- ]?/, '') || 'feature';
  const pieces = ['contrato', 'testes', 'implementação', 'integração', 'documentação', 'receipt'];
  const items = [];
  for (const piece of pieces) {
    items.push(await createWorkItem(root, `${title}: ${piece}`, { ...options, body: `Parte gerada automaticamente para ${title}.` }));
  }
  return items;
}

export async function createChangeRequest(root, input) {
  const dir = path.join(root, '.nano/change-requests');
  await ensureDir(dir);
  const id = `CR-${Date.now()}`;
  const file = path.join(dir, `${id}.json`);
  const data = { id, status: 'open', ...input, createdAt: new Date().toISOString() };
  await writeText(file, JSON.stringify(data, null, 2));
  return { ...data, file };
}
