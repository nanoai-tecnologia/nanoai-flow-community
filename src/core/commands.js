import { readCommands } from './config.js';

export async function listCommands(root) {
  const catalog = await readCommands(root);
  return catalog?.commands ?? {};
}

export async function getCommand(root, name) {
  const commands = await listCommands(root);
  const command = commands[name];
  if (!command) throw new Error(`Command not found: ${name}`);
  return command;
}

export function flattenCommand(commands, name, seen = new Set()) {
  if (seen.has(name)) throw new Error(`Circular command: ${name}`);
  seen.add(name);
  const command = commands[name];
  if (!command) throw new Error(`Command not found: ${name}`);
  if (!command.composed_of) return [name];
  return command.composed_of.flatMap((child) => flattenCommand(commands, child, seen));
}

export function assertRunnable(command) {
  if (command.destructive) throw new Error('Command is destructive');
  if (command.requires_approval) throw new Error('Command requires approval');
  if (!command.command) throw new Error('Command has no shell command');
}
