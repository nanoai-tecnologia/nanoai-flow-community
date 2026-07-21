# Coordenação umbrella com worktrees

Umbrella é o plano de coordenação: uma raiz acompanha várias worktrees, cada uma ligada a uma issue, branch e responsabilidade. A worktree é o mecanismo de checkout; não é um sandbox completo.

## O que fica isolado

- diretório de trabalho e arquivos não commitados;
- índice/staging;
- `HEAD` e branch atualmente checkoutada;
- dependências instaladas dentro da própria worktree, quando não são ligadas externamente.

## O que continua compartilhado

- banco de objetos, refs/branches e configuração Git comum;
- hooks Git instalados no common dir;
- conflitos que só aparecem ao integrar branches;
- portas, bancos, containers, filas, caches, credenciais e serviços externos;
- arquivos fora das worktrees ou dependências ligadas por junction/symlink.

## Protocolo seguro

1. Uma issue + uma branch + uma worktree + uma responsabilidade por executor.
2. Defina paths permitidos/proibidos no work item ou papel e rode o check com `role`.
3. Dê nomes/portas/bancos distintos aos runtimes paralelos.
4. Sincronize com a base antes do review e resolva conflitos na branch dona da mudança.
5. Integre por change request; merge e deploy continuam humanos.

Worktrees evitam que um executor sobrescreva o checkout não commitado do outro. Elas não impedem duas branches de editar a mesma linha nem substituem isolamento de processo, container ou infraestrutura.
