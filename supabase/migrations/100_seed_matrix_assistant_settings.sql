-- Seed idempotente e nao destrutivo do perfil legacy versionado da matriz.

INSERT INTO public.office_assistant_settings (
  office_id,
  assistant_name,
  office_display_name,
  profile_key,
  response_style,
  handoff_mode,
  language,
  timezone,
  city,
  state,
  website_url,
  privacy_policy_url,
  identity_notice_enabled,
  identity_notice_image_path,
  feature_identity_notice,
  feature_labor_calculator,
  feature_process_status_inquiry,
  feature_document_intake,
  feature_handoff_human
) VALUES (
  '00000000-0000-0000-0000-000000000001'::uuid,
  'Jhon',
  'Neves & Costa Advocacia e Consultoria',
  'neves_costa_legacy_v1',
  'whatsapp_short',
  'explicit_only',
  'pt-BR',
  'America/Bahia',
  'Itamaraju',
  'BA',
  'https://www.nevesecosta.com.br',
  'https://chatnevesecosta.vercel.app/politica-de-privacidade',
  true,
  '/Aviso.jpg',
  true,
  true,
  true,
  true,
  true
)
ON CONFLICT (office_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
