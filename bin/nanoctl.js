#!/usr/bin/env node
import { helpRequest, renderHelpFor } from '../src/cli/help.js';

// Help never loads the dispatcher (src/cli/help.js); every other command does.
const argv = process.argv.slice(2);
const help = helpRequest(argv);
if (help) {
  console.log(renderHelpFor(process.cwd(), help.cmd));
} else {
  import('../src/cli/main.js')
    .then(({ main }) => main(argv))
    .catch((error) => {
      console.error(error?.stack ?? String(error));
      process.exitCode = 2;
    });
}
