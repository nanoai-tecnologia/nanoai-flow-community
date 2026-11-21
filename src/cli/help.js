import { parseArgs } from './args.js';
import { renderHelp, renderCommandHelp } from '../core/capabilities.js';
import { detectEdition } from '../core/edition.js';

// Help is answered before the CLI dispatcher loads (bin/nanoctl.js routes here
// first): `nanoctl`, `nanoctl help [cmd]` and `nanoctl <cmd> --help|-h` only
// parse arguments, read the edition and render text. Nothing here writes, so
// help is side-effect free by construction (D65), and the module stays a leaf
// of the code graph: its tests do not reach the core (spec 006, CA-15).

/** `{ cmd }` when argv asks for help (cmd undefined = general help), else null. */
export function helpRequest(argv) {
  const args = parseArgs(argv);
  const [cmd, sub] = args._;
  if (cmd && cmd !== 'help' && !args.help) return null;
  return { cmd: cmd === 'help' ? sub : cmd };
}

export function renderHelpFor(root, cmd) {
  const edition = detectEdition(root);
  return cmd ? renderCommandHelp(cmd, edition) : renderHelp(edition);
}
