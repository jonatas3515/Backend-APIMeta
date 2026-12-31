const {
  hasBookingIntent,
  parseSlotChoice,
  buildOfferMessage,
  slotFullLabel,
  slotTimeLabel,
  handleSchedulingTurn,
  SCHEDULING_KEY
} = require('../lib/schedulingAssistant.js');

const OFFICE = 'office-1';

// Slots falsos: 2027-01-08 (sexta) 10h e 14h SP = 13h e 17h UTC; 11/01 (segunda) 09h
const SLOTS = [
  { startsAt: '2027-01-08T13:00:00.000Z', endsAt: '2027-01-08T14:00:00.000Z' },
  { startsAt: '2027-01-08T17:00:00.000Z', endsAt: '2027-01-08T18:00:00.000Z' },
  { startsAt: '2027-01-11T12:00:00.000Z', endsAt: '2027-01-11T13:00:00.000Z' }
];

function makeSupabase({ insertError = null, availability = null, days = [] } = {}) {
  const state = { inserted: null };
  const sb = {
    from: (table) => {
      if (table === 'office_availability') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: availability })
            })
          })
        };
      }
      if (table === 'appointments') {
        return {
          insert: (row) => {
            state.inserted = row;
            return {
              select: () => ({
                single: async () => insertError
                  ? { data: null, error: insertError }
                  : { data: { id: 'appt-1', ...row }, error: null }
              })
            };
          },
          select: () => ({
            eq: () => ({ eq: () => ({ gte: () => ({ lt: async () => ({ data: [] }) }) }) })
          })
        };
      }
      if (table === 'availability_blocks') {
        return { select: () => ({ eq: () => ({ or: async () => ({ data: [] }) }) }) };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
    },
    _state: state
  };
  return sb;
}

const ENABLED_CFG = {
  assistant_booking_enabled: true,
  weekly_hours: { 1: [{ start: '08:00', end: '12:00' }] },
  booking_window_days: 14,
  min_notice_hours: 0,
  slot_duration_minutes: 60
};

describe('schedulingAssistant — hasBookingIntent', () => {
  test('detecta pedidos de agendamento', () => {
    expect(hasBookingIntent('quero agendar um horário')).toBe(true);
    expect(hasBookingIntent('pode marcar uma consulta?')).toBe(true);
    expect(hasBookingIntent('tem horário disponível amanhã?')).toBe(true);
    expect(hasBookingIntent('quero marcar um atendimento com o advogado')).toBe(true);
  });

  test('nao dispara em assuntos comuns', () => {
    expect(hasBookingIntent('recebi um boleto no nome de vocês')).toBe(false);
    expect(hasBookingIntent('quanto custa a consulta?')).toBe(false);
    expect(hasBookingIntent('bom dia')).toBe(false);
    expect(hasBookingIntent('')).toBe(false);
    expect(hasBookingIntent(null)).toBe(false);
  });
});

describe('schedulingAssistant — parseSlotChoice', () => {
  test('numero direto e "opcao N"', () => {
    expect(parseSlotChoice('1', SLOTS)).toBe(0);
    expect(parseSlotChoice('opção 3', SLOTS)).toBe(2);
    expect(parseSlotChoice('a 2', SLOTS)).toBe(1);
  });

  test('ordinais em texto', () => {
    expect(parseSlotChoice('o primeiro', SLOTS)).toBe(0);
    expect(parseSlotChoice('a segunda opção', SLOTS)).toBe(1);
    expect(parseSlotChoice('terceiro', SLOTS)).toBe(2);
  });

  test('hora mencionada casa com slot', () => {
    expect(parseSlotChoice('às 10h', SLOTS)).toBe(0); // 10h SP = 13 UTC
    expect(parseSlotChoice('14 horas', SLOTS)).toBe(1);
    expect(parseSlotChoice('às 9h de segunda', SLOTS)).toBe(2); // 09h SP segunda = 12 UTC
  });

  test('dia da semana casa com slot', () => {
    expect(parseSlotChoice('quero na segunda', SLOTS)).toBe(2);
    expect(parseSlotChoice('pode ser sexta às 10h', SLOTS)).toBe(0);
  });

  test('confirmacao generica so funciona com 1 opcao', () => {
    expect(parseSlotChoice('pode ser', SLOTS)).toBeNull();
    expect(parseSlotChoice('pode ser', [SLOTS[0]])).toBe(0);
  });

  test('fora das opcoes retorna null', () => {
    expect(parseSlotChoice('9', SLOTS)).toBeNull();
    expect(parseSlotChoice('quanto custa?', SLOTS)).toBeNull();
    expect(parseSlotChoice('às 16h', SLOTS)).toBeNull();
  });
});

describe('schedulingAssistant — formatacao', () => {
  test('slotTimeLabel em America/Sao_Paulo', () => {
    expect(slotTimeLabel('2027-01-08T13:00:00Z')).toBe('10h');
    expect(slotTimeLabel('2027-01-08T13:30:00Z')).toBe('10h30');
  });

  test('slotFullLabel traz dia da semana + data + hora', () => {
    expect(slotFullLabel('2027-01-08T13:00:00Z')).toBe('sexta-feira, 08/01 às 10h');
  });

  test('buildOfferMessage lista opcoes numeradas', () => {
    const msg = buildOfferMessage(SLOTS, 'Ana');
    expect(msg).toContain('Ana');
    expect(msg).toContain('1️⃣');
    expect(msg).toContain('sexta-feira, 08/01 às 10h');
    expect(msg).toContain('segunda-feira, 11/01 às 9h');
  });
});

