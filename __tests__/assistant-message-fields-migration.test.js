const fs = require('fs');

const sql = fs.readFileSync('supabase/migrations/102_office_assistant_message_fields.sql', 'utf8');
const rollback = fs.readFileSync('supabase/migrations/102_office_assistant_message_fields.rollback.sql', 'utf8');

test('migration 102 adiciona apenas mensagens operacionais estruturadas e limitadas', () => {
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS lgpd_notice_text text NULL');
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS privacy_reply_text text NULL');
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS handoff_reply_text text NULL');
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS cancel_reply_text text NULL');
  expect(sql).toContain('office_assistant_settings_lgpd_notice_length');
  expect(sql).toContain('octet_length(lgpd_notice_text) <= 2048');
  expect(sql).toContain('NOTIFY pgrst');
  expect(sql).not.toMatch(/\bcustom_prompt\b|\bprompt_text\b|\bsystem_prompt\b/i);
});

test('rollback 102 remove constraints e colunas criadas sem tocar em dados preexistentes', () => {
  expect(rollback).toContain('DROP CONSTRAINT IF EXISTS office_assistant_settings_lgpd_notice_length');
  expect(rollback).toContain('DROP COLUMN IF EXISTS lgpd_notice_text');
  expect(rollback).toContain('DROP COLUMN IF EXISTS privacy_reply_text');
  expect(rollback).toContain('DROP COLUMN IF EXISTS handoff_reply_text');
  expect(rollback).toContain('DROP COLUMN IF EXISTS cancel_reply_text');
  expect(rollback).not.toContain('DROP TABLE');
});
