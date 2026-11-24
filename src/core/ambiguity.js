import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText } from './fs.js';
import { issueFiles } from './graph-query.js';
import { isHiddenCriterion } from './hidden-checks.js';

// Ambiguity detector of the DoR (spec 007, RF-B6-1..RF-B6-3). Deterministic
// signals over the issue text, each one a question; all of them go out in one
// batch so the human answers once. Blocking questions keep the issue from
// starting; the others are advisories. Answers live in the trace-input
// (`answers: { id: text }`) and clear their question on the next start.
// Separating the detector from the executor is the lever (Ask or Assume,
// 2603.26233): the agent never decides alone that a criterion is clear enough.

const VAGUE = [
  'melhorar', 'melhoria', 'melhorias', 'otimizar', 'otimizado', 'otimizada', 'otimizacao', 'rapido', 'rapida', 'rapidamente',
  'lento', 'adequado', 'adequada', 'adequadamente', 'apropriado', 'apropriada', 'robusto', 'robusta', 'eficiente', 'intuitivo',
  'intuitiva', 'amigavel', 'etc', 'improve', 'improved', 'better', 'optimize', 'optimized', 'fast', 'faster', 'quick', 'quickly',
  'appropriate', 'adequate', 'robust', 'efficient', 'intuitive', 'user-friendly'
];
const VAGUE_PHRASES = ['e afins', 'entre outros', 'se possivel', 'quando possivel', 'conforme necessario', 'as needed', 'if possible', 'and so on'];
const REVERSAL = /\b(remover|remove|retirar|substituir|substitui|trocar|abandonar|desfazer|reverter|revert|replace|drop|abandon|em vez de|ao inves de|deixar de|instead of|stop using|get rid of)\b/;
const STOP = new Set(['para', 'com', 'sem', 'por', 'que', 'uma', 'como', 'mais', 'from', 'with', 'that', 'this', 'into', 'issue', 'usar', 'using', 'deve', 'should', 'the', 'and', 'dos', 'das', 'nos', 'nas']);
const ADR_REF = /\badr[\s/_-]*(\d{1,4})\b/g;
const INACTIVE = /status\s*[:*]*\s*(superseded|substitu[íi]da|rejeitada|rejected|deprecated|obsoleta)/i;
const ANCHOR = /\d|`[^`]+`|"[^"]+"|'[^']+'|[\w-]+\/[\w./-]+|[<>≤≥=]/;

const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (text) => plain(text).split(/[^a-z0-9-]+/).filter(Boolean);
const keywords = (text) => new Set(words(text).filter((word) => word.length >= 4 && !STOP.has(word) && !REVERSAL.test(word)));

function vagueTerms(text) {
  const found = new Set(words(text).filter((word) => VAGUE.includes(word)));
  for (const phrase of VAGUE_PHRASES) if (plain(text).includes(phrase)) found.add(phrase);
  return [...found].sort();
}

const question = (id, kind, blocking, text, extra = {}) => ({ id, kind, blocking, question: text, ...extra });

function criterionQuestions(criterion, index) {
  const id = criterion.id;
  const text = String(criterion.text ?? '').trim();
  if (!text || text === `Critério ${index + 1}`) return [question(`criterion-empty:${id}`, 'criterion-empty', true, `${id} não tem texto: o que precisa ser verdade para ele passar?`, { criterionId: id })];
  const out = [];
  const vague = vagueTerms(text);
  if (vague.length) {
    const anchored = Boolean(criterion.testCommandRef) || ANCHOR.test(text);
    out.push(question(`criterion-vague:${id}`, 'criterion-vague', !anchored, `${id} usa termo vago (${vague.join(', ')}): qual resultado mensurável o prova?`, { criterionId: id, terms: vague }));
  }
  if (!criterion.testCommandRef) out.push(question(`criterion-unverifiable:${id}`, 'criterion-unverifiable', false, `${id} não cita comando do catálogo (testCommandRef): qual comando prova este critério?`, { criterionId: id }));
  return out;
}

async function readAdrs(root) {
  const dir = path.join(root, 'docs', 'adr');
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => /^\d{4}-.+\.md$/.test(name) && !name.startsWith('0000-')).sort();
  return Promise.all(names.map(async (name) => {
    const text = await readText(path.join(dir, name), '');
    const title = (text.match(/^#\s+(.+)$/m)?.[1] ?? name.slice(5, -3).replace(/-/g, ' ')).trim();
    return { id: name.slice(0, 4), title, active: !INACTIVE.test(text) };
  }));
}

function adrQuestions(prose, adrs) {
  const cited = new Set([...plain(prose).matchAll(ADR_REF)].map((match) => match[1].padStart(4, '0')));
  const known = new Set(adrs.map((adr) => adr.id));
  const out = [...cited].filter((id) => !known.has(id)).sort()
    .map((id) => question(`adr-unknown:${id}`, 'adr-unknown', false, `A issue cita a ADR ${id}, que não existe em docs/adr: qual decisão ela quis dizer?`));
  if (!REVERSAL.test(plain(prose))) return out;
  const mine = keywords(prose);
  for (const adr of adrs.filter((item) => item.active)) {
    const shared = [...keywords(adr.title)].filter((word) => mine.has(word));
    if (!cited.has(adr.id) && shared.length < 2) continue;
    out.push(question(`adr-conflict:${adr.id}`, 'adr-conflict', true, `A issue parece reverter a ADR ${adr.id} ("${adr.title}"): confirme com uma nova ADR ou ajuste a issue.`, { adr: adr.id, shared: shared.sort() }));
  }
  return out;
}

/** Questions of the issue, answered ones removed. Trivial tier asks nothing (RF-B6-5). */
export async function ambiguityQuestions(root, issue, options = {}) {
  if (options.tier === 'trivial') return { questions: [], answered: [] };
  const visible = issue.acceptanceCriteria.filter((criterion) => !isHiddenCriterion(criterion));
  const prose = [issue.title, ...visible.map((criterion) => criterion.text)].join('\n');
  const all = [
    ...visible.flatMap(criterionQuestions),
    ...(issueFiles(issue).length ? [] : [question('scope-missing', 'scope-missing', false, 'A issue não declara arquivos nem módulos (files): por onde a mudança passa?')]),
    ...adrQuestions(prose, await readAdrs(root))
  ];
  const answers = issue.answers ?? {};
  return { questions: all.filter((item) => !answers[item.id]), answered: all.filter((item) => answers[item.id]).map((item) => item.id) };
}

/** The blocker gap a batch with blocking questions adds to the DoR (RF-B6-2). */
export function ambiguityGap(issueId, questions) {
  const blocking = questions.filter((item) => item.blocking);
  if (!blocking.length) return null;
  return {
    kind: 'ambiguous', severity: 'blocker', entityId: issueId,
    message: `Issue ambígua: ${blocking.length} pergunta(s) bloqueante(s) em questions.`,
    evidence: { questions: blocking.map((item) => item.id) },
    fix: [`responda o lote em answers da issue no trace-input ({ "${blocking[0].id}": "..." }) e rode o start de novo`]
  };
}
