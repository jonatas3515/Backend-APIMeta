-- ============================================================================
-- ROLLBACK 106: Reverte isolamento por escritorio em document_templates e
-- legal_routines (restaura policy permissiva authenticated_all da migration 057)
-- ============================================================================

DROP POLICY IF EXISTS document_templates_tenant_isolation ON public.document_templates;
CREATE POLICY authenticated_all
  ON public.document_templates
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS legal_routines_tenant_isolation ON public.legal_routines;
CREATE POLICY authenticated_all
  ON public.legal_routines
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP TRIGGER IF EXISTS trg_document_templates_block_office_change ON public.document_templates;
DROP TRIGGER IF EXISTS trg_legal_routines_block_office_change ON public.legal_routines;

DROP INDEX IF EXISTS public.idx_document_templates_office;
DROP INDEX IF EXISTS public.idx_legal_routines_office;

ALTER TABLE public.document_templates
  DROP COLUMN IF EXISTS is_global,
  DROP COLUMN IF EXISTS office_id;

ALTER TABLE public.legal_routines
  DROP COLUMN IF EXISTS is_global,
  DROP COLUMN IF EXISTS office_id;

NOTIFY pgrst, 'reload schema';
