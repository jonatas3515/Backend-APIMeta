-- ============================================================================
-- MIGRATION 101: unicidade de conversas por escritorio
-- ============================================================================
-- Substitui a unicidade global de client_phone_normalized por unicidade
-- composta (office_id, client_phone_normalized), permitindo que o mesmo
-- telefone tenha atendimentos isolados em escritorios diferentes.
--
-- Nao destrutiva: nao altera nem apaga conversas existentes.
-- Falha antes da troca se houver office_id nulo ou duplicatas no escopo novo.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.conversations
    WHERE office_id IS NULL
  ) THEN
    RAISE EXCEPTION 'conversations_office_phone_uniqueness: existem conversas com office_id nulo; corrija antes de trocar a unicidade';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT office_id, client_phone_normalized
      FROM public.conversations
      WHERE client_phone_normalized IS NOT NULL
      GROUP BY office_id, client_phone_normalized
      HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'conversations_office_phone_uniqueness: existem duplicatas em (office_id, client_phone_normalized); corrija antes de trocar a unicidade';
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_conversations_client_phone_normalized_unique;

-- A constraint original sobre o telefone bruto tambem impediria o mesmo
-- numero em escritorios diferentes. Como a normalizacao canonica passa a ser
-- por escritorio, ela precisa ser removida; o indice nao unico de busca por
-- client_phone permanece preservado.
ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_client_phone_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_office_client_phone_normalized_unique
  ON public.conversations(office_id, client_phone_normalized);

COMMENT ON INDEX public.idx_conversations_office_client_phone_normalized_unique IS 'Garante uma conversa por telefone normalizado dentro de cada escritorio, sem impedir o mesmo telefone em tenants diferentes.';
