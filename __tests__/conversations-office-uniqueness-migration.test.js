const fs = require('fs');

const sql = fs.readFileSync('supabase/migrations/101_conversations_office_phone_uniqueness.sql', 'utf8');
const rollbackSql = fs.readFileSync('supabase/migrations/101_conversations_office_phone_uniqueness.rollback.sql', 'utf8');

describe('migration 101 — unicidade de conversas por escritório', () => {
  test('falha antes da troca se houver office_id nulo ou duplicatas no escopo composto', () => {
    expect(sql).toContain('WHERE office_id IS NULL');
    expect(sql).toContain('GROUP BY office_id, client_phone_normalized');
    expect(sql).toContain('HAVING count(*) > 1');
    expect(sql).toContain('RAISE EXCEPTION');
  });

  test('remove unicidades globais e cria unicidade composta por office_id e telefone normalizado', () => {
    expect(sql).toContain('DROP INDEX IF EXISTS public.idx_conversations_client_phone_normalized_unique');
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS conversations_client_phone_key');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_office_client_phone_normalized_unique');
    expect(sql).toContain('ON public.conversations(office_id, client_phone_normalized)');
    expect(sql).not.toContain('DELETE FROM public.conversations');
    expect(sql).not.toContain('UPDATE public.conversations');
  });

  test('rollback falha sem apagar dados se o mesmo telefone já existir em escritórios diferentes', () => {
    expect(rollbackSql).toContain('GROUP BY client_phone_normalized');
    expect(rollbackSql).toContain('HAVING count(DISTINCT office_id) > 1');
    expect(rollbackSql).toContain('RAISE EXCEPTION');
    expect(rollbackSql).toContain('DROP INDEX IF EXISTS public.idx_conversations_office_client_phone_normalized_unique');
    expect(rollbackSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_client_phone_normalized_unique');
    expect(rollbackSql).toContain('ADD CONSTRAINT conversations_client_phone_key UNIQUE (client_phone)');
    expect(rollbackSql).not.toContain('DELETE FROM public.conversations');
  });
});
