# Backlog

## Responsividade mobile da landing

- **Item:** corrigir corte horizontal pré-existente da `/landing` em viewport mobile estreita.
- **Contexto:** observado em viewport `390x844` após a migração para Next.js 15, mas a comparação com o deployment anterior em Next.js 14 mostrou o mesmo comportamento visual. Portanto, não é regressão da migração.
- **Escopo esperado:** investigar elementos da landing que ultrapassam a largura da viewport, corrigir layout/mobile CSS e validar em desktop e mobile.
- **Restrição:** tratar em etapa dedicada de responsividade, separada da arquitetura multi-tenant do assistente e sem alterar o atendimento do WhatsApp.
- **Prioridade:** pendente de priorização pelo usuário.

## Falha analítica do funil do WhatsApp

- **Item:** investigar `WHATSAPP_FUNNEL_EVENT_ERROR` / `FUNNEL_REGISTER_FAILED` observado em produção no request real validado em 09/12/2026.
- **Contexto:** a falha não interrompeu o roteamento tenant nem o atendimento: o webhook seguiu o fluxo, chamou a IA, enviou resposta e concluiu com HTTP 200. Aparentemente afeta somente o registro analítico do funil.
- **Escopo esperado:** reproduzir em staging, identificar tabela/constraint/serviço de funil envolvido, revisar sanitização e observabilidade, corrigir em mini-rodada dedicada.
- **Restrição:** não misturar com a separação de prompts por escritório nem alterar o atendimento da matriz.
- **Prioridade:** pendente de priorização pelo usuário.
