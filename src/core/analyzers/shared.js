// Name declared on the line that opens a function, so a violation has a
// STABLE identity. Keyed by line number (`function:file:42`), any edit above
// the function shifted the key, the gate reported an already accepted violation
// as new, and the stale baseline entry went on granting amnesty to whatever
// landed on that line later. One list covers every analyzer because each
// supported language declares the name after a keyword or before a `=`/`(`.
const NAMES = [
  /\b(?:function|def|func|fn)\s+([A-Za-z_$][\w$]*)/,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/,
  /^\s*(?:[\w<>[\],.?]+\s+)*([A-Za-z_$][\w$]*)\s*\(/
];

export function functionName(line) {
  for (const pattern of NAMES) {
    const match = pattern.exec(line);
    if (match?.[1]) return match[1];
  }
  return null;
}

// Braces inside a string, regex or comment do not open a block: without this
// the counter goes out of balance and the function "never closes", inflating
// its size all the way to EOF.
function stripLiterals(line) {
  return line
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/\/\*.*?\*\//g, '')
    .replace(/(^|[^\\:])\/\/.*$/, '$1')
    .replace(/\\[{}]/g, '');
}

function braceDelta(line) {
  const code = stripLiterals(line);
  return (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
}

function functionEnd(lines, start, limit) {
  let depth = 0;
  let opened = false;
  for (let index = start; index < lines.length; index += 1) {
    depth += braceDelta(lines[index]);
    if (lines[index].includes('{')) opened = true;
    if (opened && depth <= 0) return index;
    if (index - start > limit + 200) return index;
  }
  return lines.length - 1;
}

export function braceFunctionAnalysis(text, limit, startPattern, analyzer) {
  const lines = text.split(/\r?\n/);
  const failures = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!startPattern.test(lines[index])) continue;
    const end = functionEnd(lines, index, limit);
    const length = end - index + 1;
    if (length > limit) failures.push({ line: index + 1, name: functionName(lines[index]), length, confidence: 'heuristic', analyzer });
    index = end;
  }
  return failures;
}

export function indentationFunctionAnalysis(text, limit, startPattern, analyzer) {
  const lines = text.split(/\r?\n/);
  const failures = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!startPattern.test(lines[index])) continue;
    const indent = lines[index].match(/^\s*/)?.[0].length ?? 0;
    let end = index;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (!lines[cursor].trim()) continue;
      const current = lines[cursor].match(/^\s*/)?.[0].length ?? 0;
      if (current <= indent && !/^\s*@/.test(lines[cursor])) break;
      end = cursor;
    }
    const length = end - index + 1;
    if (length > limit) failures.push({ line: index + 1, name: functionName(lines[index]), length, confidence: 'heuristic', analyzer });
    index = Math.max(index, end);
  }
  return failures;
}
