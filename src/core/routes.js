import path from 'node:path';
import { readText, listFiles } from './fs.js';
import { matchesAny } from './scope.js';

const FILE_CAP = 40;
const ROUTE_CAP = 50;
const JOIN_MAX = 6;

function chunkLines(text) {
  const lines = text.split(/\r?\n/);
  const chunks = [];
  for (let i = 0; i < lines.length; i += 1) {
    let chunk = lines[i];
    let extra = 0;
    while (open(chunk) > 0 && extra < JOIN_MAX && i + 1 < lines.length) {
      i += 1;
      extra += 1;
      chunk += ` ${lines[i]}`;
    }
    chunks.push(chunk.replace(/\s+/g, ' ').slice(0, 160));
  }
  return chunks;
}

function open(chunk) {
  return (chunk.match(/\(/g) ?? []).length - (chunk.match(/\)/g) ?? []).length;
}

async function routesInFile(root, file, manifest, stackId) {
  const regex = new RegExp(manifest.pattern);
  const found = [];
  for (const chunk of chunkLines(await readText(file, ''))) {
    const match = regex.exec(chunk);
    if (match?.[1]) found.push({ stack: stackId, route: match[1], key: match[0], file: path.relative(root, file).split(path.sep).join('/') });
  }
  return found;
}

export async function collectRoutes(root, stacks) {
  const all = await listFiles(root);
  const seen = new Set();
  const routes = [];
  for (const stack of stacks) {
    for (const manifest of stack.routes ?? []) {
      const files = all.filter((f) => matchesAny(path.relative(root, f), [manifest.glob])).slice(0, FILE_CAP);
      for (const file of files) {
        for (const { key, ...hit } of await routesInFile(root, file, manifest, stack.id)) {
          const dedup = `${hit.stack}|${key}`;
          if (!seen.has(dedup)) {
            seen.add(dedup);
            routes.push(hit);
          }
        }
      }
    }
  }
  return routes.slice(0, ROUTE_CAP + 1);
}

export function renderRoutes(routes) {
  if (!routes.length) return '- (nenhuma rota detectada)';
  const shown = routes.slice(0, ROUTE_CAP - 10);
  const extra = routes.length - shown.length;
  const lines = shown.map((r) => `- \`${r.route}\` (${r.stack} — ${r.file})`);
  if (extra > 0) lines.push(`- … (+${extra} rotas)`);
  return lines.join('\n');
}
