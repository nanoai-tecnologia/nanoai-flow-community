import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, writeText, exists, ensureDir } from './fs.js';
import { slug } from './text.js';

async function listMilestones(root) {
  const dir = path.join(root, '.nano', 'milestones');
  if (!(await exists(dir))) return [];
  return (await fs.readdir(dir)).filter((n) => n.endsWith('.md'));
}

function nextMilestoneId(names) {
  const max = names.reduce((acc, name) => Math.max(acc, parseInt(name.replace(/^M/, ''), 10) || 0), 0);
  return `M${max + 1}`;
}

export async function createMilestone(root, title) {
  if (!title) throw new Error('milestone precisa de título');
  const id = nextMilestoneId(await listMilestones(root));
  const file = path.join(root, '.nano', 'milestones', `${id}-${slug(title)}.md`);
  const body = `# ${id} — ${title}\n\nStatus: open\n\n## Objetivo\n\n## DoD do milestone\n- [ ] Fluxo ponta a ponta funcionando e testado\n- [ ] Todas as issues fechadas com receipt\n- [ ] Contratos verificados\n`;
  await writeText(file, body);
  return { id, title, file };
}

export async function createBrief(root, title) {
  const file = path.join(root, 'docs', 'product', 'brief.md');
  if (await exists(file)) return { file, created: false };
  const body = `# Project Brief — ${title ?? 'Projeto'}\n\n## Problema\n\n## Público e valor\n\n## Escopo do MVP\n\n## Fora de escopo\n\n## Métricas de sucesso\n\n## Riscos\n`;
  await writeText(file, body);
  return { file, created: true };
}

const REVIEW_STATES = ['open', 'in_review', 'changes_requested', 'approved', 'merged'];

function nextState(current, target) {
  if (!REVIEW_STATES.includes(target)) throw new Error(`estado inválido: ${target}. Use: ${REVIEW_STATES.join(', ')}`);
  if (target === 'merged' && current !== 'approved') throw new Error('merge exige aprovação humana: change request precisa estar approved');
  return target;
}

export async function reviewChangeRequest(root, id, state, note) {
  const file = path.join(root, '.nano', 'change-requests', `${id}.json`);
  if (!(await exists(file))) throw new Error(`change request não encontrado: ${id}`);
  const data = JSON.parse(await readText(file));
  data.status = nextState(data.status, state);
  data.review = data.review ?? [];
  data.review.push({ state, note: note ?? null, at: new Date().toISOString() });
  await writeText(file, JSON.stringify(data, null, 2));
  return data;
}

export async function appendDecision(root, text) {
  if (!text) throw new Error('decisão precisa de texto');
  const file = path.join(root, 'docs', 'decision-log.md');
  await ensureDir(path.dirname(file));
  const header = (await exists(file)) ? '' : '# Decision Log\n\nRegistro resumido de decisões operacionais. Decisões arquiteturais vão em docs/adr/.\n\n';
  const entry = `- ${new Date().toISOString().slice(0, 10)} — ${text}\n`;
  await writeText(file, (await readText(file)) + header + entry);
  return { file, entry: entry.trim() };
}
