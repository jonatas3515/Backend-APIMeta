-- Rollback da migration 101.
-- Recria a unicidade global somente se ainda nao houver o mesmo telefone em
-- escritorios diferentes; nesse caso, falha sem apagar dados para evitar
-- perda de historico multi-tenant.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT client_phone_normalized
      FROM public.conversations
      WHERE client_phone_normalized IS NOT NULL
      GROUP BY client_phone_normalized
      HAVING count(DISTINCT office_id) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'rollback_conversations_office_phone_uniqueness: mesmo telefone ja existe em mais de um escritorio; rollback exigiria deduplicacao manual';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT client_phone_normalized
      FROM public.conversations
      WHERE client_phone_normalized IS NOT NULL
      GROUP BY client_phone_normalized
      HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'rollback_conversations_office_phone_uniqueness: duplicatas globais de telefone impedem recriar a unicidade antiga';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT client_phone
      FROM public.conversations
      WHERE client_phone IS NOT NULL
      GROUP BY client_phone
      HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'rollback_conversations_office_phone_uniqueness: duplicatas globais de client_phone impedem recriar a constraint original';
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_conversations_office_client_phone_normalized_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_client_phone_normalized_unique
  ON public.conversations(client_phone_normalized);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.conversations'::regclass
      AND conname = 'conversations_client_phone_key'
  ) THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_client_phone_key UNIQUE (client_phone);
  END IF;
END $$;
