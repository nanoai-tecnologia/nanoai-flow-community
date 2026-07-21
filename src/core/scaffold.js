import path from 'node:path';
import { copyIfMissing, ensureDir } from './fs.js';
import { workflowMd, squadDod } from './squad-templates.js';

const MAKEFILE = `# Orquestração única — AI-First Squad OS
.PHONY: bootstrap up down test lint contracts check
bootstrap: ; nanoctl init --yes && \\$(MAKE) install
install: ; @echo "defina o install do seu stack"
up: ; @echo "suba o stack (docker compose up -d, etc.)"
down: ; docker compose down || true
test: ; nanoctl commands run test
lint: ; nanoctl commands run lint
contracts: ; @echo "gere/verifique contratos aqui"
check: ; nanoctl check
`;

const COMPOSE = `services:
  # Declare aqui os serviços do projeto (db, api, web...).
  # Exemplo:
  # db:
  #   image: postgres:16
  #   environment:
  #     POSTGRES_PASSWORD: postgres
  #   ports: ["5432:5432"]
`;

const ENV_EXAMPLE = 'DATABASE_URL=\nAPI_PORT=3000\n# Copie para .env e preencha. Nunca commite .env.\n';

const KEEP = (dir) => `# ${dir}\n\nPasta do template AI-First Squad OS. Substitua por conteúdo real do projeto.\n`;

const DIRS = ['apps/api', 'apps/web', 'packages/contracts', 'packages/database', 'packages/ui', 'packages/validators', 'packages/config', 'docs/architecture', 'squad', 'tools'];

export async function scaffoldRepo(root) {
  const created = [];
  for (const [file, content] of [['Makefile', MAKEFILE], ['docker-compose.yml', COMPOSE], ['.env.example', ENV_EXAMPLE]]) {
    if (await copyIfMissing(path.join(root, file), content)) created.push(file);
  }
  for (const dir of DIRS) {
    await ensureDir(path.join(root, dir));
    if (await copyIfMissing(path.join(root, dir, 'README.md'), KEEP(dir))) created.push(`${dir}/`);
  }
  await copyIfMissing(path.join(root, 'squad', 'workflow.md'), workflowMd);
  await copyIfMissing(path.join(root, 'squad', 'dod.md'), squadDod);
  return { created, note: 'estrutura do Apêndice A criada; ajuste ao seu stack' };
}
