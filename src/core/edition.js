import { existsSync } from 'node:fs';
import path from 'node:path';

// Edition of the installed product: 'community' or 'enterprise' (umbrella
// ADR 0008, editions by buyer). The Enterprise overlay writes
// .nano-pro/config.json, which enables the overlay surface. This is edition
// wiring, not a license lock: the code stays open.
//
// Compatibility: NANOAI_EDITION=professional (the edition name before
// ADR 0008) is still read as 'enterprise' for one minor version.
const ENTERPRISE_VALUES = new Set(['enterprise', 'professional']);

export function detectEdition(root = process.cwd()) {
  if (ENTERPRISE_VALUES.has(String(process.env.NANOAI_EDITION ?? '').toLowerCase())) return 'enterprise';
  if (existsSync(path.join(root, '.nano-pro', 'config.json'))) return 'enterprise';
  return 'community';
}
