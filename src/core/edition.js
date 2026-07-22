import { existsSync } from 'node:fs';
import path from 'node:path';

// Edição do produto instalado. A Community expõe só a oferta COMMUNITY; o overlay
// Professional (que grava .nano-pro/config.json) habilita a superfície completa.
// Isto é wiring de edição, não uma trava de licença: o código continua aberto.
export function detectEdition(root = process.cwd()) {
  if (process.env.NANOAI_EDITION === 'professional') return 'professional';
  if (existsSync(path.join(root, '.nano-pro', 'config.json'))) return 'professional';
  return 'community';
}
