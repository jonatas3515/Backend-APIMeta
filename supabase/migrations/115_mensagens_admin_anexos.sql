-- ============================================================================
-- MIGRATION 115: Anexos no canal de suporte Admin <-> Escritorio
-- ============================================================================

-- Metadados dos anexos de cada mensagem:
-- [{ "name": "contrato.pdf", "size": 12345, "type": "application/pdf",
--    "path": "support/<office_id>/<ts>-<rand>-contrato.pdf" }]
ALTER TABLE public.mensagens_admin
  ADD COLUMN IF NOT EXISTS anexos jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Bucket PRIVADO para anexos do canal de suporte.
-- Acesso somente via URLs assinadas geradas pelo backend (service_role).
INSERT INTO storage.buckets (id, name, public)
VALUES ('support-files', 'support-files', false)
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- FIM DA MIGRATION
-- ============================================================================
