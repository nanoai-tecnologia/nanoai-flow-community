import { existsSync } from 'node:fs';
import path from 'node:path';

// Edition of the installed product. Community exposes only the COMMUNITY
// offering; the Professional overlay (which writes .nano-pro/config.json)
// enables the full surface. This is edition wiring, not a license lock: the
// code stays open.
export function detectEdition(root = process.cwd()) {
  if (process.env.NANOAI_EDITION === 'professional') return 'professional';
  if (existsSync(path.join(root, '.nano-pro', 'config.json'))) return 'professional';
  return 'community';
}
