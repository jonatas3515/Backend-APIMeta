jest.mock('@/lib/safeLogger', () => ({
  safeLog: jest.fn(),
  safeError: jest.fn()
}));

import { fetchComunicacoes, parseOabList } from '@/lib/djenClient';

describe('djenClient.parseOabList', () => {
  it('uma OAB + UF', () => {
    expect(parseOabList('69148', 'BA')).toEqual([{ numero: '69148', uf: 'BA' }]);
  });
  it('duas OABs com uma UF única', () => {
    expect(parseOabList('69148,58799', 'BA')).toEqual([
      { numero: '69148', uf: 'BA' },
      { numero: '58799', uf: 'BA' }
    ]);
  });
  it('UFs posicionais por OAB', () => {
    expect(parseOabList('69148,58799', 'BA,SP')).toEqual([
      { numero: '69148', uf: 'BA' },
      { numero: '58799', uf: 'SP' }
    ]);
  });
  it('aceita formato com pontos e ignora entradas inválidas', () => {
    expect(parseOabList('69.148 ; 58.799', 'ba')).toEqual([
      { numero: '69148', uf: 'BA' },
      { numero: '58799', uf: 'BA' }
    ]);
    expect(parseOabList('12,abc', null)).toEqual([]);
    expect(parseOabList('', 'BA')).toEqual([]);
  });
});

describe('djenClient.fetchComunicacoes', () => {
  const item = {
    id: 12345,
    numeroComunicacao: 9876,
    data_disponibilizacao: '2026-12-30',
    siglaTribunal: 'TJBA',
    tipoComunicacao: 'Intimação',
    nomeOrgao: '1ª Vara do Trabalho',
    numeroprocessocommascara: '0001234-56.2026.5.05.0123',
    numero_processo: '00012345620265050123',
    nomeClasse: 'Procedimento Comum',
    meio: 'D',
    texto: 'Intime-se a parte.',
    link: 'https://pje.tjba.jus.br/doc/123',
    hash: 'abc123',
    destinatarios: [{ nome: 'FULANO' }],
    destinatarioadvogados: [{ advogado: { nome: 'ADV', numero_oab: '12345', uf_oab: 'BA' } }]
  };

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  it('monta a query com filtros e normaliza itens', async () => {
    global.fetch.mockResolvedValue({
      ok: true, status: 200,
      headers: { get: () => '99' },
      json: async () => ({ status: 'success', count: 1, items: [item] })
    });
    const res = await fetchComunicacoes({ numeroOab: '12345', ufOab: 'ba', dataInicio: '2026-12-29', dataFim: '2026-12-30', pagina: 2 });
    const url = global.fetch.mock.calls[0][0];
    expect(url).toContain('numeroOab=12345');
    expect(url).toContain('ufOab=BA');
    expect(url).toContain('dataDisponibilizacaoInicio=2026-12-29');
    expect(url).toContain('pagina=2');
    expect(res.status).toBe('success');
    expect(res.items[0]).toMatchObject({
      comunicacao_id: 12345,
      sigla_tribunal: 'TJBA',
      numero_processo_normalized: '00012345620265050123',
      advogados: [{ nome: 'ADV', numero_oab: '12345', uf_oab: 'BA' }]
    });
  });

  it('retorna rate_limited em 429', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 429, headers: { get: () => null } });
    const res = await fetchComunicacoes({ numeroOab: '1' });
    expect(res.status).toBe('rate_limited');
  });

  it('retorna invalid em 422', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 422, headers: { get: () => null } });
    const res = await fetchComunicacoes({ numeroOab: '1' });
    expect(res.status).toBe('invalid');
  });

  it('retorna error em 5xx', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 503, headers: { get: () => null } });
    const res = await fetchComunicacoes({ numeroOab: '1' });
    expect(res.status).toBe('error');
  });

  it('retorna error em timeout/abort', async () => {
    global.fetch.mockRejectedValue(Object.assign(new Error('abort'), { name: 'AbortError' }));
    const res = await fetchComunicacoes({ numeroOab: '1', timeoutMs: 5 });
    expect(res.status).toBe('error');
  });

  it('filtra itens sem id', async () => {
    global.fetch.mockResolvedValue({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ count: 1, items: [item, { siglaTribunal: 'TJBA' }] })
    });
    const res = await fetchComunicacoes({ numeroOab: '1' });
    expect(res.items).toHaveLength(1);
  });
});
