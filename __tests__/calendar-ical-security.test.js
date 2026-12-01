const mockEqCalls = [];

function makeBuilder(table) {
  const builder = {};
  ['select', 'gte', 'lte', 'order'].forEach((method) => {
    builder[method] = jest.fn(() => builder);
  });
  builder.eq = jest.fn((field, value) => {
    mockEqCalls.push([table, field, value]);
    return builder;
  });
  builder.then = (resolve) => resolve({ data: [], error: null });
  return builder;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    from: (table) => makeBuilder(table)
  }))
}));

const { getIcalEvents } = require('../lib/calendar');

beforeEach(() => {
  jest.clearAllMocks();
  mockEqCalls.length = 0;
});

test('feed iCal limita prazos, lembretes e eventos ao escritório do token', async () => {
  await getIcalEvents('2026-01-01', '2026-04-01', 'office-1');
  expect(mockEqCalls).toContainEqual(['cases', 'office_id', 'office-1']);
  expect(mockEqCalls).toContainEqual(['chat_reminders', 'office_id', 'office-1']);
  expect(mockEqCalls).toContainEqual(['case_events', 'office_id', 'office-1']);
});
