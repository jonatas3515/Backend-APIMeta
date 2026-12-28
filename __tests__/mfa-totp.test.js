// MFA TOTP — contratos do fluxo de verificação em duas etapas.
// Garante: gate de AAL na restauração de sessão, challenge após senha,
// verificação do código no Login e enroll/unenroll protegidos no Perfil.

const fs = require('fs');
const path = require('path');
const { render, screen, fireEvent, waitFor } = require('@testing-library/react');

const useAuthSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'useAuth.js'), 'utf8');
const loginSrc = fs.readFileSync(path.join(__dirname, '..', 'components', 'Login.js'), 'utf8');
const profileSrc = fs.readFileSync(path.join(__dirname, '..', 'components', 'ProfilePanel.js'), 'utf8');

describe('MFA TOTP — contratos em useAuth.js', () => {
  test('requiresMfaVerification detecta sessão aal1 com fator verificado pendente', () => {
    expect(useAuthSrc).toMatch(/getAuthenticatorAssuranceLevel/);
    expect(useAuthSrc).toMatch(/nextLevel\s*===\s*'aal2'\s*&&\s*data\?\.currentLevel\s*!==\s*'aal2'/);
  });

  test('checkSession força signOut quando a sessão restaurada exige segundo fator', () => {
    const block = useAuthSrc.slice(useAuthSrc.indexOf('const checkSession'), useAuthSrc.indexOf('const loadUserProfile'));
    expect(block).toMatch(/requiresMfaVerification\(\)/);
    expect(block).toMatch(/supabase\.auth\.signOut\(\)/);
  });

  test('listener SIGNED_IN não libera o app enquanto o segundo fator está pendente', () => {
    const block = useAuthSrc.slice(useAuthSrc.indexOf('onAuthStateChange'), useAuthSrc.indexOf('SIGNED_OUT'));
    expect(block).toMatch(/requiresMfaVerification\(\)\s*&&\s*!\(await isDeviceTrusted\(session\)\)\)\s*return/);
  });

  test('signIn cria challenge e retorna mfaRequired em vez de liberar sessão', () => {
    const block = useAuthSrc.slice(useAuthSrc.indexOf('const signIn'), useAuthSrc.indexOf('const verifyMfa'));
    expect(block).toMatch(/mfa\.challenge\(\{ factorId: totp\.id \}\)/);
    expect(block).toMatch(/mfaRequired: true, mfaFactorId: totp\.id, mfaChallengeId: challenge\?\.id/);
  });

  test('dispositivo confiável: aal1 + token válido no servidor pula o TOTP', () => {
    // checkSession, listener SIGNED_IN e signIn consultam isDeviceTrusted
    expect(useAuthSrc).toMatch(/const isDeviceTrusted = async/);
    expect(useAuthSrc).toMatch(/\/api\/auth\/check-device/);
    expect(useAuthSrc).toMatch(/localStorage\.getItem\(TRUSTED_DEVICE_KEY\)/);
    expect(useAuthSrc).toMatch(/localStorage\.removeItem\(TRUSTED_DEVICE_KEY\)/);
    const signedInBlock = useAuthSrc.slice(useAuthSrc.indexOf('onAuthStateChange'), useAuthSrc.indexOf('SIGNED_OUT'));
    expect(signedInBlock).toMatch(/isDeviceTrusted\(session\)/);
    const checkBlock = useAuthSrc.slice(useAuthSrc.indexOf('const checkSession'), useAuthSrc.indexOf('const loadUserProfile'));
    expect(checkBlock).toMatch(/isDeviceTrusted\(session\)/);
    const signInBlock = useAuthSrc.slice(useAuthSrc.indexOf('const signIn'), useAuthSrc.indexOf('const verifyMfa'));
    expect(signInBlock).toMatch(/isDeviceTrusted\(sessionData\.session\)/);
  });

  test('confiar no navegador registra o dispositivo via endpoint com token aleatório', () => {
    expect(useAuthSrc).toMatch(/const registerTrustedDevice = async/);
    expect(useAuthSrc).toMatch(/\/api\/auth\/trust-device/);
    expect(useAuthSrc).toMatch(/crypto\.getRandomValues\(new Uint8Array\(32\)\)/);
    expect(useAuthSrc).toMatch(/verifyMfa = async \(factorId, challengeId, code, trustDevice = false\)/);
    expect(useAuthSrc).toMatch(/if \(trustDevice\)/);
  });

  test('verifyMfa chama mfa.verify e só libera sessão após sucesso + perfil ativo', () => {
    const block = useAuthSrc.slice(useAuthSrc.indexOf('const verifyMfa'), useAuthSrc.indexOf('const cancelMfa'));
    expect(block).toMatch(/mfa\.verify\(\{ factorId, challengeId, code \}\)/);
    expect(block).toMatch(/loadUserProfile\(session\.user\.id\)/);
  });

  test('cancelMfa descarta a sessão aal1 pendente', () => {
    const block = useAuthSrc.slice(useAuthSrc.indexOf('const cancelMfa'), useAuthSrc.indexOf('const signOut'));
    expect(block).toMatch(/clearSessionMarkers/);
    expect(block).toMatch(/supabase\.auth\.signOut\(\)/);
  });
});

