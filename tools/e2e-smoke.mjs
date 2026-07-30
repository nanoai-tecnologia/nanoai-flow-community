// E2E smoke: the kernel instantiates a project from scratch and must reach
// doctor 100/100.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initProject } from '../src/core/init.js';
import { installHooks } from '../src/core/hooks.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { doctorScore } from '../src/core/doctor.js';
import { runCheck } from '../src/core/checks.js';
import { gitRun } from '../src/core/git.js';

const root = await mkdtemp(path.join(tmpdir(), 'nano-e2e-'));
await gitRun(root, ['init', '-b', 'main']);
await initProject(root, {});
await installHooks(root);
await scaffoldRepo(root);

const score = await doctorScore(root);
const check = await runCheck(root, { skipProjectCommands: true });
await rm(root, { recursive: true, force: true }).catch(() => {});

console.log(JSON.stringify({ score: score.score, level: score.level, check: check.status }));
if (score.score !== 100 || score.level !== 5) {
  console.error(`e2e falhou: score ${score.score}, level ${score.level}, faltando: ${JSON.stringify(score.missing)}`);
  process.exit(1);
}
if (check.status !== 'passed') {
  console.error('e2e falhou: check do projeto gerado não passou');
  process.exit(1);
}
