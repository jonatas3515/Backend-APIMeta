import crypto from 'crypto';
import { supabaseAdmin, verifyAuthAndGetUser } from '../../../lib/auth';

/**
 * POST /api/auth/check-device
 * Verifica se o dispositivo (navegador) do usuário autenticado é confiável.
 * Usado para pular o passo TOTP quando o usuário marcou "confiar neste navegador".
 * Body: { device_token } — resposta sempre { trusted: bool }.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { authUser } = await verifyAuthAndGetUser(req);

    const { device_token } = req.body || {};
    if (!device_token || typeof device_token !== 'string' || device_token.length < 32) {
      return res.status(200).json({ trusted: false });
    }

    const tokenHash = crypto.createHash('sha256').update(device_token).digest('hex');

    const { data: device } = await supabaseAdmin
      .from('user_trusted_devices')
      .select('id, expires_at')
      .eq('auth_user_id', authUser.id)
      .eq('token_hash', tokenHash)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (!device) {
      return res.status(200).json({ trusted: false });
    }

    await supabaseAdmin
      .from('user_trusted_devices')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', device.id);

    return res.status(200).json({ trusted: true });
  } catch (error) {
    if (error.message?.includes('Token') || error.message?.includes('Perfil') || error.message?.includes('inativo')) {
      return res.status(401).json({ error: error.message });
    }
    console.error('[AUTH] check-device error:', error.message);
    return res.status(200).json({ trusted: false });
  }
}