describe('MFA TOTP — UI do Login', () => {
  test('resposta mfaRequired do signIn renderiza o passo do código', () => {
    expect(loginSrc).toMatch(/mfaRequired/);
    expect(loginSrc).toMatch(/setMfaStep\(\{ factorId: mfaFactorId, challengeId: mfaChallengeId \}\)/);
    expect(loginSrc).toMatch(/data-testid="mfa-code"/);
    expect(loginSrc).toMatch(/data-testid="mfa-submit"/);
    expect(loginSrc).toMatch(/data-testid="mfa-cancel"/);
  });

  test('envio do código chama verifyMfa e cancelamento chama cancelMfa', () => {
    expect(loginSrc).toMatch(/await verifyMfa\(mfaStep\.factorId, mfaStep\.challengeId, mfaCode\.trim\(\), mfaTrustDevice\)/);
    expect(loginSrc).toMatch(/await cancelMfa\(\)/);
  });

  test('tela do código oferece "não pedir código neste navegador"', () => {
    expect(loginSrc).toMatch(/data-testid="mfa-trust-device"/);
    expect(loginSrc).toMatch(/Não pedir código neste navegador por 30 dias/);
  });
});

describe('MFA TOTP — UI do ProfilePanel', () => {
  test('seção MFA com enroll (QR + secret) e confirmação por challenge+verify', () => {
    expect(profileSrc).toMatch(/data-testid="mfa-section"/);
    expect(profileSrc).toMatch(/mfa\.enroll\(\{ factorType: 'totp', friendlyName: 'JusJNC', issuer: 'JusJNC' \}\)/);
    expect(profileSrc).toMatch(/mfa\.challenge\(\{ factorId: mfaEnroll\.factorId \}\)/);
    expect(profileSrc).toMatch(/mfa\.verify\(\{ factorId: mfaEnroll\.factorId, challengeId: challenge\.id/);
  });

  test('enroll limpa fatores unverified antes (evita 422 de fator pendente)', () => {
    const enrollBlock = profileSrc.slice(profileSrc.indexOf('const handleMfaEnroll'), profileSrc.indexOf('const handleMfaConfirm'));
    expect(enrollBlock).toMatch(/mfa\.listFactors\(\)/);
    expect(enrollBlock).toMatch(/status !== 'verified'/);
    expect(enrollBlock).toMatch(/mfa\.unenroll\(\{ factorId: f\.id \}\)/);
    // a limpeza precisa ocorrer ANTES do enroll
    expect(enrollBlock.indexOf('listFactors')).toBeLessThan(enrollBlock.indexOf('mfa.enroll'));
  });

  test('QR renderiza data URI da API sem re-encodar (enroll retorna data:image/svg+xml completa)', () => {
    const qrImg = profileSrc.slice(profileSrc.indexOf('QR Code'), profileSrc.indexOf('mfaEnroll.secret'));
    expect(qrImg).toMatch(/startsWith\('data:'\)/);
    expect(qrImg).not.toMatch(/src=\{`data:image\/svg\+xml;utf8,\$\{encodeURIComponent\(mfaEnroll\.qr\)\}`\}/);
  });

  test('desativação exige código TOTP válido antes do unenroll', () => {
    const disableBlock = profileSrc.slice(profileSrc.indexOf('const handleMfaDisable'), profileSrc.indexOf('const handlePasswordChange'));
    expect(disableBlock).toMatch(/mfa\.challenge/);
    expect(disableBlock).toMatch(/mfa\.verify/);
    expect(disableBlock).toMatch(/mfa\.unenroll\(\{ factorId: mfaFactor\.id \}\)/);
  });
});

// — Funcional: passo do código no componente Login —
const mockVerifyMfa = jest.fn();
const mockCancelMfa = jest.fn();
const mockSignIn = jest.fn();

jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({
    signIn: mockSignIn,
    verifyMfa: mockVerifyMfa,
    cancelMfa: mockCancelMfa,
  })
}));

