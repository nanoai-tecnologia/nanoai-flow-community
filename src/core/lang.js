import { readProject } from './config.js';

const STRINGS = {
  pt: {
    summary: 'Resumo', stacks: 'Stacks detectadas', entries: 'Entry points', commands: 'Comandos do catálogo',
    scripts: 'Scripts do projeto', routes: 'Rotas', structure: 'Estrutura', next: 'Próximos passos',
    stamp: (c) => (c ? `Gerado do commit ${c} — regenere se mudou.` : 'Gerado sem git — regenere após mudanças.'),
    migTitle: 'MIGRATION', migHead: (s, l, t) => `Legado → padrão AI-First. Score atual: ${s}/100 (nível ${l}/5). ${t} itens.`,
    migDone: 'Nenhum gap. Projeto no padrão.', fix: 'fix',
    benchHead: 'Harness de acertividade — o agent host é o runner e o juiz. O kernel não chama LLM.'
  },
  en: {
    summary: 'Summary', stacks: 'Detected stacks', entries: 'Entry points', commands: 'Command catalog',
    scripts: 'Project scripts', routes: 'Routes', structure: 'Structure', next: 'Next steps',
    stamp: (c) => (c ? `Generated from commit ${c} — regenerate if changed.` : 'Generated without git — regenerate after changes.'),
    migTitle: 'MIGRATION', migHead: (s, l, t) => `Legacy → AI-First standard. Current score: ${s}/100 (level ${l}/5). ${t} items.`,
    migDone: 'No gaps. Project on standard.', fix: 'fix',
    benchHead: 'Accuracy harness — the host agent is runner and judge. The kernel never calls an LLM.'
  }
};

export async function projectLang(root) {
  const project = await readProject(root);
  const lang = project?.project?.language;
  return STRINGS[lang] ? lang : 'pt';
}

export function t(lang) {
  return STRINGS[lang] ?? STRINGS.pt;
}
