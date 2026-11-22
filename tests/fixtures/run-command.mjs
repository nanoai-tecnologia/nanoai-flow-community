import { runCommand } from '../../src/core/runner.js';

// One catalog command in its own process, printing the result as JSON: the
// same core call `nanoctl commands run <name>` makes, without loading the CLI.
// Tests use it when they need real separate sessions (slots CA-03).
const result = await runCommand(process.cwd(), process.argv[2]);
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
