-- ============================================================================
-- MIGRATION 106: Isolamento por escritorio em document_templates e legal_routines
-- ============================================================================
-- 1. Adiciona office_id (NOT NULL, FK -> offices) e is_global nas duas tabelas.
-- 2. Backfill: todos os registros existentes passam a pertencer a matriz
--    Neves & Costa (00000000-0000-0000-0000-000000000001) com is_global = false.
-- 3. Indices por office_id.
-- 4. Trigger impede alteracao de office_id apos a criacao.
-- 5. RLS: authenticated so enxerga registros do proprio escritorio ou globais
--    da plataforma; escrita exige office_id proprio e is_global = false
--    (somente master pode criar/editar globais). service_role_bypass mantido.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. document_templates
-- ----------------------------------------------------------------------------
ALTER TABLE public.document_templates
  ADD COLUMN IF NOT EXISTS office_id uuid REFERENCES public.offices(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS is_global boolean NOT NULL DEFAULT false;

UPDATE public.document_templates
   SET office_id = '00000000-0000-0000-0000-000000000001'::uuid
 WHERE office_id IS NULL;

ALTER TABLE public.document_templates
  ALTER COLUMN office_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_document_templates_office
  ON public.document_templates(office_id);

COMMENT ON COLUMN public.document_templates.office_id IS 'Escritorio dono do template; registros legados pertencem a matriz Neves & Costa.';
COMMENT ON COLUMN public.document_templates.is_global IS 'true = template padrao da plataforma visivel a todos os escritorios (somente master grava).';

-- ----------------------------------------------------------------------------
-- 2. legal_routines
-- ----------------------------------------------------------------------------
ALTER TABLE public.legal_routines
  ADD COLUMN IF NOT EXISTS office_id uuid REFERENCES public.offices(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS is_global boolean NOT NULL DEFAULT false;

UPDATE public.legal_routines
   SET office_id = '00000000-0000-0000-0000-000000000001'::uuid
 WHERE office_id IS NULL;

ALTER TABLE public.legal_routines
  ALTER COLUMN office_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_legal_routines_office
  ON public.legal_routines(office_id);

COMMENT ON COLUMN public.legal_routines.office_id IS 'Escritorio dono da rotina; registros legados pertencem a matriz Neves & Costa.';
COMMENT ON COLUMN public.legal_routines.is_global IS 'true = rotina padrao da plataforma visivel a todos os escritorios (somente master grava).';

-- ----------------------------------------------------------------------------
-- 3. Trigger: impede troca de tenant apos criacao
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_block_office_id_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.office_id IS DISTINCT FROM OLD.office_id THEN
    RAISE EXCEPTION 'office_id nao pode ser alterado apos a criacao do registro.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_document_templates_block_office_change ON public.document_templates;
CREATE TRIGGER trg_document_templates_block_office_change
  BEFORE UPDATE OF office_id ON public.document_templates
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

DROP TRIGGER IF EXISTS trg_legal_routines_block_office_change ON public.legal_routines;
CREATE TRIGGER trg_legal_routines_block_office_change
  BEFORE UPDATE OF office_id ON public.legal_routines
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_office_id_change();

-- ----------------------------------------------------------------------------
-- 4. RLS estrito por escritorio
-- ----------------------------------------------------------------------------
ALTER TABLE public.document_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS authenticated_all ON public.document_templates;
DROP POLICY IF EXISTS document_templates_tenant_isolation ON public.document_templates;

CREATE POLICY document_templates_tenant_isolation
  ON public.document_templates
  FOR ALL
  TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR is_global = true
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    (office_id = public.current_user_office_id() AND is_global = false)
    OR public.current_user_is_master() = true
  );

ALTER TABLE public.legal_routines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS authenticated_all ON public.legal_routines;
DROP POLICY IF EXISTS legal_routines_tenant_isolation ON public.legal_routines;

CREATE POLICY legal_routines_tenant_isolation
  ON public.legal_routines
  FOR ALL
  TO authenticated
  USING (
    office_id = public.current_user_office_id()
    OR is_global = true
    OR public.current_user_is_master() = true
  )
  WITH CHECK (
    (office_id = public.current_user_office_id() AND is_global = false)
    OR public.current_user_is_master() = true
  );

NOTIFY pgrst, 'reload schema';
