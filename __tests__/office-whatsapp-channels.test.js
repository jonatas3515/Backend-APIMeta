import {
  buildEncryptedChannelSecretFields,
  decryptWhatsAppChannelSecret,
  encryptWhatsAppChannelSecret,
  maskOfficeWhatsAppChannel,
  WHATSAPP_CHANNEL_ENCRYPTION_KEY
} from '../lib/officeWhatsAppChannels';
import { isValidIdentityNoticeImagePath } from '../lib/officeAssistantSettings';

const VALID_KEY = 'a1'.repeat(32);
const originalKey = process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY;

beforeEach(() => {
  process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY = VALID_KEY;
});

afterAll(() => {
  if (originalKey === undefined) delete process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY;
  else process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY = originalKey;
});

test('segredo de canal usa chave dedicada, faz roundtrip e não contém plaintext', () => {
  const plaintext = 'token-super-secreto-de-teste';
  const encrypted = encryptWhatsAppChannelSecret(plaintext);
  expect(encrypted).toMatch(/^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$/);
  expect(encrypted).not.toContain(plaintext);
  expect(decryptWhatsAppChannelSecret(encrypted)).toBe(plaintext);
});

test('criptografia de canal exige WHATSAPP_CHANNEL_ENCRYPTION_KEY dedicada', () => {
  delete process.env.WHATSAPP_CHANNEL_ENCRYPTION_KEY;
  expect(() => encryptWhatsAppChannelSecret('x')).toThrow(WHATSAPP_CHANNEL_ENCRYPTION_KEY);
});

test('campos cifrados recebem versão de chave dedicada', () => {
  const fields = buildEncryptedChannelSecretFields({ access_token: 'token', app_secret: 'secret' });
  expect(fields.access_token_encrypted).toBeTruthy();
  expect(fields.app_secret_encrypted).toBeTruthy();
  expect(fields.verify_token_encrypted).toBeUndefined();
  expect(fields.encryption_key_version).toBe('whatsapp_channel_key_v1');
});

test('leitura mascarada nunca retorna segredos nem ciphertext', () => {
  const encryptedToken = encryptWhatsAppChannelSecret('token-super-secreto-de-teste');
  const masked = maskOfficeWhatsAppChannel({
    id: 'channel-1',
    office_id: 'office-1',
    channel_key: 'primary',
    provider: 'meta_whatsapp',
    display_name: 'Canal',
    phone_number_id: '123456789',
    credential_source: 'encrypted_channel',
    access_token_encrypted: encryptedToken,
    verify_token_encrypted: null,
    app_secret_encrypted: encryptWhatsAppChannelSecret('secret'),
    encryption_key_version: 'whatsapp_channel_key_v1',
    status: 'active',
    metadata: { accidental_secret: 'nao-deve-vazar' }
  });
  const serialized = JSON.stringify(masked);
  expect(masked.credentials.access_token).toBe('encrypted');
  expect(masked.credentials.app_secret).toBe('encrypted');
  expect(masked.credentials.verify_token).toBe('missing');
  expect(serialized).not.toContain('token-super-secreto-de-teste');
  expect(serialized).not.toContain(encryptedToken);
  expect(serialized).not.toContain('nao-deve-vazar');
  expect(masked.metadata).toBeUndefined();
});

test('path da imagem institucional aceita somente path local seguro', () => {
  expect(isValidIdentityNoticeImagePath('/Aviso.jpg')).toBe(true);
  expect(isValidIdentityNoticeImagePath('/tenant-assets/aviso-01.png')).toBe(true);
  expect(isValidIdentityNoticeImagePath(null)).toBe(true);
  expect(isValidIdentityNoticeImagePath('https://evil.example/aviso.jpg')).toBe(false);
  expect(isValidIdentityNoticeImagePath('//evil.example/aviso.jpg')).toBe(false);
  expect(isValidIdentityNoticeImagePath('/../secret.jpg')).toBe(false);
  expect(isValidIdentityNoticeImagePath('/%2e%2e/secret.jpg')).toBe(false);
  expect(isValidIdentityNoticeImagePath('/aviso.jpg?x=1')).toBe(false);
  expect(isValidIdentityNoticeImagePath('\aviso.jpg')).toBe(false);
});
