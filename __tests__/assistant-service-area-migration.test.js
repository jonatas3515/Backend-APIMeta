import fs from 'fs';

describe('migration 103 - area de atendimento estruturada', () => {
  const sql = fs.readFileSync('supabase/migrations/103_office_assistant_service_area.sql', 'utf8');
  const rollback = fs.readFileSync('supabase/migrations/103_office_assistant_service_area.rollback.sql', 'utf8');

  test('adiciona service_area nullable, curto e nao destrutivo', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS service_area text NULL');
    expect(sql).toContain('office_assistant_settings_service_area_length');
    expect(sql).toContain('BETWEEN 2 AND 120');
    expect(sql).not.toMatch(/DROP\s+COLUMN\s+(?!IF EXISTS service_area)/i);
    expect(sql).not.toContain('custom_prompt');
  });

  test('rollback remove apenas a coluna adicionada pela migration', () => {
    expect(rollback).toContain('DROP CONSTRAINT IF EXISTS office_assistant_settings_service_area_length');
    expect(rollback).toContain('DROP COLUMN IF EXISTS service_area');
    expect(rollback).not.toMatch(/lgpd_notice_text|privacy_reply_text|handoff_reply_text|cancel_reply_text/);
  });
});
