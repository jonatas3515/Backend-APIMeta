# Backlog

## Responsividade mobile da landing

- **Item:** corrigir corte horizontal pré-existente da `/landing` em viewport mobile estreita.
- **Contexto:** observado em viewport `390x844` após a migração para Next.js 15, mas a comparação com o deployment anterior em Next.js 14 mostrou o mesmo comportamento visual. Portanto, não é regressão da migração.
- **Escopo esperado:** investigar elementos da landing que ultrapassam a largura da viewport, corrigir layout/mobile CSS e validar em desktop e mobile.
- **Restrição:** tratar em etapa dedicada de responsividade, separada da arquitetura multi-tenant do assistente e sem alterar o atendimento do WhatsApp.
- **Prioridade:** pendente de priorização pelo usuário.
