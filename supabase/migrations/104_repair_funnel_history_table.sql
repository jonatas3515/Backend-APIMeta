-- Repair migration: recria estruturas de funil quando a migration 022 foi
-- aplicada parcialmente em ambientes legados. Não recria o trigger automático:
-- os escritores atuais registram transições explicitamente com motivo/metadados,
-- e reintroduzir o trigger causaria histórico duplicado nas mesmas transições.
-- Também não recria views agregadas globais: métricas são calculadas na API com
-- filtro obrigatório por office_id para preservar isolamento multi-tenant.

-- Recria campos de funil previstos pela migration 022 quando a aplicação
-- original foi parcial. Todos são aditivos/nullable e não alteram dados existentes.
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS funnel_stage_updated_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS intake_started_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS intake_completed_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS proposal_sent_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS contract_signed_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS action_filed_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS case_closed_at TIMESTAMPTZ;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS has_case BOOLEAN DEFAULT false;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS human_assigned_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.funnel_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  office_id UUID REFERENCES public.offices(id) ON DELETE CASCADE,
  from_stage VARCHAR(50),
  to_stage VARCHAR(50) NOT NULL,
  changed_by VARCHAR(255),
  reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

COMMENT ON TABLE public.funnel_history IS 'Histórico de mudanças de etapa do funil para auditoria e análise de conversão';

ALTER TABLE public.funnel_history ADD COLUMN IF NOT EXISTS office_id UUID REFERENCES public.offices(id) ON DELETE CASCADE;

UPDATE public.funnel_history fh
SET office_id = c.office_id
FROM public.conversations c
WHERE fh.conversation_id = c.id
  AND fh.office_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_funnel_history_conversation ON public.funnel_history(conversation_id);
CREATE INDEX IF NOT EXISTS idx_funnel_history_office_created ON public.funnel_history(office_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_funnel_history_to_stage ON public.funnel_history(to_stage);
CREATE INDEX IF NOT EXISTS idx_funnel_history_created_at ON public.funnel_history(created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_funnel_stage_updated ON public.conversations(funnel_stage_updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_has_case ON public.conversations(has_case);
CREATE INDEX IF NOT EXISTS idx_conversations_intake_completed ON public.conversations(intake_completed_at);
CREATE INDEX IF NOT EXISTS idx_conversations_contract_signed ON public.conversations(contract_signed_at);

ALTER TABLE public.funnel_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS funnel_history_service_role_all ON public.funnel_history;
CREATE POLICY funnel_history_service_role_all
  ON public.funnel_history
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
