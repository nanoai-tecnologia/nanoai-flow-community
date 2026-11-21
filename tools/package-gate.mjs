#!/usr/bin/env node
// Package gate: what `npm publish` would upload must be the open core and
// nothing else.
//
// This runs BEFORE publishing because publishing is close to irreversible: the
// unpublish window is 72h, and the version number stays burned forever either
// way. An Enterprise overlay file that ships once has shipped.
//
// Three independent questions, because each catches what the others miss:
//
//   1. Would the publish be public at all? A SCOPED package defaults to
//      restricted. `npm publish` without `access: public` does not warn that
//      the open core just went to a private registry — it reports success.
//   2. Is every packed path something we meant to ship? Catches a whole new
//      directory arriving.
//   3. Do the shipped EXAMPLE PROJECTS name Enterprise overlay packs? An example is
//      a working project someone copies, so an advanced pack id there is a
//      promise the open core cannot keep.
//
// Check 3 covers `examples/` only, and that scope was earned. Run over `src/`
// it fired four times, all legitimate: the detection engine maps `deps.next` to
// `nextjs`, bench tasks list advanced packs in their applicability, and a
// comment in squad-templates names the overlay roles precisely to document
// the boundary. Pack and role ids are SHARED_CORE vocabulary by design — the
// core must know them for when the overlay arrives (ADR 0004). A marker list
// over the core is guaranteed to cry wolf; over example DATA it is exact.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Top-level prefixes the tarball may contain, plus the metadata files npm adds
// on its own regardless of `files`. Anything else is a new decision.
const ALLOWED_DIRS = ['bin/', 'src/', 'extension/', 'examples/', 'schemas/'];
const ALLOWED_FILES = ['package.json', 'LICENSE', 'NOTICE', 'README.md', 'README.pt-BR.md'];

// Pack ids that exist only in the overlay's stacks/advanced.json. Omits `go`,
// `rust`, `ruby` and `php`: real pack ids, but words common enough in prose to
// fire on unrelated text.
const OVERLAY_PACKS = [
  'laravel', 'cakephp', 'spring', 'django', 'fastapi', 'flask', 'rails',
  'node-monorepo', 'nextjs', 'node-vue', 'php-composer', 'java-maven', 'dotnet',
];

const MARKER = new RegExp(`(?<![\\w-])(${OVERLAY_PACKS.join('|')})(?![\\w-])`, 'i');

// execSync, not execFile: npm is a .cmd on Windows, which Node refuses to spawn
// without a shell since the CVE-2024-27980 fix. The command is a literal with
// no interpolation, so there is nothing here to inject into.
function packedFiles() {
  const out = execSync('npm pack --dry-run --json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out)[0].files.map((entry) => entry.path);
}

function metadataProblems(pkg) {
  const problems = [];
  const scoped = pkg.name.startsWith('@');
  if (scoped && pkg.publishConfig?.access !== 'public') {
    problems.push(`pacote com escopo e publishConfig.access !== "public" — publicaria RESTRITO (access=${pkg.publishConfig?.access ?? 'ausente'})`);
  }
  if (pkg.private) problems.push('"private": true impede o publish');
  if (pkg.license !== 'Apache-2.0') problems.push(`license e "${pkg.license}", esperado "Apache-2.0" (ADR 0005 §1)`);
  for (const field of ['repository', 'homepage', 'bugs']) {
    if (!pkg[field]) problems.push(`campo "${field}" ausente — a pagina do npm fica sem link para o codigo`);
  }
  return problems;
}

function pathProblems(files) {
  const allowed = (file) => ALLOWED_FILES.includes(file) || ALLOWED_DIRS.some((dir) => file.startsWith(dir));
  const problems = files.filter((file) => !allowed(file)).map((file) => `caminho fora do previsto no tarball: ${file}`);
  // Apache-2.0 §4(d) requires the NOTICE to travel with the distribution.
  for (const required of ['LICENSE', 'NOTICE']) {
    if (!files.includes(required)) problems.push(`${required} nao esta no tarball`);
  }
  return problems;
}

function exampleProblems(files) {
  const problems = [];
  for (const file of files.filter((f) => f.startsWith('examples/'))) {
    const match = readFileSync(file, 'utf8').match(MARKER);
    if (match) problems.push(`exemplo promete pack do overlay Enterprise — ${file}: "${match[1]}"`);
  }
  return problems;
}

function main() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const files = packedFiles();
  const problems = [...metadataProblems(pkg), ...pathProblems(files), ...exampleProblems(files)];

  if (problems.length) {
    process.stderr.write(`\nGATE DE PACOTE REPROVOU (${problems.length})\n\n`);
    for (const problem of problems) process.stderr.write(`  ${problem}\n`);
    process.stderr.write('\nO que sobe pro npm e o open core e nada alem dele. Publish nao se desfaz.\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`gate de pacote: ${files.length} arquivos, todos previstos; publish sairia publico\n`);
}

main();
