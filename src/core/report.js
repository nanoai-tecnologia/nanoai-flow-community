import { writeText } from './fs.js';
import { resolveProjectPathSafe } from './path-sandbox.js';

export async function writeJsonReport(root, file, data) {
  const target = await resolveProjectPathSafe(root, file);
  await writeText(target, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}

export async function writeMarkdownReport(root, file, markdown) {
  const target = await resolveProjectPathSafe(root, file);
  await writeText(target, markdown.endsWith('\n') ? markdown : `${markdown}\n`);
  return file;
}

export function statusFromGaps(gaps) {
  return gaps.some((gap) => ['blocker', 'high'].includes(gap.severity)) ? 'failed' : 'passed';
}
