import path from 'node:path';
import { promises as fs } from 'node:fs';
import { writeText, exists } from './fs.js';
import { slug, nextSequential } from './text.js';

export const ADR_TEMPLATE = '# Título\n\n## Contexto\n\n## Decisão\n\n## Consequências\n\n## Alternativas rejeitadas\n\n## Responsável\n\n## Data\n';

async function listAdrs(dir) {
  if (!(await exists(dir))) return [];
  return (await fs.readdir(dir)).filter((name) => name.endsWith('.md'));
}

export async function createAdr(root, title) {
  if (!title) throw new Error('adr precisa de um título');
  const dir = path.join(root, 'docs', 'adr');
  const id = nextSequential(await listAdrs(dir), /^\d{4}-/, 4);
  const file = path.join(dir, `${id}-${slug(title)}.md`);
  const today = new Date().toISOString().slice(0, 10);
  const body = `# ${title}\n\n## Contexto\n\n## Decisão\n\n## Consequências\n\n## Alternativas rejeitadas\n\n## Responsável\n\n## Data\n${today}\n`;
  await writeText(file, body);
  return { id, title, file };
}
