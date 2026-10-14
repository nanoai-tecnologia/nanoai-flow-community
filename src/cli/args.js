// `--help`/`-h` anywhere becomes `args.help` and is never consumed as another
// flag's value: the dispatcher stops before running the subcommand (D65).
const HELP_FLAGS = new Set(['--help', '-h']);

function isFlagValue(next) {
  return Boolean(next) && !next.startsWith('--') && !HELP_FLAGS.has(next);
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (HELP_FLAGS.has(item)) {
      args.help = true;
    } else if (!item.startsWith('--')) {
      args._.push(item);
    } else if (isFlagValue(argv[i + 1])) {
      args[item.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      args[item.slice(2)] = true;
    }
  }
  return args;
}
