const { decideKeepalive, KEEPALIVE_AFTER_MS } = require('../pages/api/cron/window-keepalive.js');

describe('window-keepalive — decideKeepalive', () => {
  const NOW = Date.now();
  const at = (hoursAgo) => new Date(NOW - hoursAgo * 3600 * 1000).toISOString();

  test('limiar e 23h40', () => {
    expect(KEEPALIVE_AFTER_MS).toBe((23 * 60 + 40) * 60 * 1000);
  });

  test('sem inbound → nao envia', () => {
    expect(decideKeepalive({ nowMs: NOW })).toBe('skip_no_inbound');
  });

  test('inbound recente (<23h40) → nao envia', () => {
    expect(decideKeepalive({ lastInboundId: 'm1', lastInboundAt: at(20), nowMs: NOW })).toBe('skip_recent');
    expect(decideKeepalive({ lastInboundId: 'm1', lastInboundAt: at(23.5), nowMs: NOW })).toBe('skip_recent');
  });

  test('inbound com >23h40 → envia', () => {
    expect(decideKeepalive({ lastInboundId: 'm1', lastInboundAt: at(23.7), nowMs: NOW })).toBe('send');
    expect(decideKeepalive({ lastInboundId: 'm1', lastInboundAt: at(30), nowMs: NOW })).toBe('send');
  });

  test('mesmo inbound ja alertado → nao repete', () => {
    expect(decideKeepalive({ lastInboundId: 'm1', lastInboundAt: at(25), keepaliveFor: 'm1', nowMs: NOW })).toBe('skip_already_sent');
  });

  test('inbound novo apos resposta → volta a alertar', () => {
    expect(decideKeepalive({ lastInboundId: 'm2', lastInboundAt: at(24), keepaliveFor: 'm1', nowMs: NOW })).toBe('send');
  });
});
