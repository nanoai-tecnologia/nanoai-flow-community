import path from 'node:path';
import { promises as fs } from 'node:fs';
import { writeText, exists } from './fs.js';
import { slug, nextSequential } from './text.js';

export const specFiles = (name) => ({
  'spec.md': `# Spec: ${name}\n\n## Objetivo\n\n## Escopo\n\n## Não-escopo\n\n## Contexto\n`,
  'requirements.md': `# Requisitos — ${name}\n\n## Funcionais\n\n## Não funcionais\n\n## Regras de negócio\n`,
  'api-contract.md': `# Contrato de API — ${name}\n\n## Endpoints\n\n## Payloads\n\n## Respostas e erros\n\n## Versionamento\n`,
  'database-contract.md': `# Contrato de banco — ${name}\n\n## Tabelas e entidades\n\n## Relações e constraints\n\n## Migrations previstas\n`,
  'ui-contract.md': `# Contrato de UI — ${name}\n\n## Telas\n\n## Estados e componentes\n\n## Validações e UX\n`,
  'acceptance-criteria.md': `# Critérios de aceite — ${name}\n\n- [ ] \n`,
  'dod.md': `# Definition of Done — ${name}\n\n- [ ] Lint passou\n- [ ] Testes passaram\n- [ ] Contratos atualizados\n- [ ] \`nano_run_check\` passou\n- [ ] \`nano_accept\` passou quando configurado\n- [ ] Receipt gerado\n- [ ] PR aberto e vinculado à issue\n`,
  'execution-plan.md': `# Plano de execução — ${name}\n\n> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas. Siga \`.agent/PLANS.md\`.\n\n## Propósito\n\n## Progresso\n\n- [ ] \n\n## Descobertas\n\n## Decisões\n\n## Interfaces e dependências\n\n## Validação\n\n## Resultado e retrospectiva\n`
});

export async function listSpecs(root) {
  const dir = path.join(root, 'specs');
  if (!(await exists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

export async function createSpec(root, name) {
  if (!name) throw new Error('spec precisa de um nome');
  const id = nextSequential(await listSpecs(root), /^\d{3}-/, 3);
  const dirName = `${id}-${slug(name)}`;
  const files = specFiles(name);
  for (const [file, content] of Object.entries(files)) {
    await writeText(path.join(root, 'specs', dirName, file), content);
  }
  return { id: dirName, dir: path.join(root, 'specs', dirName), files: Object.keys(files) };
}

export async function specExists(root, ref) {
  if (!ref) return false;
  return exists(path.join(root, 'specs', ref));
}