const Login = require('../components/Login').default;

describe('MFA TOTP — componente Login (funcional)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch.mockClear();
  });

  test('signIn com mfaRequired troca para a tela do código sem chamar onLogin', async () => {
    mockSignIn.mockResolvedValue({ success: true, mfaRequired: true, mfaFactorId: 'f1', mfaChallengeId: 'c1' });
    const onLogin = jest.fn();
    render(<Login onLogin={onLogin} />);

    fireEvent.change(screen.getByPlaceholderText(/seu@email/i), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByPlaceholderText(/sua senha/i), { target: { value: 'senha123' } });
    fireEvent.click(screen.getByRole('button', { name: /entrar/i }));

    expect(await screen.findByTestId('mfa-code')).toBeInTheDocument();
    expect(onLogin).not.toHaveBeenCalled();
  });

  test('código válido chama verifyMfa e conclui com onLogin', async () => {
    mockSignIn.mockResolvedValue({ success: true, mfaRequired: true, mfaFactorId: 'f1', mfaChallengeId: 'c1' });
    mockVerifyMfa.mockResolvedValue({ success: true });
    const onLogin = jest.fn();
    render(<Login onLogin={onLogin} />);

    fireEvent.change(screen.getByPlaceholderText(/seu@email/i), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByPlaceholderText(/sua senha/i), { target: { value: 'senha123' } });
    fireEvent.click(screen.getByRole('button', { name: /entrar/i }));

    const codeInput = await screen.findByTestId('mfa-code');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByTestId('mfa-submit'));

    await waitFor(() => {
      expect(mockVerifyMfa).toHaveBeenCalledWith('f1', 'c1', '123456', false);
      expect(onLogin).toHaveBeenCalled();
    });
  });

  test('código inválido exibe erro; cancelar descarta sessão e volta ao formulário', async () => {
    mockSignIn.mockResolvedValue({ success: true, mfaRequired: true, mfaFactorId: 'f1', mfaChallengeId: 'c1' });
    mockVerifyMfa.mockResolvedValue({ success: false, error: 'Código inválido ou expirado. Tente novamente.' });
    render(<Login onLogin={jest.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/seu@email/i), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByPlaceholderText(/sua senha/i), { target: { value: 'senha123' } });
    fireEvent.click(screen.getByRole('button', { name: /entrar/i }));

    const codeInput = await screen.findByTestId('mfa-code');
    fireEvent.change(codeInput, { target: { value: '000000' } });
    fireEvent.click(screen.getByTestId('mfa-submit'));

    expect(await screen.findByText(/Código inválido/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mfa-cancel'));
    await waitFor(() => {
      expect(mockCancelMfa).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: /entrar/i })).toBeInTheDocument();
    });
  });
});
