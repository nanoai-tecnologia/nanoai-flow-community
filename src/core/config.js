import path from 'node:path';
import { readText, exists } from './fs.js';
import { parseYaml } from './yaml.js';

export function nanoDir(projectRoot) {
  return path.join(projectRoot, '.nano');
}

export async function readConfig(projectRoot, name) {
  const base = path.join(nanoDir(projectRoot), name);
  const jsonPath = `${base}.json`;
  const ymlPath = `${base}.yml`;
  const yamlPath = `${base}.yaml`;
  if (await exists(jsonPath)) return JSON.parse(await readText(jsonPath));
  if (await exists(ymlPath)) return parseYaml(await readText(ymlPath));
  if (await exists(yamlPath)) return parseYaml(await readText(yamlPath));
  return null;
}

export async function readProject(projectRoot) {
  return readConfig(projectRoot, 'project');
}

export async function readCommands(projectRoot) {
  return readConfig(projectRoot, 'commands');
}

export async function readPermissions(projectRoot) {
  return readConfig(projectRoot, 'permissions');
}
