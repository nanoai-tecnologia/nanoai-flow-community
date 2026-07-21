import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, readBytes, exists, listFiles } from './fs.js';

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validSkillName(name) {
  if (!SKILL_NAME.test(name) || name.length > 64) throw new Error(`skill inválida: nome fora do padrão: ${name}`);
}

function frontmatterField(body, field) {
  const front = body.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!front) return null;
  return front[1].match(new RegExp(`^${field}:\\s*["']?([^\\r\\n"']+)["']?\\s*$`, 'm'))?.[1]?.trim() ?? '';
}

function validateFrontmatter(name, body) {
  if (!body.startsWith('---\n') && !body.startsWith('---\r\n')) return false;
  const declared = frontmatterField(body, 'name');
  const description = frontmatterField(body, 'description');
  if (declared !== name) throw new Error(`skill inválida: name deve ser ${name}`);
  if (!description || description.length > 1024) throw new Error(`skill inválida: description ausente ou longa em ${name}`);
  return true;
}

function skillContent(skill) {
  validSkillName(skill.name);
  if (validateFrontmatter(skill.name, skill.body)) return skill.body;
  const heading = skill.body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? skill.name;
  const description = skill.body.split('\n').find((line) => line.trim() && !line.startsWith('#'))?.trim()
    ?? `Skill do projeto: ${skill.name}`;
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(description)}\nwhen_to_use: ${JSON.stringify(heading)}\n---\n\n${skill.body}`;
}

async function directorySkill(dir, name) {
  validSkillName(name);
  const files = (await listFiles(dir)).sort();
  const main = files.find((file) => path.relative(dir, file).replaceAll('\\', '/') === 'SKILL.md');
  if (!main) throw new Error(`skill inválida: SKILL.md ausente em ${name}`);
  const output = [{ relative: 'SKILL.md', content: skillContent({ name, body: await readText(main) }) }];
  for (const file of files.filter((entry) => entry !== main)) {
    output.push({ relative: path.relative(dir, file).replaceAll('\\', '/'), content: await readBytes(file) });
  }
  return { name, files: output };
}

async function legacySkill(dir, file) {
  const name = file.replace(/\.md$/, '');
  return { name, files: [{ relative: 'SKILL.md', content: skillContent({ name, body: await readText(path.join(dir, file)) }) }] };
}

export async function readSkills(modelDir) {
  const dir = path.join(modelDir, 'skills');
  if (!(await exists(dir))) return [];
  const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const skills = [];
  for (const entry of entries) {
    if (entry.isDirectory()) skills.push(await directorySkill(path.join(dir, entry.name), entry.name));
    if (entry.isFile() && entry.name.endsWith('.md')) skills.push(await legacySkill(dir, entry.name));
  }
  const duplicate = skills.find((skill, index) => skills.findIndex((item) => item.name === skill.name) !== index);
  if (duplicate) throw new Error(`skill duplicada: ${duplicate.name}`);
  return skills;
}
