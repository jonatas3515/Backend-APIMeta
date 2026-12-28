const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => handler,
  supabaseAdmin: {
    from: jest.fn(),
    storage: { from: jest.fn() }
  }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const attachmentUrlHandler = require('@/pages/api/support/attachment-url').default;
const {
  validateUploadIntent,
  validateAnexosPayload,
  sanitizeFileName
} = require('@/lib/supportFiles');

const OFFICE_ID = 'off-0000-1111';
const MATRIZ_ID = '00000000-0000-0000-0000-000000000001';

function reqRes(method, body = {}, user = {}) {
  const { req, res } = createMocks({ method, body });
  req.user = {
    id: 'user-1',
    name: 'Dra. Ana',
    email: 'ana@escritorio.test',
    role: 'advogado',
    office_id: OFFICE_ID,
    is_master: false,
    ...user
  };
  return { req, res };
}

function storageOk() {
  const b = { createSignedUploadUrl: jest.fn(async () => ({ data: { signedUrl: 'https://signed.example/upload' } })) };
  supabaseAdmin.storage.from.mockReturnValue(b);
  return b;
}

describe('lib/supportFiles', () => {
  test('aceita tipos de arquivo esperados', () => {
    for (const name of ['foto.png', 'print.JPEG', 'doc.pdf', 'contrato.docx', 'slides.pptx', 'planilha.xlsx', 'nota.txt', 'tabela.csv', 'doc.odt']) {
      expect(validateUploadIntent({ name, type: '', size: 100 }).ok).toBe(true);
    }
  });

  test('rejeita tipos perigosos e tamanho excedido', () => {
    expect(validateUploadIntent({ name: 'virus.exe', type: 'application/x-msdownload', size: 10 }).ok).toBe(false);
    expect(validateUploadIntent({ name: 'pagina.html', type: 'text/html', size: 10 }).ok).toBe(false);
    expect(validateUploadIntent({ name: 'script.svg', type: 'image/svg+xml', size: 10 }).ok).toBe(false);
    expect(validateUploadIntent({ name: 'ok.pdf', type: 'application/pdf', size: 16 * 1024 * 1024 }).ok).toBe(false);
  });

  test('validateAnexosPayload exige prefixo do escritório', () => {
    const ok = validateAnexosPayload(
      [{ name: 'a.pdf', path: `support/${OFFICE_ID}/x-a.pdf`, type: 'application/pdf', size: 1 }],
      `support/${OFFICE_ID}/`
    );
    expect(ok.ok).toBe(true);

    const bad = validateAnexosPayload(
      [{ name: 'a.pdf', path: 'support/outro/x-a.pdf', type: 'application/pdf', size: 1 }],
      `support/${OFFICE_ID}/`
    );
    expect(bad.ok).toBe(false);
  });

  test('sanitizeFileName remove path traversal e caracteres ruins', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('relatório final (2).pdf')).toBe('relat_rio_final__2_.pdf');
    expect(sanitizeFileName('')).toBe('arquivo');
  });
});

describe('POST /api/support/attachment-url', () => {
  beforeEach(() => jest.clearAllMocks());

  test('escritório recebe URL assinada namespaced no próprio office', async () => {
    const b = storageOk();
    const { req, res } = reqRes('POST', { fileName: 'peticao.pdf', fileType: 'application/pdf', fileSize: 2048 });
    await attachmentUrlHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(b.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^support/${OFFICE_ID}/\\d+-[0-9a-f]{8}-peticao\\.pdf$`)));
    const body = JSON.parse(res._getData());
    expect(body.signedUrl).toBeTruthy();
    expect(body.path).toContain(`support/${OFFICE_ID}/`);
  });

  test('master escolhe o escritório de destino', async () => {
    const b = storageOk();
    supabaseAdmin.from.mockReturnValue({
      select: jest.fn(() => ({
        eq: jest.fn(() => ({ maybeSingle: jest.fn(async () => ({ data: { id: 'target-office' } })) }))
      }))
    });
    const { req, res } = reqRes('POST',
      { fileName: 'manual.docx', fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileSize: 5000, escritorio_id: 'target-office' },
      { is_master: true, role: 'admin' });
    await attachmentUrlHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(b.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^support\/target-office\//));
  });

  test('master broadcast usa namespace _broadcast sem lookup de escritório', async () => {
    const b = storageOk();
    const { req, res } = reqRes('POST',
      { fileName: 'aviso.pdf', fileType: 'application/pdf', fileSize: 100, escritorio_id: 'broadcast' },
      { is_master: true, role: 'admin' });
    await attachmentUrlHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(b.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^support\/_broadcast\//));
  });

  test('bloqueia estagiário e escritório matriz', async () => {
    storageOk();
    const r1 = reqRes('POST', { fileName: 'a.pdf', fileType: 'application/pdf', fileSize: 1 }, { role: 'estagiario' });
    await attachmentUrlHandler(r1.req, r1.res);
    expect(r1.res._getStatusCode()).toBe(403);

    const r2 = reqRes('POST', { fileName: 'a.pdf', fileType: 'application/pdf', fileSize: 1 }, { office_id: MATRIZ_ID });
    await attachmentUrlHandler(r2.req, r2.res);
    expect(r2.res._getStatusCode()).toBe(403);
  });

  test('rejeita extensão não permitida', async () => {
    const { req, res } = reqRes('POST', { fileName: 'shell.exe', fileType: 'application/x-msdownload', fileSize: 1 });
    await attachmentUrlHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
    expect(supabaseAdmin.storage.from).not.toHaveBeenCalled();
  });
});
