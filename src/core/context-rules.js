// What the emitted rules say, read as instructions (spec 007, A1). A rule the
// agent follows is prescriptive (always / never / before X, do Y); a rule
// whose action hangs on a written condition is the one models skip. And a
// rule that cites a command the catalog does not have sends the agent to run
// something that does not exist.

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;
const FENCE = /^\s*(?:```|~~~)/;
// Conditional words (pt-BR and en) anywhere in the item, except the two
// pt-BR ones that are also a pronoun and a noun: those count only at the start
// of a clause, where they are conjunctions.
const CONDITION = /\b(?:quando|if|when)\b|(?:^|[.,;:(—–-]\s*)(?:se|caso)\s/i;
const PRESCRIPTIVE = /^(?:sempre|nunca|antes de|always|never|before)\b/i;

const plain = (text) => text.replace(/\*\*|__|`/g, '').trim();

// List items outside fenced code, with their 1-based line.
function listItems(text) {
  const items = [];
  let fenced = false;
  text.split(/\r?\n/).forEach((line, index) => {
    if (FENCE.test(line)) fenced = !fenced;
    const match = !fenced && line.match(LIST_ITEM);
    if (match) items.push({ line: index + 1, text: plain(match[1]) });
  });
  return items;
}

export function conditionalFindings(file, text, allowlist = []) {
  return listItems(text)
    .filter((item) => CONDITION.test(item.text) && !PRESCRIPTIVE.test(item.text))
    .filter((item) => !allowlist.some((entry) => item.text.includes(entry)))
    .map((item) => ({ file, line: item.line, rule: item.text.length > 120 ? `${item.text.slice(0, 119)}…` : item.text }));
}

const RUNNER = /^(?:npm|npx|pnpm|yarn|bun|deno|node|make|just|task|mvn|gradle|\.\/gradlew|cargo|go|dotnet|python3?|pytest|pip|poetry|uv|tox|nox|composer|bundle|rake|php|mix)\s+\S/;
const CATALOG_RUN = /^(?:nanoctl|nano-flow)\s+commands\s+run\s+(\S+)$/;
const TEMPLATE = /[<>{}$|*]|\.\.\./;
const squash = (value) => value.trim().replace(/\s+/g, ' ');

// Commands a rule cites in backticks: `nanoctl commands run <name>` (a catalog
// name) or a shell line of a known runner (`npm test`, `make lint`). Engine
// commands (`nanoctl emit`) and placeholders are not project commands.
export function citedCommands(text) {
  const cited = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    for (const [, raw] of line.matchAll(/`([^`]+)`/g)) {
      const value = squash(raw);
      if (TEMPLATE.test(value)) continue;
      const named = value.match(CATALOG_RUN);
      if (named) cited.push({ kind: 'name', value: named[1], cited: value });
      else if (RUNNER.test(value)) cited.push({ kind: 'shell', value, cited: value });
    }
  }
  return cited;
}

function shellLines(catalog) {
  return Object.values(catalog ?? {}).flatMap((entry) => [entry?.command, entry?.affected_command])
    .filter((line) => typeof line === 'string')
    .map((line) => squash(line.replace(/\{tests\}/g, '')));
}

// A shell citation matches a catalogued line, or one of them plus arguments.
export function inCatalog(citation, catalog) {
  if (citation.kind === 'name') return Object.hasOwn(catalog ?? {}, citation.value);
  return shellLines(catalog).some((line) => line === citation.value || citation.value.startsWith(`${line} `) || line.startsWith(`${citation.value} `));
}
