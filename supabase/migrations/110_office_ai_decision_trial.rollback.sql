-- Rollback da migration 110: remove o contador de degustação do Agente IA
-- e restaura os subtítulos default antigos dos planos (somente quando ainda
-- carregam os textos novos aplicados pela migration).

DO $$
BEGIN
  IF to_regclass('public.planos') IS NOT NULL THEN
    UPDATE public.planos
      SET subtitulo_landing = 'Essencial para advogados testarem a plataforma'
      WHERE tipo = 'basico'
        AND subtitulo_landing = 'Para sair das planilhas e nunca mais perder prazos';

    UPDATE public.planos
      SET subtitulo_landing = 'Crescimento e gestão avançada'
      WHERE tipo = 'profissional'
        AND subtitulo_landing = 'Para escalar o atendimento e o financeiro';

    UPDATE public.planos
      SET subtitulo_landing = 'Múltiplas empresas e equipe'
      WHERE tipo = 'enterprise'
        AND subtitulo_landing = 'Automação total com IA Jurídica ilimitada';

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'planos'
        AND column_name = 'funcionalidades' AND data_type = 'jsonb'
    ) THEN
      UPDATE public.planos
        SET funcionalidades = funcionalidades - 'ai_decision_trial'
        WHERE tipo = 'basico'
          AND funcionalidades @> '"ai_decision_trial"'::jsonb;
    END IF;
  END IF;
END $$;

ALTER TABLE public.offices
  DROP COLUMN IF EXISTS ai_decision_trial_used;
