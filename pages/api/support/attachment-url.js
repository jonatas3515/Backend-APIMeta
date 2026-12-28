import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_OFFICE_ID } from '@/lib/officeContext';
import {
  SUPPORT_BUCKET,
  MAX_ATTACHMENT_SIZE,
  validateUploadIntent,
  sanitizeFileName
} from '@/lib/supportFiles';
import crypto from 'crypto';
import logger from '@/lib/logger';

/**
 * POST /api/support/attachment-url
 * Gera URL assinada de upload para o bucket privado `support-files`.
 * O cliente faz PUT direto no Storage — o arquivo não passa pela Vercel.
 *
 * body: { fileName, fileType, fileSize, escritorio_id? }
 *  - Escritório: path sempre namespaced no próprio office_id (anti-spoofing).
 *  - Admin Master: informa o escritorio_id da conversa ou 'broadcast'.
 */
async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });

  const userId = req.user?.id;
  const isMaster = req.user?.is_master;
  const officeId = req.user?.office_id;

  // Mesmo recorte do canal: master ou admin/advogado de escritório assinante
  if (!isMaster) {
    if (!officeId || officeId === DEFAULT_OFFICE_ID) {
      return res.status(403).json({ error: 'Canal exclusivo para escritórios assinantes' });
    }
    if (req.user?.role !== 'admin' && req.user?.role !== 'advogado') {
      return res.status(403).json({ error: 'Envio de anexos restrito a administradores e advogados do escritório' });
    }
  }

  const { fileName, fileType, fileSize, escritorio_id: targetOffice } = req.body || {};
  const check = validateUploadIntent({ name: fileName, type: fileType, size: Number(fileSize) });
  if (!check.ok) return res.status(400).json({ error: check.error });

  // Namespace do arquivo: escritório usa sempre o próprio id; master escolhe
  // o escritório da conversa (ou _broadcast para comunicados gerais).
  let scope;
  if (isMaster) {
    scope = targetOffice === 'broadcast' ? '_broadcast' : String(targetOffice || '').trim();
    if (!scope) return res.status(400).json({ error: 'Escritório de destino é obrigatório' });
    if (scope !== '_broadcast') {
      const { data: office } = await supabaseAdmin
        .from('offices').select('id').eq('id', scope).maybeSingle();
      if (!office) return res.status(404).json({ error: 'Escritório não encontrado' });
    }
  } else {
    scope = officeId;
  }

  const safeName = sanitizeFileName(fileName);
  const rand = crypto.randomBytes(4).toString('hex');
  const path = `support/${scope}/${Date.now()}-${rand}-${safeName}`;

  try {
    const { data, error } = await supabaseAdmin.storage
      .from(SUPPORT_BUCKET)
      .createSignedUploadUrl(path);
    if (error) throw error;

    logger('info', 'SUPPORT_ATTACHMENT_URL', { userId, httpStatus: 200 });
    return res.status(200).json({
      signedUrl: data.signedUrl,
      path,
      name: safeName,
      type: fileType || 'application/octet-stream',
      size: Number(fileSize) || 0,
      maxSize: MAX_ATTACHMENT_SIZE
    });
  } catch (err) {
    logger('error', 'SUPPORT_ATTACHMENT_URL_ERROR', { userId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao preparar upload do anexo' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
