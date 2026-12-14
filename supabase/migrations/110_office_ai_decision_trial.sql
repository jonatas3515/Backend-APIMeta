-- ============================================================================
-- MIGRATION 110: Degustação do Agente IA de Decisões (3 análises grátis)
-- ============================================================================
-- 1) Contador server-side por escritório em public.offices
--    (ai_decision_trial_used). O incremento é feito somente pelo backend com
--    update atômico condicional (WHERE ai_decision_trial_used = <valor lido>),
--    nunca pelo frontend — sem corrida, sem bypass.
-- 2) Copy de posicionamento dos planos na tabela public.planos, atualizada
--    APENAS quando a linha ainda carrega os textos default antigos — preços
--    (preco_mensal/preco_anual/preco_referencia_*) nunca são tocados.
-- 100% aditiva para schema de offices.

ALTER TABLE public.offices
  ADD COLUMN IF NOT EXISTS ai_decision_trial_used INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.offices.ai_decision_trial_used IS
  'Quantidade de análises gratuitas já consumidas pelo escritório no Agente IA de Decisões (degustação, limite 3). Incrementado exclusivamente no servidor.';

-- Copy de planos (somente se a tabela existir e os textos forem os defaults)
DO $$
BEGIN
  IF to_regclass('public.planos') IS NOT NULL THEN
    -- Básico
    UPDATE public.planos
      SET subtitulo_landing = 'Para sair das planilhas e nunca mais perder prazos'
      WHERE tipo = 'basico'
        AND (subtitulo_landing IS NULL
             OR subtitulo_landing = 'Essencial para advogados testarem a plataforma');

    -- Profissional
    UPDATE public.planos
      SET subtitulo_landing = 'Para escalar o atendimento e o financeiro'
      WHERE tipo = 'profissional'
        AND (subtitulo_landing IS NULL
             OR subtitulo_landing = 'Crescimento e gestão avançada');

    -- Enterprise
    UPDATE public.planos
      SET subtitulo_landing = 'Automação total com IA Jurídica ilimitada'
      WHERE tipo = 'enterprise'
        AND (subtitulo_landing IS NULL
             OR subtitulo_landing = 'Múltiplas empresas e equipe');

    -- Degustação de IA na lista de recursos do Básico (funcionalidades jsonb)
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'planos'
        AND column_name = 'funcionalidades' AND data_type = 'jsonb'
    ) THEN
      UPDATE public.planos
        SET funcionalidades = COALESCE(funcionalidades, '[]'::jsonb) || '"ai_decision_trial"'::jsonb
        WHERE tipo = 'basico'
          AND NOT (COALESCE(funcionalidades, '[]'::jsonb) @> '"ai_decision_trial"'::jsonb);
    END IF;
  END IF;
END $$;
