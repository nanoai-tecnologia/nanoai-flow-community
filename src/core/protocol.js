// Análise em 2 camadas: o kernel computa DADOS (camada 1, determinística);
// o agent host — que já é o modelo do IDE — executa a SEMÂNTICA (camada 2).
// O kernel nunca chama LLM nem carrega token: emite protocolo, o host roda.

const PROTOCOLS = {
  overview: [
    'Leia os entry points listados acima e descreva em 3-5 frases o que o sistema faz.',
    'Identifique os 3 fluxos de negócio mais importantes e onde vivem no código.',
    'Aponte acoplamentos ou riscos que um dev novo precisa saber antes de mexer.',
    'Acrescente a seção "## Análise semântica" ao final do OVERVIEW.md com o resultado.'
  ],
  assess: [
    'Para cada gap BLOCKER/HIGH do MIGRATION.md, avalie esforço (S/M/L) lendo o código afetado.',
    'Detecte dívidas que os gates não pegam: lógica duplicada, módulos god, camadas violadas.',
    'Proponha ordem de ataque em ondas (quick wins primeiro) respeitando dependências.',
    'Acrescente a seção "## Plano semântico" ao final do MIGRATION.md com o resultado.'
  ]
};

export function renderProtocol(kind) {
  const steps = PROTOCOLS[kind];
  if (!steps) return '';
  const list = steps.map((step, index) => `${index + 1}. ${step}`).join('\n');
  return `\n## Protocolo para o agent host (camada 2)\n\nO kernel computou os dados acima sem LLM. Agora execute a análise semântica:\n\n${list}\n`;
}
