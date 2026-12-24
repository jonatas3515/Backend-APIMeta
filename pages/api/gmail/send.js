import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { sendUserGmail } from '@/lib/gmail';
import { safeError } from '@/lib/safeLogger';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

const MAX_SUBJECT = 200;
const MAX_MESSAGE = 5000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanText(value, max) {
  return String(value || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ').trim().slice(0, max);
}

/**
 * POST /api/gmail/send
 * Envia e-mail manual para um cliente do escritório, em nome do usuário conectado.
 * O destinatário é SEMPRE o e-mail cadastrado na conversa (server-side) —
 * o corpo da requisição nunca define o endereço de destino.
 */
async function handler(req, res) {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const { conversation_id, case_id, subject, message } = req.body || {};
  if (!conversation_id) {
    return res.status(400).json({ error: 'conversation_id obrigatório' });
  }

  const cleanSubject = cleanText(subject, MAX_SUBJECT);
  const cleanMessage = cleanText(message, MAX_MESSAGE);
  if (!cleanSubject || !cleanMessage) {
    return res.status(400).json({ error: 'Assunto e mensagem são obrigatórios' });
  }

  try {
    // Destinatário resolvido no servidor e confinado ao tenant do usuário
    const { data: client, error: clientError } = await supabaseAdmin
      .from('conversations')
      .select('id, client_name, email, office_id')
      .eq('id', conversation_id)
      .eq('office_id', req.user.office_id)
      .single();

    if (clientError || !client) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }
    if (!client.email || !EMAIL_REGEX.test(client.email)) {
      return res.status(400).json({ error: 'Cliente não possui e-mail válido cadastrado' });
    }

    // Vínculo opcional ao caso (mesmo tenant)
    let caseId = null;
    if (case_id) {
      const { data: caseRow } = await supabaseAdmin
        .from('cases')
        .select('id')
        .eq('id', case_id)
        .eq('office_id', req.user.office_id)
        .single();
      caseId = caseRow?.id || null;
    }

    let gmailResult;
    try {
      gmailResult = await sendUserGmail(supabaseAdmin, req.user.id, {
        to: client.email,
        subject: cleanSubject,
        text: cleanMessage
      });
    } catch (sendError) {
      if (sendError.code === 'GMAIL_SCOPE_REQUIRED' || sendError.code === 'GOOGLE_AUTH_REQUIRED') {
        return res.status(412).json({
          error: 'Envio por Gmail não habilitado. Reconecte sua conta Google para autorizar o envio de e-mails.',
          code: 'GMAIL_SCOPE_REQUIRED'
        });
      }
      await supabaseAdmin.from('office_sent_emails').insert({
        office_id: req.user.office_id,
        user_id: req.user.id,
        conversation_id: client.id,
        case_id: caseId,
        to_email: client.email,
        subject: cleanSubject,
        trigger_type: 'manual',
        status: 'failed',
        error_message: String(sendError.message || 'send_failed').slice(0, 500)
      });
      throw sendError;
    }

    await supabaseAdmin.from('office_sent_emails').insert({
      office_id: req.user.office_id,
      user_id: req.user.id,
      conversation_id: client.id,
      case_id: caseId,
      to_email: client.email,
      subject: cleanSubject,
      trigger_type: 'manual',
      status: 'sent',
      gmail_message_id: gmailResult.messageId
    });

    return res.status(200).json({ success: true, to: client.email });
  } catch (error) {
    safeError('gmail_send_error', error, { route: '/api/gmail/send' });
    return res.status(500).json({ error: 'Erro ao enviar e-mail' });
  }
}

export default withAuth(handler);
