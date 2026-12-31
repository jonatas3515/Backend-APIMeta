-- rollback 119_djen_comunicacoes.sql
DROP TABLE IF EXISTS public.djen_comunicacoes;
ALTER TABLE public.office_assistant_settings
  DROP COLUMN IF EXISTS djen_oab_number,
  DROP COLUMN IF EXISTS djen_oab_uf,
  DROP COLUMN IF EXISTS djen_sync_enabled;
