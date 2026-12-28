-- ============================================================================
-- MIGRATION 116: Biblioteca de modelos da plataforma passa a usar
-- document_templates (is_global=true) — antes usava a tabela morta
-- modelos_documentos que nenhum escritorio consumia.
-- ============================================================================

-- Link para arquivo externo de referencia (.docx/.pdf hospedado)
ALTER TABLE public.document_templates
  ADD COLUMN IF NOT EXISTS file_url text;

-- Migra os modelos legados para templates globais (idempotente por nome)
INSERT INTO public.document_templates
  (name, description, legal_area, case_type, template_text, file_url, is_active, is_global, office_id, created_by)
SELECT
  m.nome,
  m.descricao,
  m.area,
  CASE m.tipo
    WHEN 'peticao_inicial' THEN 'Petição Inicial'
    WHEN 'contestacao' THEN 'Contestação'
    WHEN 'contrato' THEN 'Contrato'
    WHEN 'procuracao' THEN 'Procuração'
    WHEN 'recurso' THEN 'Recurso'
    WHEN 'acordo' THEN 'Acordo'
    ELSE 'Outro'
  END,
  COALESCE(m.texto_base, ''),
  m.link_arquivo,
  COALESCE(m.ativo, true),
  true,
  '00000000-0000-0000-0000-000000000001',
  'admin-master'
FROM public.modelos_documentos m
WHERE COALESCE(m.texto_base, '') <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.document_templates dt
    WHERE dt.is_global = true AND dt.name = m.nome
  );

-- ============================================================================
-- FIM DA MIGRATION
-- ============================================================================
