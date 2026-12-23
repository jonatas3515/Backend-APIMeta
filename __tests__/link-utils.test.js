import {
  extractUrls,
  classifyUrl,
  getVideoProvider,
  fetchVideoLinkInfo,
  buildLinkContextBlock,
} from '../lib/link-utils';

describe('extractUrls', () => {
  test('extrai URL http/https e www', () => {
    expect(extractUrls('veja https://youtu.be/abc123 e www.site.com.br ok')).toEqual([
      'https://youtu.be/abc123',
      'www.site.com.br',
    ]);
  });

  test('remove pontuação terminal', () => {
    expect(extractUrls('acesse https://exemplo.com/pagina.')).toEqual(['https://exemplo.com/pagina']);
    expect(extractUrls('(link https://a.com/x)')).toEqual(['https://a.com/x']);
  });

  test('texto sem URL retorna vazio', () => {
    expect(extractUrls('mensagem comum')).toEqual([]);
    expect(extractUrls('')).toEqual([]);
    expect(extractUrls(null)).toEqual([]);
  });
});

describe('classifyUrl', () => {
  test('domínios conhecidos', () => {
    expect(classifyUrl('https://youtu.be/abc').kind).toBe('known');
    expect(classifyUrl('https://www.youtube.com/watch?v=x').kind).toBe('known');
    expect(classifyUrl('https://g1.globo.com/ba/noticia').kind).toBe('known');
    expect(classifyUrl('https://nubank.com.br/doc').kind).toBe('known');
  });

  test('TLDs institucionais brasileiros', () => {
    expect(classifyUrl('https://www.tjba.jus.br/portal').kind).toBe('trusted_tld');
    expect(classifyUrl('https://caixa.gov.br/boleto').kind).toBe('trusted_tld');
    expect(classifyUrl('https://planalto.gov.br/ccivil').kind).toBe('trusted_tld');
  });

  test('encurtadores genéricos', () => {
    expect(classifyUrl('https://bit.ly/3xAbC').kind).toBe('shortener');
    expect(classifyUrl('https://t.co/xyz').kind).toBe('shortener');
    expect(classifyUrl('https://tinyurl.com/abc').kind).toBe('shortener');
  });

  test('desconhecidos e inválidos', () => {
    expect(classifyUrl('https://empresa-qualquer.com/x').kind).toBe('unknown');
    expect(classifyUrl('not a url').kind).toBe('invalid');
  });

  test('subdomínio de domínio conhecido conta', () => {
    expect(classifyUrl('https://m.youtube.com/watch?v=1').kind).toBe('known');
    expect(classifyUrl('https://youtu.be.evil.com/fake').kind).toBe('unknown');
  });
});

describe('getVideoProvider', () => {
  test('YouTube, Vimeo e TikTok', () => {
    expect(getVideoProvider('https://youtu.be/abc').name).toBe('YouTube');
    expect(getVideoProvider('https://www.youtube.com/watch?v=x').name).toBe('YouTube');
    expect(getVideoProvider('https://vimeo.com/123').name).toBe('Vimeo');
    expect(getVideoProvider('https://vm.tiktok.com/xyz').name).toBe('TikTok');
  });

  test('outros domínios não são providers', () => {
    expect(getVideoProvider('https://g1.globo.com/video')).toBeNull();
    expect(getVideoProvider('https://bit.ly/video')).toBeNull();
  });
});

describe('fetchVideoLinkInfo', () => {
  const okFetch = async () => ({
    ok: true,
    json: async () => ({ title: 'Título do vídeo', author_name: 'Canal X' }),
  });

  test('retorna título e autor para YouTube', async () => {
    const info = await fetchVideoLinkInfo('https://youtu.be/abc', { fetchImpl: okFetch });
    expect(info.provider).toBe('YouTube');
    expect(info.title).toBe('Título do vídeo');
    expect(info.author).toBe('Canal X');
  });

  test('retorna null quando não é provider', async () => {
    expect(await fetchVideoLinkInfo('https://exemplo.com', { fetchImpl: okFetch })).toBeNull();
  });

  test('retorna null em erro HTTP', async () => {
    const fail = async () => ({ ok: false, status: 404 });
    expect(await fetchVideoLinkInfo('https://youtu.be/abc', { fetchImpl: fail })).toBeNull();
  });
});

describe('buildLinkContextBlock', () => {
  test('sem URL retorna vazio', async () => {
    expect(await buildLinkContextBlock('texto comum')).toBe('');
  });

  test('YouTube inclui provider, título e canal', async () => {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ title: 'Golpe explicado', author_name: 'Canal A' }) });
    const block = await buildLinkContextBlock('olha https://youtu.be/x', { fetchImpl });
    expect(block).toContain('[CONTEXTO DE LINK RECEBIDO]');
    expect(block).toContain('YouTube');
    expect(block).toContain('Golpe explicado');
    expect(block).toContain('Canal A');
  });

  test('URL desconhecida usa domínio sem fetch externo', async () => {
    const spy = jest.fn();
    const block = await buildLinkContextBlock('veja https://site-xpto.net/a', { fetchImpl: spy });
    expect(block).toContain('site-xpto.net');
    expect(block).toContain('domínio não verificado');
    expect(spy).not.toHaveBeenCalled();
  });

  test('encurtador avisa destino oculto', async () => {
    const block = await buildLinkContextBlock('abre https://bit.ly/xyz');
    expect(block).toContain('encurtador');
  });
});
