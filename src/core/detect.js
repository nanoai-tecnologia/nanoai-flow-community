import path from 'node:path';
import { readText, exists } from './fs.js';

async function readPackage(root) {
  const file = path.join(root, 'package.json');
  if (!(await exists(file))) return null;
  return JSON.parse(await readText(file));
}

function packageManager(rootFiles) {
  if (rootFiles.has('pnpm-lock.yaml')) return 'pnpm';
  if (rootFiles.has('yarn.lock')) return 'yarn';
  if (rootFiles.has('package-lock.json')) return 'npm';
  if (rootFiles.has('bun.lockb')) return 'bun';
  return null;
}

async function listRootFiles(root) {
  const { promises: fs } = await import('node:fs');
  const entries = await fs.readdir(root, { withFileTypes: true });
  return new Set(entries.map((entry) => entry.name));
}

function detectJsFramework(pkg) {
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  if (deps.next) return 'nextjs';
  if (deps['@nestjs/core']) return 'nestjs';
  if (deps.react) return 'react';
  if (deps.vue) return 'vue';
  if (deps.express) return 'express';
  return null;
}

export async function detectProject(root = process.cwd()) {
  const files = await listRootFiles(root);
  const pkg = await readPackage(root);
  const languages = [];
  if (pkg) languages.push('javascript');
  if (files.has('tsconfig.json')) languages.push('typescript');
  if (files.has('pyproject.toml')) languages.push('python');
  if (files.has('composer.json')) languages.push('php');
  if (files.has('go.mod')) languages.push('go');
  if (files.has('Cargo.toml')) languages.push('rust');
  return {
    root,
    packageManager: packageManager(files),
    languages,
    framework: detectJsFramework(pkg),
    hasGit: files.has('.git'),
    hasDocker: files.has('docker-compose.yml') || files.has('Dockerfile'),
    hasNano: files.has('.nano')
  };
}
