import crypto from 'crypto';
import { supabaseAdmin, verifyAuthAndGetUser } from '../../../lib/auth';

const TRUSTED_DEVICE_DAYS = 30;

/**
 * POST /api/auth/trust-device
 * Registra o navegador atual como dispositivo confiável (pula TOTP por 30 dias).
 * Exige sessão em AAL2 — só é possível confiar após provar o segundo fator,
 * impedindo que uma sessão roubada (só senha) registre bypass de MFA.
 * Body: { device_token } — armazenado apenas como hash SHA-256.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { authUser } = await verifyAuthAndGetUser(req);

    // Exige aal2 no JWT para registrar o dispositivo
    const token = req.headers.authorization?.replace('Bearer ', '').trim();
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
    if (payload?.aal !== 'aal2') {
      return res.status(403).json({ error: 'Verificação em duas etapas necessária para confiar no dispositivo.' });
    }

    const { device_token } = req.body || {};
    if (!device_token || typeof device_token !== 'string' || device_token.length < 32) {
      return res.status(400).json({ error: 'device_token inválido' });
    }

    const tokenHash = crypto.createHash('sha256').update(device_token).digest('hex');
    const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_DAYS * 24 * 60 * 60 * 1000).toISOString();

    // Limpeza oportunista de dispositivos expirados do usuário
    await supabaseAdmin
      .from('user_trusted_devices')
      .delete()
      .eq('auth_user_id', authUser.id)
      .lt('expires_at', new Date().toISOString());

    const { error } = await supabaseAdmin
      .from('user_trusted_devices')
      .upsert({
        auth_user_id: authUser.id,
        token_hash: tokenHash,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 255),
        expires_at: expiresAt,
        last_used_at: new Date().toISOString()
      }, { onConflict: 'token_hash' });

    if (error) throw error;

    return res.status(200).json({ success: true, expires_at: expiresAt });
  } catch (error) {
    if (error.message?.includes('Token') || error.message?.includes('Perfil') || error.message?.includes('inativo')) {
      return res.status(401).json({ error: error.message });
    }
    console.error('[AUTH] trust-device error:', error.message);
    return res.status(500).json({ error: 'Erro ao registrar dispositivo confiável' });
  }
}
