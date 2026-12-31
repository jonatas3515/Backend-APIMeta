-- 119_djen_comunicacoes.sql
-- Integração com a API pública do DJEN (Diário de Justiça Eletrônico Nacional /
-- Comunica PJe — comunicaapi.pje.jus.br).
--
-- Permite ao escritório cadastrar OAB (número + UF) e receber diariamente as
-- comunicações (intimações, citações, editais) publicadas em seu nome nos
-- diários oficiais de todos os tribunais — mesma base que serviços pagos usam,
-- direto da fonte oficial e gratuita.
--
-- Rollback: 119_djen_comunicacoes.rollback.sql

-- ----------------------------------------------------------------------------
-- 1. Configuração por escritório (em office_assistant_settings, mesmo padrão
--    de whatsapp_alerts_phone)
-- ----------------------------------------------------------------------------
ALTER TABLE public.office_assistant_settings
  ADD COLUMN IF NOT EXISTS djen_oab_number TEXT,
  ADD COLUMN IF NOT EXISTS djen_oab_uf TEXT,
  ADD COLUMN IF NOT EXISTS djen_sync_enabled BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.office_assistant_settings.djen_oab_number IS
  'Número da OAB (somente dígitos) usado na busca diária de comunicações no DJEN.';
COMMENT ON COLUMN public.office_assistant_settings.djen_oab_uf IS
  'UF da seccional da OAB (ex.: BA) — filtra homônimos em outros estados.';
COMMENT ON COLUMN public.office_assistant_settings.djen_sync_enabled IS
  'Liga a sincronização diária de comunicações DJEN para este escritório.';

-- ----------------------------------------------------------------------------
-- 2. Comunicações DJEN recebidas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.djen_comunicacoes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  office_id UUID NOT NULL REFERENCES public.offices(id) ON DELETE RESTRICT,

  comunicacao_id BIGINT NOT NULL,           -- id da comunicação no DJEN
  numero_comunicacao BIGINT,
  data_disponibilizacao DATE,               -- data da publicação no diário
  sigla_tribunal TEXT,                      -- ex.: TJBA, TRT5
  tipo_comunicacao TEXT,                    -- Intimação, Citação, Edital...
  nome_orgao TEXT,                          -- vara/órgão julgador
  numero_processo TEXT,                     -- com máscara CNJ
  numero_processo_normalized TEXT,          -- somente dígitos p/ join
  nome_classe TEXT,
  meio TEXT,                                -- D = DJE, E = Edital
  texto TEXT,                               -- teor da comunicação
  link TEXT,                                -- inteiro teor no tribunal
  hash TEXT,                                -- hash p/ certidão de publicação
  destinatarios JSONB,                      -- partes destinatárias
  advogados JSONB,                          -- advogados destinatários (OAB)
  case_id UUID,                             -- match com casos do escritório
  case_process_id UUID,                     -- match com case_processes
  review_status TEXT NOT NULL DEFAULT 'nova'
    CHECK (review_status IN ('nova','revisada','ignorada')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (office_id, comunicacao_id)
);

CREATE INDEX IF NOT EXISTS idx_djen_comunicacoes_office_data
  ON public.djen_comunicacoes (office_id, data_disponibilizacao DESC);
CREATE INDEX IF NOT EXISTS idx_djen_comunicacoes_processo
  ON public.djen_comunicacoes (numero_processo_normalized);
CREATE INDEX IF NOT EXISTS idx_djen_comunicacoes_case
  ON public.djen_comunicacoes (case_id) WHERE case_id IS NOT NULL;

-- Anti-troca de office_id (mesmo guard das demais tabelas)
DROP TRIGGER IF EXISTS trg_djen_comunicacoes_block_office_change ON public.djen_comunicacoes;
CREATE TRIGGER trg_djen_comunicacoes_block_office_change
  BEFORE UPDATE OF office_id ON public.djen_comunicacoes
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

ALTER TABLE public.djen_comunicacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.djen_comunicacoes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.djen_comunicacoes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.djen_comunicacoes TO service_role;
