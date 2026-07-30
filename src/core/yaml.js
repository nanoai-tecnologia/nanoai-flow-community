function scalar(value) {
  const trimmed = String(value ?? '').trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  // Only unquote when start AND end are the SAME quote (a fully quoted value).
  // Do not strip loose quotes — it would break commands like: node -e "..."
  // (inner quotes).
  if (trimmed.length >= 2 && ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"')))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function meaningful(raw) {
  const line = raw.trim();
  return line && !line.startsWith('#');
}

function nextMeaningful(lines, start) {
  for (let i = start; i < lines.length; i += 1) {
    if (meaningful(lines[i])) return lines[i];
  }
  return '';
}

function currentParent(stack, indent) {
  while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
  return stack.at(-1).value;
}

function assignMap(parent, key, rest, lines, index, stack, indent) {
  if (rest) {
    parent[key] = scalar(rest);
    return;
  }
  const upcoming = nextMeaningful(lines, index + 1).trim();
  parent[key] = upcoming.startsWith('- ') ? [] : {};
  stack.push({ indent, value: parent[key] });
}

export function parseYaml(text) {
  const root = {};
  const stack = [{ indent: -1, value: root }];
  const lines = String(text).replace(/\t/g, '  ').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) parseLine(lines, i, stack);
  return root;
}

function parseLine(lines, index, stack) {
  const raw = lines[index];
  if (!meaningful(raw)) return;
  const indent = raw.match(/^ */)[0].length;
  const line = raw.trim();
  const parent = currentParent(stack, indent);
  if (line.startsWith('- ')) return parent.push(scalar(line.slice(2)));
  const split = line.indexOf(':');
  if (split < 0) return;
  const key = line.slice(0, split).trim();
  const rest = line.slice(split + 1).trim();
  assignMap(parent, key, rest, lines, index, stack, indent);
}

export function dumpJsonLike(value) {
  return JSON.stringify(value, null, 2);
}