describe('schedulingAssistant — handleSchedulingTurn', () => {
  const convo = (state = null) => ({
    id: 'conv-1',
    intake_data: state ? { [SCHEDULING_KEY]: state } : {}
  });

  test('sem intencao e sem estado → handled:false sem tocar no banco', async () => {
    const sb = makeSupabase();
    const r = await handleSchedulingTurn({
      conversation: convo(), textBody: 'bom dia', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(false);
  });

  test('intencao + assistente desligado → handled:false (fluxo normal)', async () => {
    const sb = makeSupabase({ availability: { assistant_booking_enabled: false, weekly_hours: {} } });
    const r = await handleSchedulingTurn({
      conversation: convo(), textBody: 'quero agendar', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(false);
  });

  test('intencao + assistente ligado → oferta com estado offer', async () => {
    const sb = makeSupabase({ availability: ENABLED_CFG });
    // computeAvailableSlots vai buscar blocks/appointments → mocks devolvem vazio,
    // entao os slots vem da grade: segunda 08-12 nos proximos dias (min_notice 0)
    const r = await handleSchedulingTurn({
      conversation: convo(), textBody: 'quero agendar um horário', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(true);
    expect(r.state?.step).toBe('offer');
    expect(r.state.slots.length).toBeGreaterThan(0);
    expect(r.reply).toContain('1️⃣');
  });

  test('escolha valida grava appointment com origin=assistant', async () => {
    const sb = makeSupabase();
    const r = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS, offeredAt: 'x' }),
      textBody: 'a 2', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '55739887766'
    });
    expect(r.handled).toBe(true);
    expect(r.booked?.id).toBe('appt-1');
    expect(sb._state.inserted).toMatchObject({
      office_id: OFFICE,
      conversation_id: 'conv-1',
      client_name: 'Ana',
      client_phone: '55739887766',
      status: 'confirmed',
      origin: 'assistant',
      starts_at: SLOTS[1].startsAt,
      ends_at: SLOTS[1].endsAt
    });
    expect(r.state?.step).toBe('done');
    expect(r.notifyOffice?.clientName).toBe('Ana');
    expect(r.reply).toContain('sexta-feira, 08/01 às 14h');
  });

  test('double-booking (23P01) recalcula e reoferece', async () => {
    const sb = makeSupabase({
      insertError: { code: '23P01' },
      availability: null // computeAvailableSlots sem config → sem slots → NO_SLOTS
    });
    const r = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS }),
      textBody: '1', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(true);
    // sem config → computeAvailableSlots devolve days vazio → NO_SLOTS_MESSAGE
    expect(r.reply).toContain('não encontrei horários livres');
    expect(r.state).toBeNull();
  });

  test('abandono explicito limpa estado', async () => {
    const sb = makeSupabase();
    const r = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS }),
      textBody: 'deixa pra lá', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(true);
    expect(r.state).toBeNull();
    expect(r.reply).toContain('Sem problemas');
  });

  test('suppressScheduling limpa oferta em andamento e solta pro pipeline', async () => {
    const sb = makeSupabase();
    const r = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS }),
      textBody: 'recebi um boleto no nome de vocês', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573',
      suppressScheduling: true
    });
    expect(r.handled).toBe(false);
    expect(r.state).toBeNull();
  });

  test('aviso institucional recente (<30d) bloqueia nova oferta', async () => {
    const sb = makeSupabase({ availability: ENABLED_CFG });
    const convoWithNotice = convo();
    convoWithNotice.intake_data.identity_notice_sent_at = new Date().toISOString();
    const r = await handleSchedulingTurn({
      conversation: convoWithNotice, textBody: 'quero agendar um horário', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(false);
  });

  test('aviso institucional antigo (>30d) permite oferta', async () => {
    const sb = makeSupabase({ availability: ENABLED_CFG });
    const convoOld = convo();
    convoOld.intake_data.identity_notice_sent_at = new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString();
    const r = await handleSchedulingTurn({
      conversation: convoOld, textBody: 'quero agendar um horário', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(r.handled).toBe(true);
    expect(r.state?.step).toBe('offer');
  });

  test('entrada confusa reoferece 1x; na 2a solta pro pipeline', async () => {
    const sb = makeSupabase();
    const first = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS }),
      textBody: 'quanto custa?', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(first.handled).toBe(true);
    expect(first.state?.unclearCount).toBe(1);

    const second = await handleSchedulingTurn({
      conversation: convo({ step: 'offer', slots: SLOTS, unclearCount: 1 }),
      textBody: 'meu processo trabalhista', supabase: sb,
      officeId: OFFICE, clientName: 'Ana', normalizedPhone: '5573'
    });
    expect(second.handled).toBe(false);
    expect(second.state).toBeNull();
  });
});
