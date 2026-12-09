import fs from 'fs';

const channelSql = fs.readFileSync('supabase/migrations/098_office_whatsapp_channels.sql', 'utf8');
const settingsSql = fs.readFileSync('supabase/migrations/099_office_assistant_settings.sql', 'utf8');
const seedSql = fs.readFileSync('supabase/migrations/100_seed_matrix_assistant_settings.sql', 'utf8');

test('canais WhatsApp são backend-only, com RLS forçada e legacy_matrix_env exclusivo da matriz', () => {
  expect(channelSql).toContain('CREATE TABLE IF NOT EXISTS public.office_whatsapp_channels');
  expect(channelSql).toContain('ENABLE ROW LEVEL SECURITY');
  expect(channelSql).toContain('FORCE ROW LEVEL SECURITY');
  expect(channelSql).toContain('REVOKE ALL ON TABLE public.office_whatsapp_channels FROM PUBLIC, anon, authenticated');
  expect(channelSql).toContain('TO service_role');
  expect(channelSql).toContain('legacy_matrix_env');
  expect(channelSql).toContain("office_id = '00000000-0000-0000-0000-000000000001'::uuid");
  expect(channelSql).toContain('office_whatsapp_channels_one_legacy_matrix_env');
  expect(channelSql).toContain('UNIQUE (phone_number_id)');
  expect(channelSql).not.toContain('GRANT SELECT ON TABLE public.office_whatsapp_channels TO authenticated');
});

test('segredos de canal exigem formato cifrado e versionamento de chave dedicada', () => {
  expect(channelSql).toContain('access_token_encrypted');
  expect(channelSql).toContain('verify_token_encrypted');
  expect(channelSql).toContain('app_secret_encrypted');
  expect(channelSql).toContain('whatsapp_channel_key_v1');
  expect(channelSql).toContain('^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$');
});

test('helper de admin considera usuário ativo, admin do escritório ou master, com search_path fixo', () => {
  expect(channelSql).toContain('CREATE OR REPLACE FUNCTION public.current_user_is_office_admin(p_office_id uuid)');
  expect(channelSql).toContain('SECURITY DEFINER');
  expect(channelSql).toContain('SET search_path = pg_catalog, public');
  expect(channelSql).toContain('u.is_active IS TRUE');
  expect(channelSql).toContain('u.is_master IS TRUE');
  expect(channelSql).toContain("u.role = 'admin'");
});

test('office_id é imutável nas duas tabelas e updated_at é mantido por trigger', () => {
  expect(channelSql).toContain('fn_block_office_id_change');
  expect(channelSql).toContain('trg_office_whatsapp_channels_block_office_change');
  expect(settingsSql).toContain('trg_office_assistant_settings_block_office_change');
  expect(channelSql).toContain('office_id nao pode ser alterado');
  expect(settingsSql).toContain('trg_office_assistant_settings_updated_at');
});

test('assistant_settings é estruturada, sem prompt livre, e restringe perfis versionados', () => {
  expect(settingsSql).toContain('CREATE TABLE IF NOT EXISTS public.office_assistant_settings');
  expect(settingsSql).toContain("profile_key IN ('generic_v1', 'neves_costa_legacy_v1')");
  expect(settingsSql).not.toMatch(/\bcustom_prompt\b|\bprompt_text\b|\bprompt\s+text\b/i);
  expect(settingsSql).toContain('office_assistant_settings_select_office_admin');
  expect(settingsSql).toContain('GRANT SELECT ON TABLE public.office_assistant_settings TO authenticated');
  expect(settingsSql).not.toContain('GRANT INSERT ON TABLE public.office_assistant_settings TO authenticated');
});

test('identity_notice_image_path é local e anti-SSRF', () => {
  expect(settingsSql).toContain('office_assistant_settings_identity_image_anti_ssrf');
  expect(settingsSql).toContain("identity_notice_image_path ~ '^/[A-Za-z0-9][A-Za-z0-9._/-]*$'");
  expect(settingsSql).toContain("identity_notice_image_path !~ '//'");
  expect(settingsSql).toContain("(^|/)");
  expect(settingsSql).toContain("(/|$)");
  expect(settingsSql).toContain('identity_notice_enabled IS FALSE OR identity_notice_image_path IS NOT NULL');
});

test('seed da matriz é idempotente, não destrutivo e usa perfil legacy versionado', () => {
  expect(seedSql).toContain('neves_costa_legacy_v1');
  expect(seedSql).toContain("'Jhon'");
  expect(seedSql).toContain('Neves & Costa Advocacia e Consultoria');
  expect(seedSql).toContain("'/Aviso.jpg'");
  expect(seedSql).toContain('ON CONFLICT (office_id) DO NOTHING');
  expect(seedSql).not.toContain('DO UPDATE');
});

test('rollbacks da Etapa 3 existem e removem objetos criados', () => {
  for (const file of [
    'supabase/migrations/098_office_whatsapp_channels.rollback.sql',
    'supabase/migrations/099_office_assistant_settings.rollback.sql',
    'supabase/migrations/100_seed_matrix_assistant_settings.rollback.sql'
  ]) {
    expect(fs.existsSync(file)).toBe(true);
  }
  expect(fs.readFileSync('supabase/migrations/098_office_whatsapp_channels.rollback.sql', 'utf8')).toContain('DROP TABLE IF EXISTS public.office_whatsapp_channels');
  expect(fs.readFileSync('supabase/migrations/099_office_assistant_settings.rollback.sql', 'utf8')).toContain('DROP TABLE IF EXISTS public.office_assistant_settings');
});

test('script operacional do canal legado não lê nem grava tokens e mascara o phone_number_id', () => {
  const script = fs.readFileSync('scripts/upsert-legacy-whatsapp-channel.js', 'utf8');
  expect(script).toContain('legacy_matrix_env');
  expect(script).toContain('neves_costa_legacy_v1');
  expect(script).toContain('ON CONFLICT (office_id, channel_key) DO UPDATE');
  expect(script).toContain('Nenhum token foi lido ou gravado');
  expect(script).not.toContain('process.env.WHATSAPP_TOKEN');
  expect(script).not.toContain('access_token_encrypted =');
});
