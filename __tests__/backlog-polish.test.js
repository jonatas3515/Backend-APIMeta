import fs from 'fs';
import { registerFunnelEvent } from '../lib/funnel-whatsapp';

jest.mock('../lib/logger', () => jest.fn());

const logger = require('../lib/logger');

function chain(result) {
  const builder = {
    select: jest.fn(() => builder),
    insert: jest.fn(() => builder),
    update: jest.fn(() => builder),
    eq: jest.fn(() => builder),
    single: jest.fn(async () => result),
    then: (resolve) => resolve(result)
  };
  return builder;
}

function makeSupabase({ historyError = null } = {}) {
  const calls = { inserts: [], updates: [] };
  const conversationsSelect = chain({ data: { id: 'conv-1', funnel_stage: 'lead_novo', office_id: 'office-1' }, error: null });
  const historyInsert = {
    insert: jest.fn((payload) => {
      calls.inserts.push(payload);
      return {
        select: jest.fn(() => ({
          single: jest.fn(async () => ({ data: historyError ? null : { id: 'hist-1' }, error: historyError }))
        }))
      };
    })
  };
  const conversationUpdate = {
    update: jest.fn((payload) => {
      calls.updates.push(payload);
      return { eq: jest.fn(async () => ({ error: null })) };
    })
  };
  const supabase = {
    from: jest.fn((table) => {
      if (table === 'conversations') {
        return calls.updates.length || calls.inserts.length ? conversationUpdate : conversationsSelect;
      }
      if (table === 'funnel_history') return historyInsert;
      return chain({ data: null, error: null });
    }),
    rpc: jest.fn(async () => ({ error: null }))
  };
  return { supabase, calls, historyInsert };
}

describe('Mini-rodada C — funil analítico', () => {
  beforeEach(() => jest.clearAllMocks());

  test('registra etapa de funil no histórico, não o nome interno do evento', async () => {
    const { supabase, calls } = makeSupabase();
    const result = await registerFunnelEvent({
      supabase,
      conversationId: 'conv-1',
      eventType: 'first_contact',
      officeId: 'office-1',
      triggeredBy: 'system',
      metadata: { direction: 'inbound', trigger: 'automation' }
    });

    expect(result).toEqual({ id: 'hist-1' });
    expect(calls.inserts[0].office_id).toBe('office-1');
    expect(calls.inserts[0].to_stage).toBe('lead_novo');
    expect(calls.inserts[0].to_stage).not.toBe('first_contact');
    expect(calls.updates[0].funnel_stage).toBe('lead_novo');
  });

  test('falha do banco retorna null e loga somente código sanitizado/hash', async () => {
    const { supabase } = makeSupabase({ historyError: { code: '42P01', message: 'relation funnel_history does not exist' } });
    const result = await registerFunnelEvent({
      supabase,
      conversationId: 'conv-1',
      eventType: 'first_contact',
      officeId: 'office-1',
      triggeredBy: 'system'
    });

    expect(result).toBeNull();
    const errorCall = logger.mock.calls.find((call) => call[1] === 'WHATSAPP_FUNNEL_EVENT_ERROR');
    expect(errorCall).toBeTruthy();
    expect(errorCall[2].errorCode).toBe('42P01');
    expect(errorCall[2].conversationId).not.toBe('conv-1');
    expect(errorCall[2].conversationId).toMatch(/^[a-f0-9]{16}$/);
    expect(JSON.stringify(errorCall[2])).not.toContain('relation funnel_history');
  });

  test('webhook executa registro analítico sem await bloqueante e loga profileKey positivo', () => {
    const source = fs.readFileSync('pages/api/webhook.js', 'utf8');
    expect(source).not.toContain('await registerFunnelEvent');
    expect(source).toContain('waitUntil(funnelEventPromise.catch(() => {}))');
    expect(source).toContain("log('assistant_profile_resolved'");
    expect(source).toContain('profileKey: assistantProfile.profileKey');
  });

  test('migration 104 recria funnel_history com RLS e rollback preserva dados', () => {
    const migration = fs.readFileSync('supabase/migrations/104_repair_funnel_history_table.sql', 'utf8');
    const rollback = fs.readFileSync('supabase/migrations/104_repair_funnel_history_table.rollback.sql', 'utf8');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.funnel_history');
    expect(migration).toContain('idx_funnel_history_office_created');
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('TO service_role');
    expect(migration).toContain('idx_conversations_funnel_stage_updated');
    expect(migration).not.toContain('CREATE OR REPLACE VIEW');
    expect(migration).not.toContain('CREATE TRIGGER trigger_funnel_stage_change');
    expect(rollback).not.toContain('DROP TABLE');
  });
});

describe('Mini-rodada C — métricas de funil isoladas', () => {
  test('agregação calcula métricas por linhas já filtradas por escritório', async () => {
    const { buildFunnelMetrics } = await import('../pages/api/funnel');
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T12:00:00Z'));
    const result = buildFunnelMetrics([
      { funnel_stage: 'lead_novo', has_case: false, mode: 'bot', created_at: '2026-12-08T12:00:00Z' },
      { funnel_stage: 'lead_novo', has_case: true, mode: 'human', created_at: '2026-12-09T12:00:00Z' },
      { funnel_stage: 'contrato_assinado', has_case: true, mode: 'human', created_at: '2026-12-09T12:00:00Z', closed_at: '2026-12-10T12:00:00Z' }
    ]);
    jest.useRealTimers();

    expect(result.metrics[0]).toMatchObject({ funnel_stage: 'lead_novo', total_count: 2, with_case_count: 1, human_mode_count: 1 });
    expect(result.metrics[0].avg_days_in_stage).toBe(1.5);
    expect(result.conversions[0]).toMatchObject({ funnel_stage: 'lead_novo', count: 2, conversion_from_first: 100 });
    expect(result.conversions[1].count).toBe(1);
  });

  test('endpoint de métricas filtra office_id e não usa views globais', () => {
    const source = fs.readFileSync('pages/api/funnel.js', 'utf8');
    expect((source.match(/\.eq\('office_id', officeId\)/g) || []).length).toBeGreaterThanOrEqual(4);
    expect(source).not.toContain('console.log(`[FUNNEL] Conversa ${conversation_id}');
    expect(source).not.toContain(".from('funnel_metrics')");
    expect(source).not.toContain(".from('funnel_conversion_rates')");

    const sendSource = fs.readFileSync('pages/api/whatsapp/send-message.js', 'utf8');
    expect(sendSource).toContain(".eq('office_id', getTenantOfficeId(req))");
    expect(sendSource).toContain('waitUntil(funnelEventPromise.catch(() => {}))');
  });
});

describe('Mini-rodada C — landing mobile', () => {
  test('landing usa contenção horizontal e tipografia mobile segura', () => {
    const source = fs.readFileSync('components/LandingPage.js', 'utf8');
    expect(source).toContain('min-h-screen overflow-x-hidden bg-black');
    expect(source).toContain('overflow-x-hidden pt-32 pb-20 px-4');
    expect(source).toContain('max-w-full flex-wrap items-center justify-center');
    expect(source).toContain('text-3xl sm:text-5xl lg:text-6xl');
    expect(source).toContain('text-base sm:text-xl text-neutral-400');
    expect(source).toContain('grid min-w-0 grid-cols-1');
    expect(source).toContain('flex w-full max-w-full min-w-0 flex-col items-center justify-center');
  });
});
