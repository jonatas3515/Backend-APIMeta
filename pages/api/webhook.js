import { createClient } from '@supabase/supabase-js';
import { waitUntil } from '@vercel/functions';
import crypto from 'crypto';
import { createLogger, hashPhone, hashIdentifier, sanitizeError } from '../../lib/webhookLog';
import { detectArea, getFlow } from '../../lib/intakeFlows';
import { transcribeAudio, summarizeMedia } from '../../lib/mediaProcessing';
import { normalizePhoneForMatch } from '../../lib/formatters';
import { loadClientMemory, formatClientMemory } from '../../lib/clientMemory';
import { getClientGreeting } from '../../lib/genderFromName';
import { withConversationQueue } from '../../lib/conversationQueue';
import { buildMessageMeta, parseMessageMeta, isInboundProcessed, markInboundProcessed, sortMessagesBySequence } from '../../lib/messageMeta';
import { uploadMediaToWhatsApp, sendWhatsAppMediaMessage } from '../../lib/whatsapp.js';
import { evaluateFunnelAutomation, registerFunnelEvent } from '../../lib/funnel-whatsapp.js';
import { detectThanks, getThanksReply, detectApology, getApologyReply, correctCommonMistakes, stripRepeatedClosing } from '../../lib/bot-responses.js';
import { buildLinkContextBlock } from '../../lib/link-utils.js';
import { semanticSearch } from '../../lib/knowledge-embeddings.js';
import { detectNeedsHuman, notifyAdminHandoff, EXPRESS_HUMAN_KEYWORDS } from '../../lib/needsHuman.js';
import { getDefaultOfficeId } from '../../lib/officeContext.js';
import { resolveTenantContextFromWebhookValue, logTenantResolution } from '../../lib/tenantResolver.js';
import { resolveWhatsAppChannelCredentials } from '../../lib/officeWhatsAppChannels.js';
import { resolveAssistantProfileForOffice } from '../../lib/assistantProfileResolver.js';
import {
  buildMatrixLegacyProfile,
  buildSystemVerificationBlock,
  legacyIdentityFirstReply,
  legacyIdentityRepeatReply,
  genericIdentityReply
} from '../../lib/assistantProfiles.js';
const laborIntegration = require('../../lib/laborWebhookIntegration.js');
const { classifyLaborIntent } = require('../../lib/laborSettlementIntent.js');
const { handleSchedulingTurn, notifyOfficeBooking, SCHEDULING_KEY } = require('../../lib/schedulingAssistant.js');
const { autoResyncSyncedEvents } = require('../../lib/calendarSyncCore.js');
const { safeError } = require('../../lib/safeLogger.js');

const VERIFY_TOKEN = process.env.WEBHOOK_VERIFY_TOKEN;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || 'your_whatsapp_phone_number_id_here';
const GEMINI_API_KEY = process.env.GOOGLE_AI_API_KEY;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const NEVES_COSTA_IMAGE_URL = process.env.NEVES_COSTA_IMAGE_URL || 'https://backend-apimeta.vercel.app/Aviso.jpg';

const WHATSAPP_API_URL = `https://graph.facebook.com/v20.0/${PHONE_NUMBER_ID}/messages`;
const GEMINI_API_URL_PRIMARY = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`;
const GEMINI_API_URL_FALLBACK = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_API_KEY}`;

// Cliente Supabase com service role key para bypass RLS
const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY 
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

// bodyParser desativado: a validação X-Hub-Signature-256 exige o corpo bruto
// da requisição; o JSON é parseado manualmente no início do POST.
export const config = {
  api: { bodyParser: false }
};

let missingAppSecretWarned = false;

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

// Valida a assinatura X-Hub-Signature-256 enviada pela Meta (HMAC-SHA256 com
// o App Secret). Modo de transição graciosa: se o secret não estiver
// configurado, registra aviso uma única vez e permite o processamento para
// não interromper o webhook em produção antes da variável ser adicionada.
function validateWhatsAppSignature(req, rawBody, log = () => {}) {
  const appSecret = process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET;
  if (!appSecret) {
    if (!missingAppSecretWarned) {
      missingAppSecretWarned = true;
      console.warn('[WEBHOOK] ⚠️ WHATSAPP_APP_SECRET/META_APP_SECRET não configurado — validação de assinatura do webhook desativada (modo de transição).');
    }
    return true;
  }

  const signatureHeader = req.headers?.['x-hub-signature-256'];
  if (typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    log('signature_missing_or_malformed');
    return false;
  }

  const provided = Buffer.from(signatureHeader.slice('sha256='.length), 'hex');
  if (provided.length !== 32) {
    log('signature_invalid_length');
    return false;
  }

  const payload = rawBody || Buffer.from(
    typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}),
    'utf8'
  );
  const expected = crypto.createHmac('sha256', appSecret).update(payload).digest();
  const valid = crypto.timingSafeEqual(provided, expected);
  if (!valid) log('signature_mismatch');
  return valid;
}

export default async function handler(req, res) {
  const __invocationStart = Date.now();
  const { log } = createLogger(req);

  // GET - Verificação do webhook pela Meta
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    log('verify_request', { mode, tokenPresent: !!token, challenge: !!challenge, configured: !!VERIFY_TOKEN, match: token === VERIFY_TOKEN });

    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      log('verify_success');
      res.setHeader('Content-Type', 'text/plain');
      return res.status(200).send(challenge);
    }

    log('verify_failed');
    return res.status(403).json({ error: 'Falha na verificação' });
  }

  // POST - Recebe mensagens do WhatsApp
  if (req.method === 'POST') {
    // Corpo bruto necessário para validar a assinatura HMAC da Meta.
    // Em mocks/testes req.body já pode vir parseado; nesse caso não há stream.
    let rawBody = null;
    if (req.body === undefined) {
      try {
        rawBody = await readRawBody(req);
        req.body = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
      } catch (parseError) {
        log('invalid_body', { error: sanitizeError(parseError) });
        return res.status(400).json({ error: 'Payload inválido' });
      }
    }

    if (!validateWhatsAppSignature(req, rawBody, log)) {
      log('signature_rejected');
      return res.status(401).json({ error: 'Assinatura inválida' });
    }

    // Responde o mais rápido possível em rotinas de status/keep-alive
    const ack = () => res.status(200).json({ success: true, processed: false });
    
    try {
      const entry = req.body.entry?.[0];
      const changes = entry?.changes?.[0];
      const value = changes?.value;
      const messages = value?.messages;
      const statuses = value?.statuses;

      const tenantContext = await resolveTenantContextFromWebhookValue(value);
      logTenantResolution(tenantContext, log);
      if (!tenantContext.ok) {
        return ack();
      }

      // Canal de ENVIO do escritório (fail-closed): matriz usa as envs legadas;
      // demais escritórios respondem pelo proprio canal Meta. Sem canal -> sem
      // resposta possivel, ack para a Meta nao reentregar.
      const waChannel = await resolveWhatsAppChannelCredentials({ officeId: tenantContext.officeId });
      if (!waChannel.ok) {
        log.warn('whatsapp_channel_not_configured', {
          officeHash: hashIdentifier(tenantContext.officeId)
        });
        return ack();
      }
      const waSendCredentials = waChannel.credentials || {};

      let assistantProfile = null;
      try {
        assistantProfile = await resolveAssistantProfileForOffice(tenantContext.officeId);
      } catch (profileError) {
        log.warn('assistant_profile_resolution_failed', {
          officeHash: hashIdentifier(tenantContext.officeId),
          errorCode: profileError?.code || 'ASSISTANT_PROFILE_ERROR'
        });
        return ack();
      }
      if (!assistantProfile) {
        log.warn('assistant_profile_resolution_failed', {
          officeHash: hashIdentifier(tenantContext.officeId),
          errorCode: 'ASSISTANT_PROFILE_EMPTY'
        });
        return ack();
      }

      log('assistant_profile_resolved', {
        officeHash: hashIdentifier(tenantContext.officeId),
        profileKey: assistantProfile.profileKey,
        legacyMatrix: assistantProfile.legacyMatrix === true
      });

      log('post_parsed', { messageCount: messages?.length || 0, statusCount: statuses?.length || 0 });

      // Processar atualizações de status de entrega (sent, delivered, read, failed)
      if (statuses && statuses.length > 0) {
        await processDeliveryStatuses(statuses);
      }

      if (!messages || messages.length === 0) {
        log('no_message_to_process');
        return ack();
      }

      const message = messages[0];
      const from = message.from;
      const waMessageId = message.id;
      const messageType = message.type;
      const clientName = value.contacts?.[0]?.profile?.name || 'Cliente';

      // Reações a mensagens (👍, ❤️, joinha, etc.) e figurinhas não exigem resposta de texto nem acionamento de IA
      if (messageType === 'reaction' || messageType === 'sticker') {
        log('reaction_or_sticker_ignored', { messageType });
        return ack();
      }
      
      let textBody = '';
      let aiPromptText = '';
      let mediaUrl = '';
      let mediaId = '';
      let visionMedia = null;
      let documentFilename = '';
      let documentCaption = '';

      // Processa diferentes tipos de mensagem
      if (messageType === 'text') {
        textBody = message.text?.body || '';
        aiPromptText = textBody;
      } else if (messageType === 'image') {
        mediaId = message.image?.id;
        const caption = message.image?.caption || '';
        textBody = caption; // não exibe placeholder como conteúdo principal
        aiPromptText = caption ? `[Imagem recebida do cliente. Legenda: "${caption}"]` : '[Imagem recebida do cliente]';
      } else if (messageType === 'audio') {
        mediaId = message.audio?.id;
        textBody = '[Áudio enviado]';
        aiPromptText = textBody;
      } else if (messageType === 'video') {
        mediaId = message.video?.id;
        const caption = message.video?.caption || '';
        textBody = caption || '[Vídeo enviado]';
        aiPromptText = textBody;
      } else if (messageType === 'document') {
        mediaId = message.document?.id;
        documentFilename = message.document?.filename || 'arquivo';
        documentCaption = message.document?.caption || '';
        textBody = documentCaption || `Documento: ${documentFilename}`;
        aiPromptText = documentCaption ? `Cliente enviou documento com legenda: ${documentCaption}` : `Cliente enviou documento. Nome: ${documentFilename}`;
      } else {
        textBody = `[Mensagem do tipo: ${messageType}]`;
        aiPromptText = textBody;
      }

      log('message_received', { phoneHash: hashPhone(from), messageType, textLength: textBody?.length || 0, hasMedia: !!mediaId });
      if (mediaId) {
        log('media_received', { messageType });
      }

      // Evitar reprocessar mensagem já processada (retentativas do WhatsApp)
      if (supabase && waMessageId) {
        const { data: existing } = await supabase
          .from('messages')
          .select('id')
          .eq('wa_message_id', waMessageId)
          .eq('direction', 'inbound')
          .limit(1);

        if (existing && existing.length > 0) {
          log('duplicate_ignored', { waMessageId });
          return res.status(200).json({ success: true, duplicate: true });
        }
      }

      if (!from) {
        log('missing_from');
        return ack();
      }

      log('message_validated', { phoneHash: hashPhone(from), textLength: textBody?.length || 0 });

      await withConversationQueue(from, async () => {
        let conversation = null;
        let seqCounter = 0;
        const bump = () => ++seqCounter;
        try {
          // Buscar ou criar conversa no Supabase
          conversation = await getOrCreateConversation(from, clientName, tenantContext.officeId);

          if (!conversation || !conversation.id) {
            log.error('invalid_conversation');
            res.status(200).json({ success: false, error: 'Conversa inválida' });
            return;
          }

          seqCounter = conversation.intake_data?.messageSequence || 0;

      // Idempotência: a fila serializa por telefone, mas reentregas da Meta podem
      // chegar a instâncias diferentes. Verificar no banco dentro do lock.
      const { data: existingInbound } = await supabase
        .from('messages')
        .select('id, internal_note')
        .eq('wa_message_id', waMessageId)
        .eq('direction', 'inbound')
        .limit(1);

      if (existingInbound && existingInbound.length > 0) {
        log('duplicate_ignored', { waMessageId });
        return res.status(200).json({ success: true, duplicate: true });
      }

      // Controle de sequência e metadados por conversa. Não altera o banco:
      // usa as colunas existentes (internal_note e created_at) e o intake_data JSONB.
      const receivedAt = new Date().toISOString();
      const baseTime = Date.now();
      const stamp = (s) => new Date(baseTime + s).toISOString();

      conversation.intake_data = conversation.intake_data || {};
      conversation.intake_data.processedMessageIds = conversation.intake_data.processedMessageIds || {};

      const inboundSeq = bump();
      const inboundMeta = buildMessageMeta({
        sourceMessageId: waMessageId,
        sequence: inboundSeq,
        receivedAt,
        processedAt: new Date().toISOString()
      });
      const inboundExtra = { internal_note: inboundMeta, created_at: stamp(inboundSeq) };

      const outMeta = (extra = {}) => {
        const s = bump();
        return {
          ...extra,
          internal_note: buildMessageMeta({
            sourceMessageId: waMessageId,
            sequence: s,
            receivedAt,
            processedAt: new Date().toISOString()
          }),
          created_at: stamp(s)
        };
      };
      
      // Contatos marcados como telemarketing/spam ficam silenciados de forma
      // definitiva: a mensagem é gravada para histórico, mas o bot não é
      // reativado, o Gemini não é chamado e a conversa não vira "não lida"
      // (evita notificar a equipe por telemarketing).
      if (conversation.client_status === 'spam') {
        log('spam_contact_ignored', { phoneHash: hashPhone(from) });
        await saveMessage(conversation.id, textBody, 'client', messageType, '', '', inboundExtra, waMessageId);
        return res.status(200).json({ status: 'ignored_spam' });
      }

      // Verificar se o atendimento humano está ativo.
      // Se houver qualquer mensagem com sender_type='human' nas últimas 2 horas, ou se a conversa estiver em modo 'human' com atividade humana recente, o bot NÃO deve responder.
      let isHumanActive = false;
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const { data: recentHumanMsgs } = await supabase
        .from('messages')
        .select('id, created_at')
        .eq('conversation_id', conversation.id)
        .eq('sender_type', 'human')
        .gte('created_at', twoHoursAgo)
        .order('created_at', { ascending: false })
        .limit(1);

      const humanAssumed = Array.isArray(recentHumanMsgs) && recentHumanMsgs.length > 0;

      if (humanAssumed || conversation.mode === 'human') {
        if (humanAssumed) {
          isHumanActive = true;
          if (conversation.mode !== 'human') {
            await supabase
              .from('conversations')
              .update({ mode: 'human', updated_at: new Date().toISOString() })
              .eq('id', conversation.id);
            conversation.mode = 'human';
          }
          log('bot_human_mode_active', { lastHumanMsg: recentHumanMsgs[0]?.created_at });
        } else if (conversation.mode === 'human') {
          // Mais de 2h sem mensagem humana: reativa bot se não for spam
          if (conversation.client_status !== 'spam') {
            log('bot_reactivated', { reason: 'no_human_assumed_2h' });
            await supabase
              .from('conversations')
              .update({ mode: 'bot' })
              .eq('id', conversation.id);
            conversation.mode = 'bot';
          } else {
            isHumanActive = true;
          }
        }
      }
      
      // ================= PROCESSAMENTO DE MÍDIA (SÓ UPLOAD, PROCESSAMENTO ASSÍNCRONO) =================
      let publicUrl = '';
      let mediaStatus = 'pending';
      let mediaBuffer = null;
      let inboundMessageId = null;
      
      if (mediaId && (messageType === 'audio' || messageType === 'image' || messageType === 'document' || messageType === 'video')) {
        try {
          mediaBuffer = await downloadWhatsAppMedia(mediaId);
          if (mediaBuffer && mediaBuffer.buffer) {
            log('media_downloaded', { messageType, mimeType: mediaBuffer.mimeType, size: mediaBuffer.buffer.length });

            // Fazer upload da mídia para o Supabase Storage
            const fileName = `chat-files/${from}/${Date.now()}_${mediaId}.${getFileExtension(mediaBuffer.mimeType, messageType)}`;
            const { data: uploadData, error: uploadError } = await supabase.storage
              .from('chat-files')
              .upload(fileName, mediaBuffer.buffer, {
                contentType: mediaBuffer.mimeType,
                upsert: false
              });

            if (uploadError) {
              log.error('media_upload_failed', { error: sanitizeError(uploadError) });
              mediaStatus = 'failed';
              log('vision_failure_reason', { reason: 'storage_upload_failed', messageType });
            } else {
              const { data: publicUrlData } = await supabase.storage
                .from('chat-files')
                .getPublicUrl(fileName);
              publicUrl = publicUrlData?.publicUrl || '';
              log('media_uploaded', { messageType, mimeType: mediaBuffer?.mimeType, size: mediaBuffer?.buffer?.length });

              // Imagens e documentos legíveis pelo Gemini (PDF / imagens enviadas
              // como ficheiro) são anexados ao prompt como inline_data para que o
              // modelo leia o conteúdo real em vez de pedir uma descrição.
              const docReadable = messageType === 'document' &&
                (mediaBuffer.mimeType === 'application/pdf' ||
                 (mediaBuffer.mimeType || '').startsWith('image/')) &&
                mediaBuffer.buffer.length <= 15 * 1024 * 1024;
              if (messageType === 'image' || docReadable) {
                visionMedia = { mimeType: mediaBuffer.mimeType, base64: mediaBuffer.buffer.toString('base64') };
                log('vision_input_attached', { mimeType: mediaBuffer.mimeType });
              }

              if (messageType === 'audio' || messageType === 'video') {
                textBody = textBody || `[Áudio/vídeo enviado - processando transcrição...]`;
              }
            }
          } else {
            mediaStatus = 'failed';
            log('vision_failure_reason', { reason: 'media_download_failed', messageType });
          }
        } catch (mediaError) {
          console.error('[WEBHOOK] ❌ Erro ao baixar mídia:', mediaError.message);
          mediaStatus = 'failed';
          log('vision_failure_reason', { reason: 'media_download_exception', messageType });
        }
      } else {
        mediaStatus = '';
      }

      // Salvar mensagem do cliente (mídia vai para processamento assíncrono)
      if (conversation) {
        const savedMessage = await saveMessage(conversation.id, textBody, 'client', messageType, publicUrl, '', { ...inboundExtra, media_status: mediaStatus || undefined, media_type: mediaBuffer?.mimeType }, waMessageId);
        inboundMessageId = savedMessage?.id || null;
        
        // Sugerir marcação de documento no checklist
        if (publicUrl && (messageType === 'image' || messageType === 'document' || messageType === 'video' || messageType === 'audio')) {
          await suggestDocumentChecklist(conversation.id, publicUrl, messageType, textBody, message, tenantContext.officeId);
        }

        // Marca conversa como não lida para o atendente. Se estiver
        // arquivada, mensagem inbound do cliente a desarquiva.
        const convUpdate = { unread: true };
        if (conversation.archived === true) {
          convUpdate.archived = false;
          convUpdate.archived_at = null;
        }
        await supabase
          .from('conversations')
          .update(convUpdate)
          .eq('id', conversation.id);
        if (conversation.archived === true) {
          conversation.archived = false;
          conversation.archived_at = null;
        }

        const eventType = evaluateFunnelAutomation({
          direction: 'inbound',
          text: textBody,
          firstContactAt: conversation.first_contact_at
        });

        if (eventType) {
          const funnelEventPromise = registerFunnelEvent({
            supabase,
            conversationId: conversation.id,
            eventType,
            officeId: tenantContext.officeId,
            triggeredBy: 'system',
            metadata: {
              messageId: savedMessage?.id,
              direction: 'inbound',
              trigger: 'automation'
            }
          });
          if (funnelEventPromise && typeof funnelEventPromise.catch === 'function') {
            waitUntil(funnelEventPromise.catch(() => {}));
          }
        }
      }

      // Se o bot estiver pausado (atendimento humano ativo):
      if (isHumanActive) {
        // Se for áudio/vídeo, transcreve em segundo plano para o atendente humano ler na interface, sem resposta automática do bot
        if (publicUrl && (messageType === 'audio' || messageType === 'video')) {
          const sendDeadline = __invocationStart + invocationBudgetMs() - sendReserveMs();
          waitUntil(transcribeAudioAsync(conversation.id, publicUrl, messageType, inboundMessageId, sendDeadline, { skipReply: true }).catch(err => {
            console.error('[WEBHOOK] Erro ao transcrever áudio em background (modo humano):', err.message);
          }));
        }

        // Verifica pedido de privacidade ou aceite de LGPD
        if (conversation && messageType === 'text') {
          const { handled: privacyHandled } = await handlePrivacyRequest(conversation, textBody, from, req, outMeta(), assistantProfile.privacyReplyText, waSendCredentials);
          if (privacyHandled) {
            return res.status(200).json({ success: true, privacy: true });
          }
          const { handled } = await handleConsent(conversation, textBody, from, req, outMeta(), assistantProfile.privacyReplyText, waSendCredentials);
          if (handled) {
            return res.status(200).json({ success: true, consent: true });
          }
        }

        // Retorna sem responder pelo bot
        return res.status(200).json({ success: true, bot_paused: true });
      }

      // Carregar histórico da conversa para o contexto (máximo 4h)
      let conversationMessages = [];
      let activeMessages = [];
      if (conversation && supabase) {
        const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
        const { data: dbMessages, error: historyError } = await supabase
          .from('messages')
          .select('text, sender_type, created_at, content_type, media_url')
          .eq('conversation_id', conversation.id)
          .gte('created_at', fourHoursAgo)
          .order('created_at', { ascending: true });

        if (historyError) console.error('[WEBHOOK] Erro ao buscar histórico:', sanitizeError(historyError));
        conversationMessages = (dbMessages || []).slice(-50);
        activeMessages = laborIntegration.getActiveMessages(conversationMessages, conversation?.intake_data);
      }

      // Construir histórico legível para contexto (últimas 4 mensagens ativas,
      // respeitando resets). O prompt prioriza fatos confirmados; o histórico
      // entra como complemento, não como instrução.
      let conversationHistory = '';
      const recentMessages = activeMessages.slice(-4);
      if (recentMessages.length > 0) {
        conversationHistory = recentMessages.map(m => {
          const role = m.sender_type === 'client' ? 'Cliente' : assistantProfile.assistantName;
          const time = new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          return `[${time}] ${role}: ${m.text}`;
        }).join('\n');
        log('history_loaded', { messageCount: recentMessages.length });
      }

      // ================= ESCAPE / CANCELAMENTO / CONSENTIMENTO =================
      if (conversation && messageType === 'text') {
        const escape = detectEscapeIntent(textBody);
        if (escape === 'human') {
          const clearedIntake = { ...(conversation.intake_data || {}), current_step: -1, triage_step: -1 };
          await supabase.from('conversations').update({ mode: 'human', intake_data: clearedIntake }).eq('id', conversation.id);
          const handoffText = assistantProfile.handoffReplyText;
          const savedHandoff = await saveMessage(conversation.id, handoffText, 'ai', 'text', '', '', outMeta());
          const handoffWaId = await sendWhatsAppMessage(from, handoffText, waSendCredentials);
          if (savedHandoff && handoffWaId) {
            await supabase.from('messages').update({ wa_message_id: handoffWaId, status: 'sent' }).eq('id', savedHandoff.id);
          }
          await notifyAdminHandoff({ clientName, from, textBody, log, officeId: tenantContext.officeId });
          return res.status(200).json({ success: true, handoff: true });
        }
        if (escape === 'cancel') {
          const hasLaborContext = laborIntegration && typeof laborIntegration.lastBotMessageIsLaborQuestion === 'function' &&
            laborIntegration.lastBotMessageIsLaborQuestion(activeMessages);
          const hasIntakeContext = conversation.intake_data &&
            (conversation.intake_data.current_step >= 0 || conversation.intake_data.triage_step >= 0) &&
            !conversation.intake_data.completed;
          if (hasLaborContext || hasIntakeContext) {
            const clearedIntake = { ...(conversation.intake_data || {}), current_step: -1, triage_step: -1 };
            await supabase.from('conversations').update({ intake_data: clearedIntake }).eq('id', conversation.id);
            const cancelText = assistantProfile.cancelReplyText;
            const savedCancel = await saveMessage(conversation.id, cancelText, 'ai', 'text', '', '', outMeta());
            const cancelWaId = await sendWhatsAppMessage(from, cancelText, waSendCredentials);
            if (savedCancel && cancelWaId) {
              await supabase.from('messages').update({ wa_message_id: cancelWaId, status: 'sent' }).eq('id', savedCancel.id);
            }
            log('flow_cancelled', { phoneHash: hashPhone(from) });
            return res.status(200).json({ success: true, cancel: true });
          }
        }
        const { handled: privacyHandled } = await handlePrivacyRequest(conversation, textBody, from, req, outMeta(), assistantProfile.privacyReplyText, waSendCredentials);
        if (privacyHandled) return res.status(200).json({ success: true, privacy: true });

        const { handled } = await handleConsent(conversation, textBody, from, req, outMeta(), assistantProfile.privacyReplyText, waSendCredentials);
        if (handled) return res.status(200).json({ success: true, consent: true });
      }

      // ================= AGENDAMENTO DE ATENDIMENTO (ASSISTENTE) =================
      // Roda só para texto, antes do restante do pipeline: estado ativo em
      // intake_data.scheduling intercepta a resposta; intencao nova so dispara
      // quando o escritorio ativou assistant_booking_enabled + grade.
      if (messageType === 'text' && textBody && conversation && supabase && tenantContext?.officeId) {
        try {
          const schedResult = await handleSchedulingTurn({
            conversation,
            textBody,
            supabase,
            officeId: tenantContext.officeId,
            clientName,
            normalizedPhone: normalizePhoneForMatch(from),
            suppressScheduling: isBoletoOrIdentityConfusion(textBody)
          });
          if (schedResult && schedResult.state !== undefined) {
            const nextIntake = { ...(conversation.intake_data || {}) };
            if (schedResult.state === null) delete nextIntake[SCHEDULING_KEY];
            else nextIntake[SCHEDULING_KEY] = schedResult.state;
            const { error: schedErr } = await supabase
              .from('conversations')
              .update({ intake_data: nextIntake })
              .eq('id', conversation.id);
            if (schedErr) {
              log('scheduling_state_persist_failed', { error: sanitizeError(schedErr) });
            } else {
              conversation.intake_data = nextIntake;
            }
          }
          if (schedResult && schedResult.handled && schedResult.reply) {
            const savedSched = await saveMessage(conversation.id, schedResult.reply, 'ai', 'text', '', '', outMeta());
            const schedWaId = await sendWhatsAppMessage(from, schedResult.reply, waSendCredentials);
            if (savedSched && schedWaId) {
              await supabase.from('messages').update({ wa_message_id: schedWaId, status: 'sent' }).eq('id', savedSched.id);
            }
            if (schedResult.booked && schedResult.notifyOffice) {
              notifyOfficeBooking({
                supabase,
                officeId: tenantContext.officeId,
                booking: schedResult.notifyOffice,
                sendWhatsAppMessage: (to, text) => sendWhatsAppMessage(to, text, waSendCredentials),
                log
              }).catch(() => {});
              autoResyncSyncedEvents({ supabaseAdmin: supabase, eventId: schedResult.booked.id, internalTable: 'appointments' })
                .catch((e) => safeError('scheduling_autosync_error', e, {}));
            }
            log('response_sent', { handler: 'scheduling', booked: !!schedResult.booked, replyLength: schedResult.reply?.length || 0 });
            return res.status(200).json({ success: true, scheduling: true, booked: !!schedResult.booked });
          }
          if (schedResult && !schedResult.handled && schedResult.state === null) {
            // Estado limpo apos abandono: segue o fluxo normal com o intake atualizado
            log('scheduling_state_cleared');
          }
        } catch (err) {
          // Falha do agendamento NUNCA derruba o pipeline do assistente
          log('scheduling_exception', { error: sanitizeError(err) });
        }
      }

      // Timing sanitizado por estágio (apenas durações em ms e nome do handler —
      // sem texto, telefone, nome, valores ou IDs).
      const __pipelineStart = Date.now();
      const __stageMs = {};
      const logPipelineTiming = (handlerName) => {
        log('response_path', { path: handlerName });
        log('pipeline_timing', { ...__stageMs, total_ms: Date.now() - __pipelineStart, handler: handlerName });
      };

      // ================= TROCA DE DOMÍNIO ANTES DO MOTOR TRABALHISTA =================
      // Se houver contexto trabalhista ativo e a mensagem claramente mudar de área,
      // invalida o contexto trabalhista antes de qualquer resposta determinística.
      const hasActiveLaborContext = (conversation?._laborCalculation || conversation?.intake_data?.laborCalculation) &&
        conversation?.intake_data?.laborContextActive !== false;
      if (hasActiveLaborContext && textBody && conversation && supabase) {
        const detectedArea = detectArea(textBody);
        const { intent } = classifyLaborIntent(textBody);
        if (detectedArea && detectedArea !== 'trabalhista' && intent === 'other') {
          try {
            const resetIntakeData = laborIntegration.buildLaborContextReset(conversation.intake_data);
            conversation._laborCalculation = null;
            const { error: resetError } = await supabase
              .from('conversations')
              .update({ intake_data: resetIntakeData })
              .eq('id', conversation.id)
              .select();
            if (resetError) {
              log('topic_reset_failed', { error: sanitizeError(resetError), reason: 'domain_switch' });
              log('labor_context_invalidated', { success: false, errorCode: 'PERSIST_FAILED' });
              return res.status(200).json({ success: false, domainSwitch: false, error: 'reset_persist_failed' });
            }
            conversation.intake_data = resetIntakeData;
            log('topic_reset_persisted', { success: true, reason: 'domain_switch', newArea: detectedArea });
            log('labor_context_invalidated', { success: true, reason: 'domain_switch' });
            log('labor_estimate_injection_blocked', { reason: 'domain_switch' });
          } catch (err) {
            log('topic_reset_failed', { error: sanitizeError(err), reason: 'domain_switch' });
            return res.status(200).json({ success: false, domainSwitch: false });
          }
        }
      }

      // ================= CÁLCULO DE VERBAS TRABALHISTAS =================
      const __tLabor = Date.now();
      if (assistantProfile.featureLaborCalculator !== false && conversation && messageType === 'text' && laborIntegration && typeof laborIntegration.handleLaborSettlementWebhook === 'function') {
        let laborResult;
        try {
          const normalizedPhone = normalizePhoneForMatch(from);
          log('labor_integration_invoked');
          laborResult = await laborIntegration.handleLaborSettlementWebhook({
            conversation,
            normalizedPhone,
            waMessageId,
            textBody,
            messageType,
            messages: activeMessages,
            log
          });
          log('labor_integration_result', {
            handled: !!(laborResult && laborResult.handled),
            hasReply: !!(laborResult && laborResult.reply),
            flow: (laborResult && laborResult.flow) || null,
            errorCode: (laborResult && laborResult.errorCode) || null
          });
        } catch (err) {
          log('labor_integration_exception', { error: sanitizeError(err) });
          laborResult = { handled: false };
        }

        // Comando de troca de assunto: invalida contexto laboral, persiste e responde diretamente.
        if (laborResult && laborResult.reset && conversation && supabase) {
          try {
            const resetIntakeData = laborIntegration.buildLaborContextReset(conversation.intake_data);
            if (conversation) conversation._laborCalculation = null;
            const { data: resetData, error: resetError } = await supabase
              .from('conversations')
              .update({ intake_data: resetIntakeData })
              .eq('id', conversation.id)
              .select();
            if (resetError) {
              log('topic_reset_failed', { error: sanitizeError(resetError) });
              log('labor_context_invalidated', { success: false, errorCode: 'PERSIST_FAILED' });
              return res.status(200).json({ success: false, topicReset: false, error: 'reset_persist_failed' });
            }
            conversation.intake_data = resetIntakeData;
            log('topic_reset_persisted', { success: true });
            log('labor_context_invalidated', { success: true });
            log('labor_estimate_injection_blocked', { reason: 'topic_reset' });
            const resetReply = laborIntegration.RESET_REPLY_TEXT;
            const savedReset = await saveMessage(conversation.id, resetReply, 'ai', 'text', '', '', outMeta());
            const resetWaId = await sendWhatsAppMessage(from, resetReply, waSendCredentials);
            if (savedReset && resetWaId) {
              await supabase.from('messages').update({ wa_message_id: resetWaId, status: 'sent' }).eq('id', savedReset.id);
            }
            log('new_topic_started', { success: true, phoneHash: hashPhone(from) });
            __stageMs.labor_ms = Date.now() - __tLabor;
            logPipelineTiming('topic_reset');
            return res.status(200).json({ success: true, topicReset: true });
          } catch (err) {
            log('topic_reset_failed', { error: sanitizeError(err) });
            return res.status(200).json({ success: false, topicReset: false });
          }
        }

        // Persiste o cálculo trabalhista no estado da conversa (intake_data é JSONB)
        // para que as próximas mensagens injetem a estimativa no contexto do Gemini.
        if (laborResult && !laborResult.reset && laborResult.calculation && laborResult.calculation.totalEstimated != null && conversation && supabase) {
          try {
            const calc = laborResult.calculation;
            const laborCalculation = {
              totalEstimated: calc.totalEstimated,
              currency: calc.currency || 'BRL',
              calculatedAt: new Date().toISOString(),
              items: (calc.items || []).map(i => ({ code: i.code, name: i.name, amount: i.amount, status: i.status }))
            };
            conversation._laborCalculation = laborCalculation;
            const nextIntakeData = { ...(conversation.intake_data || {}), laborCalculation, laborContextActive: true };
            delete nextIntakeData.laborContextResetAt;
            const { data, error: laborCalcUpdateError } = await supabase
              .from('conversations')
              .update({ intake_data: nextIntakeData })
              .eq('id', conversation.id)
              .select();
            if (laborCalcUpdateError) {
              log('labor_calculation_persist_failed', { error: sanitizeError(laborCalcUpdateError) });
            } else {
              conversation.intake_data = nextIntakeData;
              log('labor_calculation_persisted', { success: true, itemsCount: laborCalculation.items.length });
            }
          } catch (err) {
            log('labor_calculation_persist_failed', { error: sanitizeError(err) });
          }
        }

        if (laborResult && laborResult.handled && laborResult.reply) {
          try {
            const savedLaborMsg = await saveMessage(conversation.id, laborResult.reply, 'ai', 'text', '', '', outMeta());
            const laborWaMessageId = await sendWhatsAppMessage(from, laborResult.reply, waSendCredentials);
            if (savedLaborMsg && laborWaMessageId) {
              await supabase.from('messages').update({ wa_message_id: laborWaMessageId, status: 'sent' }).eq('id', savedLaborMsg.id);
            }
            log('labor_reply_sent', { phoneHash: hashPhone(from), replyLength: laborResult.reply?.length || 0, hasWaMessageId: !!laborWaMessageId });
            if (!laborWaMessageId) {
              log('labor_whatsapp_send_failed', { reason: 'no_wa_message_id' });
            }
            // Grava a impressão digital da estimativa enviada para impedir que a
            // mesma estimativa seja reenviada como resposta nova em outro turno.
            if (laborResult.flow === 'labor_settlement_estimate' && laborWaMessageId) {
              try {
                const fpData = { ...(conversation.intake_data || {}), laborEstimateFingerprint: laborIntegration.estimateFingerprint(laborResult.reply) };
                const { error: fpError } = await supabase
                  .from('conversations')
                  .update({ intake_data: fpData })
                  .eq('id', conversation.id);
                if (fpError) {
                  log('estimate_fingerprint_persist_failed', { error: sanitizeError(fpError) });
                } else {
                  conversation.intake_data = fpData;
                  log('response_fingerprint', { flow: laborResult.flow });
                }
              } catch (fpErr) {
                log('estimate_fingerprint_persist_failed', { error: sanitizeError(fpErr) });
              }
            }
            __stageMs.labor_ms = Date.now() - __tLabor;
            logPipelineTiming('labor');
            return res.status(200).json({ success: true, labor: true });
          } catch (err) {
            log('labor_reply_send_exception', { error: sanitizeError(err) });
          }
        } else if (laborResult && laborResult.handled) {
          log('labor_handled_without_reply', { flow: laborResult.flow || null });
        } else {
          log('labor_normal_flow_fallback');
        }
      }
      __stageMs.labor_ms = Date.now() - __tLabor;
      const __tBoleto = Date.now();

      // ================= BOLETO / CONFUSÃO NEVES COSTA =================
      // Prioridade sobre intake: se a mensagem é sobre boleto/cobrança/CNPJ/Neves Costa,
      // invalida contexto previdenciário ativo e responde diretamente.
      // Restrito a conversas sem fluxo rígido ativo de outra área: palavras como "cnpj" e
      // "boleto" podem aparecer legitimamente no meio de um caso cível/consumidor/família
      // (ex: informando o CNPJ da empresa ré). Nesses casos, não interromper o fluxo.
      const previousAreaBeforeBoleto = conversation.legal_area || null;
      const currentStepBeforeBoleto = parseInt(conversation.intake_data?.current_step ?? -1, 10);
      const hasActiveOtherAreaFlow = !!previousAreaBeforeBoleto && previousAreaBeforeBoleto !== 'previdenciario' && currentStepBeforeBoleto >= 0;
      const identityModuleEnabled = assistantProfile.featureIdentityNotice === true;
      const isIdentityConfusion = identityModuleEnabled && !hasActiveOtherAreaFlow && messageType === 'text' && isBoletoOrIdentityConfusion(textBody);
      const identityTriggered = isIdentityConfusion;
      // Agradecimento puro (sem gatilho institucional na mensagem): resposta
      // breve e calorosa — nunca entra no fluxo de identidade (que mandaria a
      // imagem ou repetiria o aviso para um simples "obrigado"). Só para
      // mensagens curtas: agradecimento embutido em texto maior vai ao Gemini.
      const isThanksOnly = messageType === 'text' && !hasActiveOtherAreaFlow &&
        !identityTriggered && textBody.trim().length <= 30 && detectThanks(textBody);
      // Desculpas curtas ("desculpa", "foi mal"): mesma resposta breve e
      // calorosa dos agradecimentos — nunca reabre o atendimento com
      // "em que posso ajudar?".
      const isApologyOnly = messageType === 'text' && !hasActiveOtherAreaFlow &&
        !identityTriggered && !isThanksOnly && textBody.trim().length <= 30 && detectApology(textBody);
      log('boleto_identity_state', { identityTriggered: !!identityTriggered, isThanks: !!isThanksOnly, currentArea: conversation.legal_area || 'none', skippedForActiveFlow: hasActiveOtherAreaFlow });
      if (identityTriggered) {
        log('boleto_handler_selected', { text: textBody.slice(0, 50) });
        // Invalida pergunta pendente do domínio anterior, mas mantém fatos históricos
        const resetIntake = {
          ...(conversation.intake_data || {}),
          current_step: -1,
          triage_step: -1,
          triage_completed: false,
          completed: false
        };
        if (conversation && supabase) {
          const { error: resetError } = await supabase
            .from('conversations')
            .update({ intake_data: resetIntake, legal_area: null })
            .eq('id', conversation.id);
          if (resetError) {
            log('topic_reset_failed', { error: sanitizeError(resetError), reason: 'boleto_domain_switch' });
          } else {
            conversation.intake_data = resetIntake;
            conversation.legal_area = null;
            log('domain_switch_detected', { previousArea: 'previdenciario', newDomain: 'boleto_identity' });
            log('previdenciario_handler_skipped', { reason: 'domain_switch' });
          }
        }
        // Respostas institucionais DIRETAS, SEM MULETAS e CURTAS
        const name = getClientGreeting(clientName);
        const asksOurCnpj = /\bcnpj\b/i.test(textBody) && /\b(qual|quais|vcs|vc|voces|voce|seu|sua|escritorio|neves|passa|manda|envia|enviar|tem|esse)\b/i.test(textBody);
        const providedThirdPartyCnpj = (/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/.test(textBody) || /(?<!\d)\d{14}(?!\d)/.test(textBody)) && !asksOurCnpj;
        const isAskingWhatToDo = /\b(o que (eu )?(fa[cç]o|fazer)|como (eu )?(fa[cç]o|resolvo|proceder)|e agora|o que devo fazer)\b/i.test(textBody);
        const isBankOrFinancing = /\b(bradesco|santander|itau|caixa|pan|bv|banco|financiamento|veiculo|carro|moto)\b/i.test(textBody);
        const isAskingAboutFirmName = isNevesCostaConfusion(textBody) && !providedThirdPartyCnpj && !asksOurCnpj;
        const identityClassification = { asksOurCnpj, providedThirdPartyCnpj, isAskingWhatToDo, isBankOrFinancing, isAskingAboutFirmName };

        if (!assistantProfile.legacyMatrix) {
          const genericReply = genericIdentityReply(name);
          const savedGenericIdentity = await saveMessage(conversation.id, genericReply, 'ai', 'text', '', '', outMeta());
          const genericIdentityWaId = await sendWhatsAppMessage(from, genericReply, waSendCredentials);
          if (savedGenericIdentity && genericIdentityWaId) {
            await supabase.from('messages').update({ wa_message_id: genericIdentityWaId, status: 'sent' }).eq('id', savedGenericIdentity.id);
          }
          log('response_sent', { handler: 'identity_generic', replyLength: genericReply.length });
          return res.status(200).json({ success: true, special: true });
        }

        // Aviso institucional: imagem enviada UMA vez por sessão ativa (últimas 4 horas)
        const sentNoticeImage = (activeMessages || []).some(m =>
          m.content_type === 'image' && /aviso/i.test(`${m.media_url || ''} ${m.text || ''}`)
        );
        const lastImageSentAt = conversation?.intake_data?.identity_image_sent_at;
        const imageSentRecently = lastImageSentAt && (Date.now() - new Date(lastImageSentAt).getTime() < 4 * 60 * 60 * 1000);
        const identityImageAlreadySent = sentNoticeImage || imageSentRecently;

        // CENÁRIO 1: A imagem ainda NÃO foi enviada recentemente nesta conversa
        // 1. Envia APENAS A IMAGEM (sem legenda/caption embaixo)
        // 2. Em seguida envia a mensagem contextualizando ("Conforme demonstrado no aviso acima...")
        if (!identityImageAlreadySent) {
          log('neves_costa_confusion_send_image', { phoneHash: hashPhone(from) });
          const protocol = req.headers['x-forwarded-proto'] || 'https';
          const defaultHost = req.headers.host || 'app.nevesecosta.com.br';
          const imageUrl = `${protocol}://${defaultHost}${assistantProfile.identityNoticeImagePath || '/Aviso.jpg'}`;
          await sendNevesCostaImage(from, conversation.id, imageUrl, outMeta(), waSendCredentials);

          const stampedIntake = {
            ...(conversation.intake_data || {}),
            identity_image_sent_at: new Date().toISOString(),
            identity_notice_sent_at: new Date().toISOString()
          };
          try {
            const { error: flagError } = await supabase
              .from('conversations')
              .update({ intake_data: stampedIntake })
              .eq('id', conversation.id);
            if (flagError) {
              log('identity_flag_persist_failed', { error: sanitizeError(flagError) });
            }
          } catch (flagErr) {
            log('identity_flag_persist_failed', { error: sanitizeError(flagErr) });
          }
          conversation.intake_data = stampedIntake;

          // Mensagem textual contextualizando logo após a imagem
          const contextualReply = legacyIdentityFirstReply(name, identityClassification);

          const savedContextMsg = await saveMessage(conversation.id, contextualReply, 'ai', 'text', '', '', outMeta());
          const contextWaId = await sendWhatsAppMessage(from, contextualReply, waSendCredentials);
          if (savedContextMsg && contextWaId) {
            await supabase.from('messages').update({ wa_message_id: contextWaId, status: 'sent' }).eq('id', savedContextMsg.id);
          }

          log('response_sent', { handler: 'identity_image_and_context', replyLength: contextualReply.length });
          __stageMs.boleto_ms = Date.now() - __tBoleto;
          logPipelineTiming('neves_costa_image_and_context');
          return res.status(200).json({ success: true, neves_costa: true });
        }

        // CENÁRIO 2: A imagem JÁ FOI ENVIADA nesta conversa
        // Resposta textual contextualizando com base na imagem já enviada ("Como enviado no aviso anterior...")
        const repeatReply = legacyIdentityRepeatReply(name, identityClassification);

        const savedMsg = await saveMessage(conversation.id, repeatReply, 'ai', 'text', '', '', outMeta());
        const waMessageId = await sendWhatsAppMessage(from, repeatReply, waSendCredentials);
        if (savedMsg && waMessageId) {
          await supabase.from('messages').update({ wa_message_id: waMessageId, status: 'sent' }).eq('id', savedMsg.id);
        }
        log('response_sent', { handler: 'identity_repeat', replyLength: repeatReply.length });
        __stageMs.boleto_ms = Date.now() - __tBoleto;
        logPipelineTiming('identity_repeat');
        return res.status(200).json({ success: true, special: true });
      }

      // Última resposta do assistente: usada para não repetir a mesma
      // despedida/oferta de ajuda em mensagens consecutivas.
      const lastAiText = (activeMessages || []).slice().reverse()
        .find(m => m.sender_type === 'bot' && typeof m.text === 'string' && m.text.trim())?.text || '';

      // Agradecimento/desculpa sem reincidência de identidade: resposta calorosa curta.
      if ((isThanksOnly || isApologyOnly) && conversation) {
        const thanksReply = isApologyOnly ? getApologyReply(lastAiText) : getThanksReply(lastAiText);
        const savedThanks = await saveMessage(conversation.id, thanksReply, 'ai', 'text', '', '', outMeta());
        const thanksWaId = await sendWhatsAppMessage(from, thanksReply, waSendCredentials);
        if (savedThanks && thanksWaId) {
          await supabase.from('messages').update({ wa_message_id: thanksWaId, status: 'sent' }).eq('id', savedThanks.id);
        }
        log('response_sent', { handler: isApologyOnly ? 'apology' : 'thanks', replyLength: thanksReply.length });
        __stageMs.boleto_ms = Date.now() - __tBoleto;
        logPipelineTiming('thanks');
        return res.status(200).json({ success: true, thanks: true });
      }
      __stageMs.boleto_ms = Date.now() - __tBoleto;
      const __tIntake = Date.now();

      // ================= COLETA GUIADA DE INFORMAÇÕES =================
      if (conversation && messageType === 'text') {
        const lastBotMessage = activeMessages.slice().reverse().find(m => m.sender_type === 'bot');
        const lastReply = lastBotMessage ? lastBotMessage.text : '';
        log('intake_handler_invoked', { currentArea: conversation.legal_area || 'none', hasLastReply: !!lastReply });
        const intakeResult = await handleIntake(conversation, textBody, log, lastReply);
        if (intakeResult && intakeResult.reply) {
          // Enviar próxima pergunta do intake
          const savedMsg = await saveMessage(conversation.id, intakeResult.reply, 'ai', 'text', '', '', outMeta());
          const waMessageId = await sendWhatsAppMessage(from, intakeResult.reply, waSendCredentials);
          // Atualizar mensagem com wa_message_id e status
          if (savedMsg && waMessageId) {
            await supabase.from('messages').update({ wa_message_id: waMessageId, status: 'sent' }).eq('id', savedMsg.id);
          }
          log('response_sent', { handler: intakeResult.handler || 'intake', handoff: !!intakeResult.handoff, replyLength: intakeResult.reply?.length || 0 });
          __stageMs.intake_ms = Date.now() - __tIntake;
          logPipelineTiming(intakeResult.handler || 'intake');
          return res.status(200).json({ success: true, intake: true });
        }
      }
      __stageMs.intake_ms = Date.now() - __tIntake;

      // Boleto / Neves Costa já processado acima com prioridade sobre intake.

      // ================= ANTI-RAJADA DE IMAGENS =================
      // O cliente costuma enviar vários prints em poucos segundos (ex.: prints
      // de uma conversa com a cobradora). TODAS as imagens já foram persistidas
      // acima (o advogado vê todas no painel do Chat); mas só a primeira da
      // rajada recebe resposta — as seguintes dentro de ~20s, sem pergunta nova
      // na legenda, são salvas silenciosamente para não repetir respostas.
      const IMAGE_BURST_WINDOW_MS = 20 * 1000;
      const imageHasQuestionCaption = messageType === 'image' && !!textBody &&
        (/\?/.test(textBody) || /^(quem|qual|quais|como|quando|onde|quanto|por\s*que|porque|o\s*que|oq|cad[eê]|e\s+a[íi]|e\s+isso|pode|consegue|voc[eê]s?|olha|veja)\b/i.test(textBody.trim()));
      if (messageType === 'image' && !imageHasQuestionCaption) {
        const nowMs = Date.now();
        const msgs = activeMessages || [];
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i];
          if (!m || m.sender_type !== 'bot') continue;
          const repliedAt = new Date(m.created_at).getTime();
          if (!Number.isFinite(repliedAt) || (nowMs - repliedAt) >= IMAGE_BURST_WINDOW_MS) break;
          const prev = msgs[i - 1];
          if (prev && prev.sender_type === 'client' && prev.content_type === 'image') {
            log('image_burst_reply_suppressed', { replyAgeMs: Math.max(0, nowMs - repliedAt) });
            return res.status(200).json({ success: true, image_burst_suppressed: true });
          }
          break;
        }
      }

      // Resposta da IA para mídia
      let promptForAI = aiPromptText;

      // Links enviados como texto: enriquece o contexto da IA. Para provedores
      // de vídeo conhecidos (allowlist) busca título/canal via oEmbed; para os
      // demais informa o domínio classificado — sem fetch de URL arbitrária.
      if (messageType === 'text') {
        try {
          const linkBlock = await buildLinkContextBlock(textBody);
          if (linkBlock) promptForAI = `${promptForAI}\n\n${linkBlock}`;
        } catch (linkErr) {
          log('link_context_error', { error: linkErr?.message });
        }
      }

      let isMediaAudio = messageType === 'audio' || messageType === 'video';
      const isPlaceholderCaption = !textBody ||
        textBody === '[Áudio enviado]' ||
        textBody === '[Vídeo enviado]' ||
        textBody.startsWith('Documento:') ||
        textBody.startsWith('[Mensagem do tipo:');
      
      if (messageType !== 'text') {
        if (messageType === 'image' && !visionMedia) {
          // Sem mídia processada: o fallback é determinístico, sem pedir para "contar por texto"
          promptForAI = 'Não foi possível processar a imagem recebida.';
        } else if (messageType === 'image' && visionMedia) {
          // Imagem legível (foto/print): o Gemini vê o conteúdo real e decide
          // pelo contexto — prova de cliente buscando defesa contra terceiros
          // NÃO é confusão de identidade e jamais gera rejeição.
          const imgCaption = textBody ? ` Legenda do cliente: "${textBody}".` : '';
          const imageDefenseRule = assistantProfile.legacyMatrix
            ? ' Se a imagem for print, documento ou conversa de cobrança, juros, contrato, consórcio ou busca e apreensão de TERCEIROS (banco, financeira, empresa de cobrança como Paschoalotto) enviada para o escritório analisar ou como prova do problema que o cliente quer resolver conosco: trate como CLIENTE REAL buscando defesa jurídica. Confirme o recebimento e resuma em uma ou duas frases o essencial (ex.: cobrança da empresa X, aviso de busca e apreensão), perguntando só o que faltar (ex.: contrato ou número do processo/mandado). NUNCA diga "não temos relação com a empresa", "não intermediamos acordos de terceiros" nem mande "tratar diretamente com a cobradora" nesse cenário. Só use o aviso de falta de vínculo quando a cobrança/boleto for atribuída a "Neves Costa" (sem "&") como se fosse do nosso escritório.'
            : ' Se a imagem for print, documento ou conversa de cobrança, juros, contrato ou consórcio de terceiros enviada para análise jurídica ou como prova: trate como cliente real buscando ajuda — confirme o recebimento, resuma o essencial e pergunte só o que faltar, sem mandar o cliente "tratar diretamente com a empresa". Só esclareça ausência de vínculo quando a cobrança for atribuída a este escritório.';
          promptForAI = `O cliente enviou uma imagem (foto, print ou documento).${imgCaption} Analise o conteúdo visual real e responda em uma ou duas frases o que ela mostra, sem inventar dados.${imageDefenseRule}`;
        } else if (messageType === 'document' && visionMedia) {
          // Documento legível (PDF/imagem): o Gemini lê o conteúdo real.
          const docName = documentFilename ? ` chamado "${documentFilename}"` : '';
          const docCaption = documentCaption ? ` Legenda do cliente: "${documentCaption}".` : '';
          const thirdPartyDocumentRule = assistantProfile.legacyMatrix
            ? ' Se o documento for cobrança, contrato ou print de TERCEIROS (banco, financeira, consórcio, empresa de cobrança) enviado para o escritório analisar ou defender o cliente: trate como CLIENTE REAL buscando defesa — confirme o recebimento, resuma o essencial e pergunte só o que faltar (contrato, número do processo/mandado); NUNCA diga "não temos relação com a empresa" nem mande "tratar diretamente com eles" nesse cenário. Só esclareça que não temos relação com a empresa "Neves Costa" (sem "&") quando o documento ATRIBUIR a cobrança/boleto a esse nome como se fosse do nosso escritório.'
            : ' Se o documento indicar terceiros, descreva apenas o conteúdo lido e não afirme vínculo sem evidência; se o cliente o enviou para análise jurídica, trate como cliente real buscando ajuda, sem mandar "tratar diretamente com a empresa". Só esclareça ausência de vínculo quando a cobrança for atribuída a este escritório.';
          promptForAI = `O cliente enviou um documento${docName}.${docCaption} Analise o conteúdo do documento anexado e responda em uma ou duas frases o que ele é e quem aparece como emissor, beneficiário ou responsável, sem inventar dados.${thirdPartyDocumentRule}`;
        } else if (isMediaAudio) {
          // Se for áudio/vídeo, tenta transcrever de forma assíncrona (sem bloquear resposta)
          if (publicUrl) {
            // Inicia transcrição em background (não aguarda). O deadline faz o
            // timeout do envio à Meta respeitar o tempo RESTANTE da invocação,
            // reservando margem para gravar 'unconfirmed' e fechar o áudio.
            const sendDeadline = __invocationStart + invocationBudgetMs() - sendReserveMs();
            // waitUntil registra a promise no runtime da Vercel: a invocação
            // permanece viva até resolver, em vez de depender de fire-and-forget.
            waitUntil(transcribeAudioAsync(conversation.id, publicUrl, messageType, inboundMessageId, sendDeadline).catch(err => {
              console.error('[WEBHOOK] Erro ao transcrever áudio em background:', err.message);
            }));
          }
          promptForAI = `Cliente enviou um ${messageType}. Diga: "Recebido! Estou analisando o áudio agora..." NUNCA mencione equipe, advogado ou retorno.`;
        } else if (messageType !== 'image' && textBody && !textBody.includes('processando transcrição') && !isPlaceholderCaption) {
          promptForAI = `O cliente enviou ${messageType} com a seguinte legenda/descrição: ${textBody}. Responda apenas sobre essa legenda, sem descrever ou inventar o conteúdo do arquivo.`;
        } else if (messageType === 'document') {
          promptForAI = `O cliente enviou um documento, mas não foi possível ler o conteúdo. Responda em uma frase breve e natural que recebeu o arquivo mas não conseguiu abri-lo, e peça uma descrição rápida do que é. NUNCA mencione equipe, advogado ou retorno.`;
        }
      }

      // Carregar memória do cliente para contexto
      const __tGemini = Date.now();
      const clientMemory = await loadClientMemory(conversation.id, from, tenantContext.officeId);
      const clientMemoryText = formatClientMemory(clientMemory);

      // Chamar Gemini com await (timeout de 15s)
      log('gemini_called', { hasHistory: !!conversationHistory, hasMemory: !!clientMemoryText });
      let aiReply;
      if (messageType === 'image' && !visionMedia) {
        aiReply = 'Não consegui baixar a imagem. Consegue descrever rapidamente o que aparece nela?';
        log('vision_failure_reason', { reason: 'vision_media_unavailable' });
      } else {
        try {
          aiReply = await askGemini(promptForAI, conversationHistory, conversation, log, visionMedia, clientMemoryText, tenantContext.officeId, assistantProfile);
          if (visionMedia) {
            log('vision_response_generated', { responseLength: aiReply?.length || 0 });
          }
          aiReply = correctCommonMistakes(promptForAI, aiReply, assistantProfile, lastAiText);
          aiReply = stripRepeatedClosing(aiReply, lastAiText);
        } catch (visionError) {
          if (messageType === 'image') {
            const statusMatch = /Gemini:?\s*(\d{3})/.exec(visionError?.message || '');
            const geminiStatus = statusMatch ? Number(statusMatch[1]) : null;
            const reason = geminiStatus === 429
              ? 'gemini_quota_or_rate_limit'
              : (geminiStatus >= 400 && geminiStatus < 500)
                ? 'gemini_request_rejected'
                : geminiStatus
                  ? 'gemini_server_error'
                  : 'gemini_api_error';
            log('vision_failure_reason', { reason, geminiStatus, detail: sanitizeError(visionError) });
            aiReply = 'Recebi a sua imagem! No momento não consegui ler o conteúdo — consegue descrever em poucas palavras o que aparece nela?';
          } else {
            throw visionError;
          }
        }
      }

      // Persistir fatos e última pergunta para o próximo turno, mantendo
      // o controle de repetição de forma sanitizada.
      if (conversation) {
        conversation.intake_data = conversation.intake_data || {};
        const q = getLastQuestionFromReply(aiReply);
        if (q) {
          conversation.intake_data.lastQuestion = { text: q.text, fingerprint: q.fingerprint };
          log('last_question_persisted', { fingerprint: q.fingerprint });
        } else {
          conversation.intake_data.lastQuestion = null;
        }
      }

      // Aviso LGPD controlado pelo código: exibido uma única vez, na primeira
      // interação (quando não consta no histórico nem foi registrado), junto com
      // a resposta ao assunto da mensagem. Se o próprio Gemini já incluiu o aviso,
      // não duplica. Recusa registrada impede reenvio. Se o consentimento já estiver
      // ativo no perfil/sistema, JAMAIS reenvia o aviso.
      const hasActiveConsent = await hasClientActiveLgpdConsent(conversation, from, tenantContext.officeId);
      const lgpdAlreadySent = !!conversation?.intake_data?.consent_request_sent_at ||
        (activeMessages || []).some(m => m.sender_type === 'bot' && typeof m.text === 'string' && m.text.includes('politica-de-privacidade'));
      const consentDeclined = conversation?.intake_data?.consent_request_status === 'declined';

      if (hasActiveConsent) {
        // Assegura que o intake_data local e no banco reflita que o consentimento está ativo
        if (conversation && conversation.intake_data?.consent_request_status !== 'granted') {
          const updatedIntake = {
            ...(conversation.intake_data || {}),
            consent_request_status: 'granted',
            consent: true,
            consent_request_sent_at: conversation.intake_data?.consent_request_sent_at || new Date().toISOString()
          };
          conversation.intake_data = updatedIntake;
          if (supabase) {
            await supabase
              .from('conversations')
              .update({ intake_data: updatedIntake })
              .eq('id', conversation.id)
              .catch(() => {});
          }
        }
      } else if (conversation && !lgpdAlreadySent && !consentDeclined && !String(aiReply || '').includes('politica-de-privacidade')) {
        const dedupedReply = stripWelcomeFromReply(aiReply, assistantProfile) || 'Como posso ajudar você hoje?';
        aiReply = `${assistantProfile.lgpdNoticeText}\n\n${dedupedReply}`;
        const lgpdIntakeData = { ...(conversation.intake_data || {}), consent_request_sent_at: new Date().toISOString() };
        const { error: lgpdError } = await supabase
          .from('conversations')
          .update({ intake_data: lgpdIntakeData })
          .eq('id', conversation.id);
        if (lgpdError) {
          log('lgpd_notice_persist_failed', { error: sanitizeError(lgpdError) });
        } else {
          conversation.intake_data = lgpdIntakeData;
          log('lgpd_notice_sent');
        }
      }

      log('ai_reply_generated', { length: aiReply?.length || 0 });
      __stageMs.gemini_ms = Date.now() - __tGemini;

      // Detectar se precisa de atendimento humano (somente pedido explícito)
      const needsHuman = detectNeedsHuman(textBody);
      if (needsHuman) {
        log('handoff_reason', { source: 'detectNeedsHuman' });
      }

      // Salvar resposta da IA
      let savedAiMsg = null;
      if (conversation) {
        savedAiMsg = await saveMessage(conversation.id, aiReply, 'ai', 'text', '', '', outMeta());
      }

      // Enviar resposta via WhatsApp ANTES de travar o canal para humano/notificar admin
      const aiWaMessageId = await sendWhatsAppMessage(from, aiReply, waSendCredentials);
      // Atualizar mensagem com wa_message_id e status
      if (savedAiMsg && aiWaMessageId) {
        await supabase.from('messages').update({ wa_message_id: aiWaMessageId, status: 'sent' }).eq('id', savedAiMsg.id);
      }
      log('response_sent', { handler: 'gemini', replyLength: aiReply?.length || 0 });
      logPipelineTiming('gemini');

      // Só depois do envio confirmado: notificar admin. NÃO marca mode='human'
      // aqui — um handoff automático não deve silenciar mensagens posteriores
      // sem confirmação de que um humano assumiu a conversa.
      if (needsHuman && conversation?.id) {
        await notifyAdminHandoff({ clientName, from, textBody, log, officeId: tenantContext.officeId });
      }
      
      // Retorna sucesso após processar tudo
      res.status(200).json({ success: true });
      return;
    } finally {
      if (conversation?.id) {
        try {
          conversation.intake_data = conversation.intake_data || {};
          conversation.intake_data.messageSequence = seqCounter;
          conversation.intake_data.lastProcessedAt = new Date().toISOString();
          await supabase.from('conversations').update({ intake_data: conversation.intake_data }).eq('id', conversation.id);
        } catch (persistErr) {
          log('conversation_state_persist_failed', { error: sanitizeError(persistErr) });
        }
      }
    }
  });
    return;
  } catch (error) {
      log.error('handler_exception', { error: sanitizeError(error), stack: error.stack });
      res.status(200).json({ success: false, error: error.message });
    }
  }
}

// Função para gerenciar coleta guiada de informações (intake) com triagem estruturada
// Mantém apenas a etiqueta legal_area como CONTEXTO para o Gemini.
// A conversa é conduzida pelo Gemini: esta função NÃO gera perguntas fixas,
// NÃO grava a mensagem em campos de formulário e NÃO emite resumo automático.
async function handleIntake(conversation, clientMessage, log = () => {}, lastReply = '') {
  const currentArea = conversation.legal_area;
  const detectedArea = detectArea(clientMessage);

  log('current_message_domain', { detectedArea: detectedArea || 'none', previousArea: currentArea || 'none' });

  // Mudança clara de assunto: atualiza apenas a etiqueta de área.
  // Histórico, intake_data e answers/fatos já coletados permanecem intactos.
  if (currentArea && detectedArea && detectedArea !== currentArea && !looksLikeAnswer(clientMessage) && hasStrongAreaSignal(detectedArea, clientMessage)) {
    log('domain_switch_detected', { previousArea: currentArea, newArea: detectedArea });
    if (conversation && supabase) {
      const { error: switchError } = await supabase
        .from('conversations')
        .update({ legal_area: detectedArea })
        .eq('id', conversation.id);
      if (switchError) {
        log('topic_reset_failed', { error: sanitizeError(switchError), reason: 'domain_switch' });
      } else {
        conversation.legal_area = detectedArea;
      }
    }
    return null;
  }

  // Primeira detecção de área: grava apenas a etiqueta (usada pelo Gemini como
  // contexto, não como ordem) e segue sem gerar perguntas de formulário.
  if (!currentArea && detectedArea) {
    if (conversation && supabase) {
      const { error } = await supabase
        .from('conversations')
        .update({ legal_area: detectedArea, funnel_stage: 'intake', case_type: clientMessage })
        .eq('id', conversation.id);
      if (!error) {
        conversation.legal_area = detectedArea;
      } else {
        log('area_label_persist_failed', { error: sanitizeError(error) });
      }
    }
    return null;
  }

  return null;
}

// Função para buscar ou criar conversa
async function getOrCreateConversation(phoneNumber, clientName, officeId = getDefaultOfficeId()) {
  if (!supabase) {
    console.warn('[SUPABASE] Cliente não configurado');
    return null;
  }

  const normalizedPhone = normalizePhoneForMatch(phoneNumber);
  const STALE_MS = 4 * 60 * 60 * 1000;

  const findLatestConversation = async () => {
    const { data, error } = await supabase
      .from('conversations')
      .select('*')
      .eq('client_phone_normalized', normalizedPhone)
      .eq('office_id', officeId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .single();
    if (error) console.error('[SUPABASE] Erro ao buscar conversa:', sanitizeError(error));
    return data || null;
  };

  try {
    const existing = await findLatestConversation();

    if (existing) {
      const lastActivity = new Date(existing.updated_at || existing.created_at || 0).getTime();
      const isStale = Number.isFinite(lastActivity) && (Date.now() - lastActivity) > STALE_MS;
      if (isStale) {
        const prevIntake = (existing.intake_data && typeof existing.intake_data === 'object') ? existing.intake_data : {};
        const hasActiveConsent = await hasClientActiveLgpdConsent(existing, phoneNumber, officeId);

        const resetIntake = {
          reset_at: new Date().toISOString()
        };

        if (hasActiveConsent) {
          resetIntake.consent_request_status = 'granted';
          resetIntake.consent = true;
          resetIntake.consent_request_sent_at = prevIntake.consent_request_sent_at || new Date().toISOString();
          if (prevIntake.consent_log) resetIntake.consent_log = prevIntake.consent_log;
        } else {
          if (prevIntake.consent_request_status) resetIntake.consent_request_status = prevIntake.consent_request_status;
          else resetIntake.consent_request_status = 'pending';

          if (prevIntake.consent_request_sent_at) resetIntake.consent_request_sent_at = prevIntake.consent_request_sent_at;
          if (prevIntake.consent !== undefined) resetIntake.consent = prevIntake.consent;
          if (prevIntake.consent_log) resetIntake.consent_log = prevIntake.consent_log;
        }

        const { data: reset, error: resetError } = await supabase
          .from('conversations')
          .update({
            intake_data: resetIntake,
            legal_area: null,
            case_type: null,
            status: 'open'
          })
          .eq('id', existing.id)
          .select()
          .single();
        if (!resetError && reset) {
          console.log(`[SUPABASE] Conversa reativada após ${Math.round((Date.now() - lastActivity) / 3600000)}h: ${reset.id}`);
          return reset;
        }
      }
      console.log(`[SUPABASE] Conversa encontrada: ${existing.id}`);
      return existing;
    }

    // Cria nova conversa
    // Verifica se titular do telefone já possui consentimento ativo em conversas anteriores
    let initialConsentStatus = 'pending';
    let initialConsentSentAt = null;
    let initialConsentValue = undefined;

    try {
      const priorConsentActive = await hasClientActiveLgpdConsent(null, phoneNumber, officeId);
      if (priorConsentActive) {
        initialConsentStatus = 'granted';
        initialConsentValue = true;
        initialConsentSentAt = new Date().toISOString();
      }
    } catch (_) {}

    const initialIntake = {
      consent_request_status: initialConsentStatus,
      consent_request_sent_at: initialConsentSentAt
    };
    if (initialConsentValue !== undefined) {
      initialIntake.consent = initialConsentValue;
      initialIntake.consent_inherited = true;
    }

    const conversationInsert = {
      client_phone: phoneNumber,
      client_phone_normalized: normalizedPhone,
      client_name: clientName || 'Cliente',
      status: 'open',
      mode: 'bot',
      office_id: officeId,
      intake_data: initialIntake
    };

    let { data: newConv, error: createError } = await supabase
      .from('conversations')
      .insert(conversationInsert)
      .select()
      .single();

    // Fallback: migration 064 ainda nao aplicada (coluna office_id ausente)
    if (createError && createError.message && createError.message.includes('office_id') && officeId === getDefaultOfficeId()) {
      const legacyInsert = { ...conversationInsert };
      delete legacyInsert.office_id;
      const { data: fallbackConv, error: fallbackError } = await supabase
        .from('conversations')
        .insert(legacyInsert)
        .select()
        .single();

      newConv = fallbackConv;
      createError = fallbackError;
    }

    if (createError) throw createError;
    console.log(`[SUPABASE] Nova conversa criada: ${newConv.id}`);
    return newConv;
  } catch (error) {
    // Se ocorrer conflito de telefone único, reutiliza a existente
    if (error.code === '23505') {
      const existing = await findLatestConversation();
      if (existing) {
        console.log(`[SUPABASE] Conversa encontrada após conflito: ${existing.id}`);
        return existing;
      }
    }

    console.error('[SUPABASE] Erro ao buscar/criar conversa:', sanitizeError(error));
    return null;
  }
}

// Função para salvar mensagem
async function saveMessage(conversationId, text, sender, messageType = 'text', mediaUrl = '', mediaSummary = '', extraData = {}, waMessageId = null) {
  if (!supabase || !conversationId) {
    console.warn('[SUPABASE] Cliente não configurado ou conversa inválida');
    return null;
  }

  try {
    // Mapeia sender para sender_type e direction
    const senderType = sender === 'client' ? 'client' : 'bot';
    const direction = sender === 'client' ? 'inbound' : 'outbound';
    
    const insertData = {
      conversation_id: conversationId,
      text,
      sender_type: senderType,
      direction: direction,
      content_type: messageType,
      wa_message_id: waMessageId || undefined
    };

    if (extraData.status) {
      insertData.status = extraData.status;
    } else if (waMessageId && direction === 'outbound') {
      insertData.status = 'sent';
    }

    if (mediaUrl) insertData.media_url = mediaUrl;
    if (mediaSummary) insertData.media_summary = mediaSummary;
    if (extraData.media_type) insertData.media_type = extraData.media_type;
    if (extraData.media_status) insertData.media_status = extraData.media_status;
    if (extraData.media_transcript) insertData.media_transcript = extraData.media_transcript;
    if (extraData.internal_note) insertData.internal_note = extraData.internal_note;
    if (extraData.created_at) insertData.created_at = extraData.created_at;

    const { data, error } = await supabase
      .from('messages')
      .insert(insertData)
      .select()
      .single();

    // Fallback: se a tabela ainda nao tem as colunas novas (migration nao aplicada), tenta salvar sem elas
    if (error) {
      const isColumnError = error.message && (
        error.message.includes('media_status') ||
        error.message.includes('media_transcript') ||
        error.message.includes('column')
      );

      if (isColumnError) {
        console.warn('[SUPABASE] Colunas de mídia não encontradas, salvando sem elas. Aplique a migration 020_add_media_transcript.sql:', error.message);
        const minimalInsertData = {
          conversation_id: conversationId,
          text,
          sender_type: senderType,
          direction: direction,
          content_type: messageType
        };
        if (mediaUrl) minimalInsertData.media_url = mediaUrl;
        if (mediaSummary) minimalInsertData.media_summary = mediaSummary;
        if (extraData.media_type) minimalInsertData.media_type = extraData.media_type;

        const { data: fallbackData, error: fallbackError } = await supabase
          .from('messages')
          .insert(minimalInsertData)
          .select()
          .single();

        if (fallbackError) throw fallbackError;
        console.log(`[SUPABASE] Mensagem salva (fallback): ${fallbackData.id}`);

        if (minimalInsertData.direction === 'inbound') {
          await supabase.rpc('log_audit', {
            p_user_id: null,
            p_entity_type: 'whatsapp_message',
            p_entity_id: fallbackData.id,
            p_action: 'receive_message',
            p_old_value: null,
            p_new_value: 'received',
            p_details: JSON.stringify({ conversationId, contentType: messageType })
          });
        }

        return fallbackData;
      }

      throw error;
    }

    console.log(JSON.stringify({
      ts: new Date().toISOString(),
      source: 'webhook',
      event: 'message_persisted',
      conversation_id_hash: hashIdentifier(conversationId),
      message_id_hash: hashIdentifier(data.id),
      wa_message_id_hash: hashIdentifier(waMessageId),
      direction,
      sender_type: senderType,
      message_type: messageType,
      media_type: insertData.media_type || null,
      text_present: !!text,
      media_url_present: !!mediaUrl,
      saved_at: new Date().toISOString()
    }));

    if (insertData.direction === 'inbound') {
      await supabase.rpc('log_audit', {
        p_user_id: null,
        p_entity_type: 'whatsapp_message',
        p_entity_id: data.id,
        p_action: 'receive_message',
        p_old_value: null,
        p_new_value: 'received',
        p_details: JSON.stringify({ conversationId, contentType: messageType })
      });
    }

    return data;
  } catch (error) {
    console.error('[SUPABASE] Erro ao salvar mensagem:', sanitizeError(error));
    return null;
  }
}

function normalizeForCheck(text) {
  return (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function looksLikeAnswer(text) {
  if (!text || typeof text !== 'string') return false;
  const n = normalizeForCheck(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  // Resposta a pergunta pendente: contém número, sim/não, afirmativa direta ou tempo/dado aproximado.
  if (/\b\d+\b/.test(n)) return true;
  if (/\b(sim|nao|não|claro|certo|isso|exato|exatamente|aproximadamente|ja|já|ainda nao|ainda não|não sei|nao sei|uns? \d+|metade|metade de)\b/.test(n)) return true;
  if (n.length <= 25 && /\b(ok|entendi|obrigado|obrigada|beleza|blz|fechado| combinado)\b/.test(n)) return true;
  return false;
}

// Sinal forte de mudança de assunto: evita trocar de área por substring/palavra
// isolada mencionada incidentalmente dentro de uma resposta. Forte quando há
// comando explícito de novo tema, >=2 palavras-chave da área detectada, keyword
// multi-palavra, ou a mensagem é uma pergunta sobre o novo tema.
const TOPIC_CHANGE_RE = /\b(quero falar|queria falar|quero tratar|vamos falar|falar sobre|falar de|outro assunto|outra duvida|mudando de assunto|trocando de assunto|agora (e|eh) sobre|tambem (tenho|queria|quero)|e sobre|e quanto a|aproveitando)\b/;

function hasStrongAreaSignal(area, message) {
  if (!area || !message) return false;
  const n = normalizeForCheck(message);
  if (!n) return false;
  if (TOPIC_CHANGE_RE.test(n)) return true;
  const flow = getFlow(area);
  const keywords = (flow && flow.triggerKeywords) || [];
  let hits = 0;
  let multiWordHit = false;
  for (const k of keywords) {
    const nk = normalizeForCheck(k);
    if (nk && n.includes(nk)) {
      hits++;
      if (nk.includes(' ')) multiWordHit = true;
    }
  }
  if (hits >= 2 || multiWordHit) return true;
  if (hits >= 1 && n.includes('?')) return true;
  // Verbo de intenção na 1ª pessoa + keyword da área = o novo tema é o assunto
  // da mensagem ("quero me divorciar", "preciso falar de aposentadoria"), não
  // uma menção incidental ("a empresa é ligada ao INSS").
  if (hits >= 1 && /\b(quero|queria|preciso|gostaria|tenho|estou|vim|sofri|recebi|vou|posso)\b/.test(n)) return true;
  return false;
}

const POSITIVE_EMOJIS = [
  '👍','👌','🤝','👏','🙌','👐','☺','😊','🙂','😉','😄','😁','✅','🙏','💙','💖','❤','🤗','🥰','😍','🥳','😎','✌️','🫶','🤙'
];

function isConfirmationMessage(text) {
  if (!text || !text.trim()) return false;
  const trimmed = text.trim();
  const affirmatives = ['ok','sim','entendi','obrigado','obrigada','certo','combinado','fechado','blz','beleza','perfeito','ótimo','otimo','show','valeu'];
  const plain = normalizeForCheck(trimmed).replace(/[^a-z0-9\s]/g, '').trim();
  if (affirmatives.includes(plain)) return true;
  const hasPositive = POSITIVE_EMOJIS.some(e => trimmed.includes(e));
  if (hasPositive && trimmed.length <= 25) return true;
  return false;
}

const CANCEL_EXACT = new Set([
  'cancelar', 'cancela', 'cancele', 'sair', 'parar', 'pare', 'para', 'stop',
  'desistir', 'desisto', 'deixa', 'deixe', 'esquece', 'esqueça', 'esqueca',
  'nao quero mais', 'não quero mais', 'chega', 'ja deu', 'já deu', 'desliga', 'desligar'
]);

const PRIVACY_INTENT = [
  'nao aceito', 'não aceito', 'nao concordo', 'não concordo',
  'nao quero continuar', 'não quero continuar',
  'recuso', 'recusar', 'nao autorizo', 'não autorizo',
  'revogar', 'revogacao', 'revogação', 'revogo', 'revogue', 'quero revogar',
  'excluir', 'exclusao', 'exclusão', 'exclua', 'excluo', 'quero excluir',
  'apagar', 'apague', 'apago', 'apagamento',
  'deletar', 'delete', 'deleto',
  'quero apagar', 'quero deletar', 'direito de esquecimento',
  'oposicao', 'oposição', 'meu direito de opor',
  'retirar meu consentimento', 'retirar o consentimento', 'retirar consentimento',
  'retire meu consentimento', 'retire o consentimento', 'retire consentimento',
  'retiro meu consentimento', 'retiro o consentimento', 'retiro consentimento',
  'retirada do consentimento', 'retirada de consentimento',
  'tirar meu consentimento', 'tirar o consentimento', 'tirar consentimento',
  'cancelar meu consentimento', 'cancelar o consentimento', 'cancelar consentimento',
  'cancelo meu consentimento', 'cancelo o consentimento', 'cancelo consentimento'
];

function detectEscapeIntent(text) {
  if (!text || typeof text !== 'string') return null;
  const normalized = normalizeForCheck(text).replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (CANCEL_EXACT.has(normalized)) return 'cancel';
  const lower = normalized;
  if (EXPRESS_HUMAN_KEYWORDS.some(k => lower.includes(k))) return 'human';
  return null;
}

function isPrivacyIntent(text) {
  if (!text) return false;
  const normalized = normalizeForCheck(text).replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  return PRIVACY_INTENT.some(k => normalized.includes(k));
}

async function handlePrivacyRequest(conversation, textBody, from, req, extraData = {}, privacyReply = PRIVACY_REPLY, waCredentials = {}) {
  if (!conversation?.intake_data || !isPrivacyIntent(textBody)) {
    return { handled: false };
  }

  const now = new Date().toISOString();
  const nextIntake = { ...(conversation.intake_data || {}) };

  // Registra o pedido de privacidade, mas evita duplicar log se já estiver declinado.
  if (conversation.intake_data.consent_request_status !== 'declined') {
    try {
      await supabase.from('consent_logs').insert({
        conversation_id: conversation.id,
        consent_type: 'data_processing',
        value: false,
        ip_address: (req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || null,
        user_agent: req?.headers?.['user-agent'] || null,
        created_at: now
      });
    } catch (err) {
      console.error('[PRIVACY] Erro ao registrar pedido:', sanitizeError(err));
    }
  }

  nextIntake.consent_request_status = 'declined';
  nextIntake.consent = false;
  nextIntake.privacy_request_at = now;
  nextIntake.consent_log = { type: 'data_processing', value: false, at: now };

  try {
    await supabase.from('conversations').update({ intake_data: nextIntake }).eq('id', conversation.id);
    conversation.intake_data = nextIntake;
  } catch (err) {
    console.error('[PRIVACY] Erro ao atualizar conversa:', sanitizeError(err));
  }

  const saved = await saveMessage(conversation.id, privacyReply, 'ai', 'text', '', '', extraData);
  const waId = await sendWhatsAppMessage(from, privacyReply, waCredentials);
  if (saved && waId) {
    await supabase.from('messages').update({ wa_message_id: waId, status: 'sent' }).eq('id', saved.id);
  }

  return { handled: true, declined: true };
}

async function hasClientActiveLgpdConsent(conversation, phoneNumber, officeId = null) {
  const tenantOfficeId = officeId || conversation?.office_id || getDefaultOfficeId();
  const intake = conversation?.intake_data || {};
  if (intake.consent === true || intake.consent_request_status === 'granted') {
    return true;
  }
  if (intake.consent_request_status === 'declined' || intake.consent === false) {
    return false;
  }

  if (!supabase) return false;

  try {
    // 1. Checar consent_logs da conversa atual
    if (conversation?.id) {
      const { data: convLogs, error: convLogsErr } = await supabase
        .from('consent_logs')
        .select('value, created_at')
        .eq('conversation_id', conversation.id)
        .order('created_at', { ascending: false })
        .limit(1);

      if (!convLogsErr && Array.isArray(convLogs) && convLogs.length > 0) {
        if (convLogs[0].value === true) return true;
        if (convLogs[0].value === false) return false;
      }
    }

    // 2. Checar por telefone do cliente (outras conversas ou histórico do mesmo titular)
    const phone = phoneNumber || conversation?.client_phone || conversation?.client_phone_normalized;
    const normalized = phone ? normalizePhoneForMatch(phone) : null;
    if (normalized) {
      const { data: convs, error: convsErr } = await supabase
        .from('conversations')
        .select('id, intake_data')
        .eq('client_phone_normalized', normalized)
        .eq('office_id', tenantOfficeId)
        .order('updated_at', { ascending: false })
        .limit(10);

      if (!convsErr && Array.isArray(convs) && convs.length > 0) {
        for (const c of convs) {
          if (c.intake_data?.consent === true || c.intake_data?.consent_request_status === 'granted') {
            return true;
          }
        }

        const ids = convs.map(c => c.id).filter(Boolean);
        if (ids.length > 0) {
          const { data: phoneLogs, error: phoneLogsErr } = await supabase
            .from('consent_logs')
            .select('value, created_at')
            .in('conversation_id', ids)
            .order('created_at', { ascending: false })
            .limit(1);

          if (!phoneLogsErr && Array.isArray(phoneLogs) && phoneLogs.length > 0) {
            if (phoneLogs[0].value === true) return true;
          }
        }
      }
    }
  } catch (err) {
    console.warn('[LGPD] Erro ao verificar consentimento ativo do cliente:', sanitizeError(err));
  }

  return false;
}

async function handleConsent(conversation, textBody, from, req, extraData = {}, privacyReply = PRIVACY_REPLY, waCredentials = {}) {
  if (!conversation?.intake_data) {
    return { handled: false };
  }

  const { consent_request_status: status, consent_request_sent_at: noticeAt } = conversation.intake_data;

  // Já aceito, recusado ou encerrado: não reprocessa.
  if (status && status !== 'pending') {
    return { handled: false };
  }

  const now = new Date().toISOString();
  const nextIntake = { ...(conversation.intake_data || {}) };

  // Recusa, revogação, exclusão ou oposição: aciona o fluxo de privacidade, mesmo no primeiro contato.
  if (isPrivacyIntent(textBody)) {
    const value = false;
    try {
      await supabase.from('consent_logs').insert({
        conversation_id: conversation.id,
        consent_type: 'data_processing',
        value,
        ip_address: (req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || null,
        user_agent: req?.headers?.['user-agent'] || null,
        created_at: now
      });
    } catch (err) {
      console.error('[CONSENT] Erro ao registrar recusa:', sanitizeError(err));
    }

    nextIntake.consent_request_status = 'declined';
    nextIntake.consent = value;
    nextIntake.consent_log = { type: 'data_processing', value, at: now };

    try {
      await supabase.from('conversations').update({ intake_data: nextIntake }).eq('id', conversation.id);
      conversation.intake_data = nextIntake;
    } catch (err) {
      console.error('[CONSENT] Erro ao atualizar conversa:', sanitizeError(err));
    }

    const saved = await saveMessage(conversation.id, privacyReply, 'ai', 'text', '', '', extraData);
    const waId = await sendWhatsAppMessage(from, privacyReply, waCredentials);
    if (saved && waId) {
      await supabase.from('messages').update({ wa_message_id: waId, status: 'sent' }).eq('id', saved.id);
    }
    return { handled: true, declined: true };
  }

  // Só registra aceite tácito depois que o aviso LGPD já foi enviado.
  // Não responde automaticamente; a conversa continua normalmente.
  if (noticeAt) {
    const value = true;
    try {
      await supabase.from('consent_logs').insert({
        conversation_id: conversation.id,
        consent_type: 'data_processing',
        value,
        ip_address: (req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || null,
        user_agent: req?.headers?.['user-agent'] || null,
        created_at: now
      });
    } catch (err) {
      console.error('[CONSENT] Erro ao registrar aceite:', sanitizeError(err));
    }

    nextIntake.consent_request_status = 'granted';
    nextIntake.consent = value;
    nextIntake.consent_log = { type: 'data_processing', value, at: now };

    try {
      await supabase.from('conversations').update({ intake_data: nextIntake }).eq('id', conversation.id);
      conversation.intake_data = nextIntake;
    } catch (err) {
      console.error('[CONSENT] Erro ao atualizar conversa:', sanitizeError(err));
    }

    return { handled: false, granted: true };
  }

  // Primeira mensagem sem recusa: deixa o fluxo principal enviar o aviso LGPD com a resposta.
  return { handled: false };
}

const MARKETING_TERMS = [
  'oferta', 'imperdivel', 'imperdível', 'promocao', 'promoção', 'desconto',
  'plano controle', 'plano de', 'combo', 'internet todo', 'ligações ilimitadas',
  'gb de', 'gb por', 'fatura online', 'assine', 'contrate', 'portabilidade',
  'recarga', 'cashback', 'empréstimo', 'emprestimo', 'cartão de crédito',
  'credito pessoal', 'sua fatura', 'meu tim', 'meu vivo', 'meu claro', 'meu oi',
  'receba', 'exclusivo', 'por apenas r$', 'r$/mes', 'r$/mês', 'saiba mais',
  'acesse agora', 'aproveite', 'vamos retirar seu numero', 'vamos retirar seu número'
];

function isMarketingMessage(text) {
  const lower = normalizeForCheck(text);
  let hits = 0;
  for (const term of MARKETING_TERMS) {
    if (lower.includes(term)) hits++;
  }
  return hits >= 2;
}



function isNevesCostaConfusion(text) {
  if (!text || !text.trim()) return false;
  const t = normalizeForCheck(text);
  const isCorrectFirm = /neves\s*([&e])\s*costa/.test(t);
  if (isCorrectFirm) return false;
  const hasNevesCosta = /neves\s*costa|nevescosta/.test(t);
  const hasAdvocaciaNeves = /\b(advocacia|escritorio)\s+neves\b/.test(t) || /\bneves\s+(advocacia|escritorio)\b/.test(t);
  return hasNevesCosta || hasAdvocaciaNeves;
}

// Dispara o aviso institucional quando o cliente manda um CNPJ (número no
// formato XX.XXX.XXX/XXXX-XX) ou pergunta pelo CNPJ DO escritório ("qual o
// cnpj", "cnpj de vocês", "e o cnpj?"). Menções a CNPJ de terceiros como
// objeto do caso ("preciso do CNPJ da empresa", "CNPJ informado no contrato")
// NÃO disparam — e o bloqueio por hasActiveOtherAreaFlow protege CNPJs
// legítimos citados no meio de um caso ativo (ex: CNPJ da empresa ré).
function isCnpjIdentityMention(text) {
  if (!text || !text.trim()) return false;
  // Se for número de processo CNJ (20 dígitos ou máscara padrão CNJ), NUNCA é CNPJ:
  const digitsOnly = text.replace(/\D/g, '');
  if (digitsOnly.length === 20 || /\d{7}[-.]?\d{2}[-.]?\d{4}[-.]?\d[-.]?\d{2}[-.]?\d{4}/.test(text)) {
    return false;
  }
  // CNPJ formatado (14 dígitos com máscara) ou 14 dígitos isolados:
  if (/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/.test(text)) return true;
  if (/(?<!\d)\d{14}(?!\d)/.test(text)) return true;
  const t = normalizeForCheck(text);
  if (!/\bcnpj\b/.test(t)) return false;
  const asksOurs = /\b(qual|quais|vcs|vc|voces|voce|seu|sua|escritorio|neves|passa|manda|envia|enviar|tem|esse)\b/.test(t);
  return asksOurs || /\be\s+o\s+cnpj\b/.test(t) || /\bcnpj\s*\?+\s*$/.test(t);
}

// Interlocutor que se identifica como representante de banco/financeira ou que
// trata o escritório como contraparte de contrato/financiamento ("gerente do
// banco", "cliente nosso com vcs"). Na prática, quem cobra contrato de banco
// por este número quase sempre procura a outra empresa "Neves Costa" — cliente
// real falando de um processo contra banco ("quero processar o banco") não se
// encaixa: não se identifica como representante nem nos trata como credora.
function isBankContractConfusion(text) {
  if (!text || !text.trim()) return false;
  const t = normalizeForCheck(text);
  const mentionsBank = /\b(banco|santander|itau|bradesco|caixa|financeira|financiamento|consorcio)\b/.test(t);
  if (!mentionsBank) return false;
  const selfIdentifiedRep = /\b(gerente|atendente|representante|funcionario|funcionaria|sou d[oa]|falo d[oa]|trabalho n[oa])\b/.test(t);
  const treatsAsCounterparty = /\b(cliente nosso|nosso cliente|com vcs|com voces|contrato d[oe] voces|contrato de vcs|contrato com voces)\b/.test(t);
  return selfIdentifiedRep || treatsAsCounterparty;
}

async function sendNevesCostaImage(to, conversationId, imageUrl = NEVES_COSTA_IMAGE_URL, extraData = {}, waCredentials = {}) {
  try {
    if (!imageUrl) {
      console.warn('[WEBHOOK] URL da imagem Neves Costa não configurada');
      return false;
    }
    console.log(`[WEBHOOK] Baixando imagem Neves Costa: ${imageUrl}`);
    const imageRes = await fetch(imageUrl);
    if (!imageRes.ok) {
      throw new Error(`Erro ao baixar imagem: ${imageRes.status}`);
    }
    const arrayBuffer = await imageRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const mediaId = await uploadMediaToWhatsApp(buffer, 'image/jpeg', waCredentials);
    if (!mediaId) throw new Error('Media ID não retornado');

    // Envia a imagem isolada, sem legenda ou frase embaixo
    const waMessageId = await sendWhatsAppMediaMessage(to, mediaId, 'image', '', '', waCredentials);

    await saveMessage(conversationId, '[Aviso Institucional - Imagem]', 'ai', 'image', imageUrl, '', { ...extraData, media_type: 'image/jpeg', status: 'sent' }, waMessageId);

    console.log('[WEBHOOK] ✅ Imagem Neves Costa enviada');
    return true;
  } catch (error) {
    console.error('[WEBHOOK] ❌ Erro ao enviar imagem Neves Costa:', error.message);
    return false;
  }
}

function isBoletoOrIdentityConfusion(text) {
  if (!text || !text.trim()) return false;
  // Se for processo judicial (número CNJ com 20 dígitos ou formato padrão CNJ), não é confusão de identidade:
  const digitsOnly = text.replace(/\D/g, '');
  if (digitsOnly.length === 20 || /\d{7}[-.]?\d{2}[-.]?\d{4}[-.]?\d[-.]?\d{2}[-.]?\d{4}/.test(text)) {
    return false;
  }

  const t = normalizeForCheck(text);

  // 1. Menções diretas a "Neves Costa" (sem o &)
  if (isNevesCostaConfusion(text)) return true;

  // 2. Menções / perguntas sobre CNPJ do escritório ou envio de CNPJ de terceiros
  if (isCnpjIdentityMention(text)) return true;

  // 3. Menções a boletos, cobranças ou DDA
  const hasBoletoOrCobrancaOrDda = /\b(boletos?|cobranc[as]|dda)\b/.test(t);
  if (hasBoletoOrCobrancaOrDda) {
    if (/\b(gerando|geraram|gerou|cadastrado|cadastraram|cadastrou|emitido|emitiram|enviado|mandaram|mandou|apareceu|consta|constando)\b/.test(t)) return true;
    if (/\b(meu nome|meu cpf|no cpf|em meu cpf|no dda|em meu dda|meu dda)\b/.test(t)) return true;
    if (/\b(voces|vcs|escritorio|neves)\b/.test(t)) return true;
    if (/\b(autenticidade|autentico|verdadeiro|falso|seguranca|procedencia|origem)\b/.test(t)) return true;
    if (/\b(indevid[oa]|desconhecid[oa]|estranh[oa]|nao reconheco|nao sei do que se trata|nao conheco)\b/.test(t)) return true;
    if (/\b(banco|bradesco|santander|itau|caixa|pan|bv|safra|daycoval)\b/.test(t)) return true;
    if (/\b(valor|reais|r\$|\d{3,})\b/.test(t)) return true;
    if (/\b(pagar|pagamento|quitar|liquidar)\b/.test(t)) return true;
    if (t.length <= 60) return true;
  }

  // 4. Cobrança indevida direta
  if (/\b(cobranca indevida|cobranca no meu cpf|cobrando no meu cpf|estao me cobrando|me cobraram indevidamente)\b/.test(t)) return true;

  // 5. Negociação de dívida / financiamento com bancos
  const hasDebtOrFinancing = /\b(financiamento|renegocia[cç][aã]o|negocia[cç][aã]o|divida|parcela[s]?|carro|veiculo|moto)\b/.test(t);
  const mentionsBank = /\b(bradesco|santander|itau|caixa|banco|pan|bv|safra|daycoval|financeira)\b/.test(t);
  if (hasDebtOrFinancing && mentionsBank) return true;

  // 6. Keywords históricas
  if (IDENTITY_KEYWORDS.some(k => t.includes(k))) return true;

  return false;
}

// Gatilhos de identidade: somente frases que ATRIBUEM o boleto/cobrança/CNPJ ao
// escritório. "cnpj" e "boleto" isolados NÃO são gatilhos — aparecem
// legitimamente como objeto de casos cível/consumidor (ex: "processar a empresa
// pelo CNPJ do contrato", "boleto da compra veio com cobrança indevida").
// O texto é comparado após normalizeForCheck (sem acentos), por isso todas as
// chaves abaixo estão sem acentuação.
const IDENTITY_KEYWORDS = [
  'boleto de voces', 'boleto de vcs', 'boleto do escritorio', 'boleto que voces',
  'nome de voces', 'nome de vcs', 'emitido por voces', 'enviado por voces',
  'emitir boleto', 'emitido no meu nome', 'emitido em meu nome',
  'boleto no meu nome', 'boleto em meu nome',
  'voces emitiram', 'voces enviaram', 'voces mandaram', 'voces cobram', 'me cobraram',
  'cobranca de voces', 'cobranca de vcs', 'cobranca do escritorio',
  'cnpj de voces', 'cnpj de vcs', 'cnpj do escritorio',
  'seu cnpj', 'qual o cnpj', 'qual e o cnpj',
  'advocacia neves costa', 'neves costa', 'outro escritorio',
  'negociacao de divida'
];

const IDENTITY_ALREADY_SAID = [
  'não possuímos cnpj', 'não possuimos cnpj', 'não possuirmos cnpj', 'não emitimos boletos',
  'não emite boletos', 'não fazemos cobranças', 'não temos relação', 'não possui qualquer vínculo',
  'sem relação com a', 'não temos relacao', 'neves & costa', 'advocacia neves costa',
  'não emitimos', 'não fazemos cobrança', 'escritórios desse perfil'
];

function getSpecialReply(text, clientName, history = '', log = () => {}) {
  const lower = normalizeForCheck(text);
  const historyLower = normalizeForCheck(history);

  if (isMarketingMessage(text)) return 'NO_REPLY';

  // Agradecimentos NÃO são respondidos aqui: quem decide é o chamador, pois um
  // retorno não-nulo desta função é tratado como gatilho do aviso institucional
  // (imagem/texto). Um "obrigado" não pode entrar nesse fluxo.
  const isIdentity = isBoletoOrIdentityConfusion(text);
  const alreadySaid = IDENTITY_ALREADY_SAID.some(s => historyLower.includes(s));

  log('boleto_handler_selected', { isIdentity: !!isIdentity, alreadySaid: !!alreadySaid });

  if (isIdentity) {
    const name = getClientGreeting(clientName);
    const asksOurCnpj = /\bcnpj\b/i.test(text) && /\b(qual|quais|vcs|vc|voces|voce|seu|sua|escritorio|neves|passa|manda|envia|enviar|tem|esse)\b/i.test(text);
    if (asksOurCnpj) {
      return `${name}, não possuímos CNPJ e não fazemos nenhum tipo de cobrança. Se o documento ou boleto que você recebeu tem um CNPJ, ele é de outra empresa — os dados de contato dela constam no próprio documento.`;
    }
    const providedThirdPartyCnpj = (/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/.test(text) || /(?<!\d)\d{14}(?!\d)/.test(text));
    if (providedThirdPartyCnpj) {
      return `${name}, esse CNPJ não é do nosso escritório — não possuímos CNPJ e não fazemos nenhum tipo de cobrança. Os dados da empresa responsável constam no próprio documento que você recebeu.`;
    }
    if (isNevesCostaConfusion(text)) {
      return `${name}, somos a Neves & Costa Advocacia (com "&", na Bahia) e não fazemos nenhum tipo de cobrança — a cobrança que você recebeu é de outra empresa com nome parecido.`;
    }
    const isAskingWhatToDo = /\b(o que (eu )?(fa[cç]o|fazer)|como (eu )?(fa[cç]o|resolvo|proceder)|e agora|o que devo fazer)\b/i.test(text);
    if (isAskingWhatToDo) {
      return `${name}, como esse documento não é do nosso escritório, não temos acesso a ele. Se você não tem pendência com banco ou financeira, pode desconsiderar; se tiver, confira os dados no próprio documento e fale direto com a empresa cobradora informada nele.`;
    }
    if (alreadySaid) {
      return `${name}, como enviado no aviso anterior, somos a Neves & Costa Advocacia (com "&", na Bahia) e não temos relação com a empresa que emitiu a cobrança — é outra empresa de nome parecido. Não realizamos cobranças nem emitimos boletos.`;
    }
    return `${name}, não emitimos boletos e não fazemos nenhum tipo de cobrança — essa cobrança é de outra empresa com nome parecido. Se você não tem pendência com banco ou financeira, pode desconsiderar; se tiver, verifique a origem no aplicativo do seu banco (DDA) ou no próprio documento, pois pode ser real.`;
  }

  return null;
}

// Aviso LGPD exibido pelo código na primeira interação. Termina no link da
// política: a resposta do Gemini é concatenada logo abaixo, então uma
// pergunta de encerramento aqui duplicaria a saudação do assistente.
const LGPD_NOTICE = `Olá! Seja bem-vindo(a) à Neves & Costa Advocacia e Consultoria. Meu nome é Jhon, assistente virtual do escritório.

Em conformidade com a LGPD, os dados fornecidos nesta conversa serão tratados com sigilo e utilizados exclusivamente para o atendimento solicitado. Ao continuar a conversa, você concorda com esse tratamento. Consulte nossa Política de Privacidade:
https://chatnevesecosta.vercel.app/politica-de-privacidade`;

const PRIVACY_REPLY = 'Seu pedido de retirada do consentimento foi registrado. A retirada não invalida os tratamentos realizados anteriormente, e alguns dados poderão ser mantidos quando houver obrigação legal.';



function queryKeywords(query) {
  const stopwords = new Set(['o','a','os','as','um','uma','de','da','do','das','dos','e','em','no','na','nos','nas','por','para','com','como','mais','menos','muito','pouco','se','sem','sob','sobre','entre','ate','antes','depois','durante','so','que','quem','qual','quais','cujo','cuja','este','esta','estes','estas','esse','essa','esses','essas','aquele','aquela','aqueles','aquela','isto','isso','aquilo','meu','minha','meus','minhas','teu','tua','teus','tuas','seu','sua','seus','suas','nosso','nossa','nos','vos','lhes','lhe','la','aqui','agora','hoje','ontem','amanha','ja','ainda','so','somente','talvez','deve','dever','deveria','pode','poder','posso','ser','estar','ter','haver','fazer','dar','dizer','ver','ir','vir','sair','chegar','ficar','passar','voltar','entrar','comecar','acabar','terminar','continuar','parecer','achar','sendo','sido','gere','gerar','rascunho','inicial','dê','me','nos','favor','obrigado','obrigada','fico','grato','gostaria','poderia','pode','faca','faz','diga','qualquer','todos','todas','todo','toda','cada','tanto','tanta','sempre','nunca','jamais','nem','tambem','ou','mas','porem','contudo','entretanto','logo','portanto','assim','pois','porque','porquê','quando','onde','quanto','quantos','exemplo','tipo','dessa','desse','daquele','disto','disso','daquilo','nele','nela','dele','dela','pro','pra','pros','pras','eu','voce','você','ele','ela','eles','elas']);
  return (query || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9]+/g) || []
    .filter(t => t.length >= 3 && !stopwords.has(t));
}

function isRelevantChunk(query, chunk) {
  const keywords = queryKeywords(query);
  if (keywords.length === 0) return false;
  const haystack = ((chunk.title || '') + ' ' + (chunk.content || ''))
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return keywords.some(k => haystack.includes(k));
}

async function getKnowledgeContext(prompt, log = () => {}, officeId = null) {
  if (!supabase || prompt.length < 15) return '';
  try {
    const { chunks } = await semanticSearch(supabase, { query: prompt, topK: 3, minRank: 0.45, officeId });
    const relevantChunks = (chunks || []).filter(c => isRelevantChunk(prompt, c));
    log('rag_filter_result', { retrieved: (chunks || []).length, relevant: relevantChunks.length });
    if (!relevantChunks.length) return '';
    const block = relevantChunks.slice(0, 2).map(c => `FONTE: ${c.title} (${c.type})\n${c.content}`).join('\n---\n');
    log('relevant_document_count', { count: relevantChunks.length });
    return `DOCUMENTOS RELEVANTES (use apenas se forem diretamente pertinentes; caso contrário, ignore):\n${block}\n\n`;
  } catch {
    return '';
  }
}

// RAG só roda quando a mensagem sinaliza necessidade concreta de base
// normativa, documento, modelo, procedimento ou prazo — não em toda narrativa,
// pergunta genérica ou menção a processo/acordo.
const KNOWLEDGE_TRIGGER_RE = /\b(documento|documentos|prazo|prazos|lei|artigo|jurisprudencia|recurso|recorrer|modelo|modelos|requerimento|peticao|petição|procedimento|procedimentos|honorarios?|honorários?|quanto custa|tabela|oab)\b/;

function shouldUseKnowledge(text) {
  if (!text || text.length < 15) return false;
  const n = normalizeForCheck(text);
  return KNOWLEDGE_TRIGGER_RE.test(n);
}

// Extrai fatos sólidos da mensagem atual, mesclando com os já confirmados.
// Não grava no banco — devolve um objeto leve para o prompt.
function extractConfirmedFacts(text, existing = {}) {
  const t = String(text || '').trim();
  if (!t) return existing || {};
  const facts = { ...existing };

  // Se o usuário negar identidade, limpa imediatamente o representante confirmado:
  if (/(?:n[ãa]o\s+sou|n[ãa]o\s+[ée]\s+meu\s+nome|n[ãa]o\s+me\s+chamo)/i.test(t)) {
    delete facts.representative;
  }

  // Número processual (CNJ) - 20 dígitos formatados ou puros
  const cnj = t.match(/\d{7}[-.]?\d{2}[-.]?\d{4}[-.]?\d[-.]?\d{2}[-.]?\d{4}/) || t.match(/(?<!\d)\d{20}(?!\d)/);
  if (cnj) facts.processNumber = cnj[0];

  // Nome da representante: NUNCA extrai se for negação ("não sou"), se for pergunta ou termo genérico
  const isDenial = /(?:n[ãa]o|nem)\s+(?:sou|me\s+chamo)/i.test(t);
  if (!isDenial) {
    const nameMatch = t.match(/(?:me chamo|meu nome [ée]|sou o?\s*dr[a]?\.?)\s+([A-Za-zÀ-ÿ]{3,20}(?:\s+[A-Za-zÀ-ÿ]{3,20}){0,3})/i);
    if (nameMatch) {
      const rawName = nameMatch[1].trim();
      if (!/^(o\s+titular|a\s+titular|eu|cliente|advogado|advogada|autor|autora|reu|ré)$/i.test(rawName)) {
        facts.representative = rawName;
      }
    }
  }

  // Escritório: só extrai se não for pergunta e se for afirmativo de representação externa
  const isQuestion = /\?|quantos|qual|tem/i.test(t);
  if (!isQuestion) {
    const officeMatch = t.match(/(?:sou\s+do|falo\s+do|represento\s+o)\s+escrit[óo]rio\s+([A-Za-zÀ-ÿ0-9\s&]{3,40})/i);
    if (officeMatch && !facts.office) facts.office = officeMatch[1].trim().replace(/\s+$/, '');
  }

  // Empresa / credor
  const companyMatch = t.match(/(?:empresa|representamos a(?:\s+empresa)?)\s+([A-Za-zÀ-ÿ0-9\s&]{2,60})/i);
  if (companyMatch && !facts.company) facts.company = companyMatch[1].trim().replace(/\s+$/, '');

  // Objetivo atual
  if (/acordo\s+parcelado?/i.test(t) || (/acordo/i.test(t) && /parcela/i.test(t)) || /pagamento\s+parcelado/i.test(t)) {
    facts.objective = 'acordo parcelado';
  } else if (/acordo/i.test(t) && !facts.objective) {
    facts.objective = 'acordo';
  }

  return facts;
}

function questionFingerprint(text) {
  const n = String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) return null;
  return crypto.createHash('sha256').update(n).digest('hex').slice(0, 16);
}

// O aviso de boas-vindas/LGPD já é enviado pelo código na primeira interação.
// Se a resposta da IA começar repetindo a saudação institucional ("Olá! Seja
// bem-vindo à X Advocacia...") ou a apresentação do assistente ("Meu nome é
// Jhon..."), remove a duplicação antes de anexar o aviso — o cliente não deve
// receber o mesmo acolhimento duas vezes na mesma mensagem.
function stripWelcomeFromReply(reply, assistantProfile) {
  let out = String(reply || '').trim();
  if (!out) return out;
  const leadingWelcome = /^(?:(?:ol[áa]|oi|opa|e\s+a[íi]|bom\s+dia|boa\s+tarde|boa\s+noite)[^.\n!?]{0,60}[.!?]?\s*)?(?:seja\s+)?bem[-\s]?vindo[as]?(?:\s*\(a\))?[^.!?\n]{0,140}[.!?]?\s*/i;
  out = out.replace(leadingWelcome, '').trim();
  // Segunda sentença também pode repetir boas-vindas isolada.
  out = out.replace(/^(?:seja\s+)?bem[-\s]?vindo[as]?(?:\s*\(a\))?[^.!?\n]{0,140}[.!?]?\s*/i, '').trim();
  // Apresentação do assistente já presente no aviso LGPD.
  const assistantName = (assistantProfile?.assistantName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const introRe = assistantName
    ? new RegExp(`^(?:(?:ol[áa]|oi)[!.\\n]?\\s*)?meu\\s+nome\\s+[ée]\\s+${assistantName}[^.!?\\n]{0,120}[.!?]?\\s*`, 'i')
    : /^(?:(?:ol[áa]|oi)[!.\n]?\s*)?meu\s+nome\s+[ée]\s+[^.!?\n]{1,120}[.!?]?\s*/i;
  out = out.replace(introRe, '').trim();
  return out;
}

function buildUserPrompt({ currentText, conversationHistory, knowledgeBlock, facts, lastQuestion, systemVerificationBlock, clientMemoryText = '' }) {
  const blocks = [];

  if (systemVerificationBlock) {
    blocks.push(systemVerificationBlock);
  }

  if (clientMemoryText) {
    blocks.push(clientMemoryText);
  }

  const factLines = [];
  if (facts) {
    if (facts.representative) factLines.push(`- Representante: ${facts.representative}`);
    if (facts.office) factLines.push(`- Escritório: ${facts.office}`);
    if (facts.company) factLines.push(`- Empresa/Credor: ${facts.company}`);
    if (facts.processNumber) factLines.push(`- Número do processo: ${facts.processNumber}`);
    if (facts.objective) factLines.push(`- Objetivo: ${facts.objective}`);
  }

  if (factLines.length > 0) {
    blocks.push(`FATOS CONFIRMADOS:\n${factLines.join('\n')}`);
    if (facts.objective) {
      blocks.push(`OBJETIVO ATUAL: ${facts.objective}`);
    }
  }

  // Histórico só entra quando ainda não há fatos robustos o suficiente.
  const hasProcessFacts = !!(facts && (facts.company || facts.processNumber));
  if (conversationHistory && !hasProcessFacts) {
    blocks.push(`HISTÓRICO DAS ÚLTIMAS MENSAGENS:\n${conversationHistory}`);
  }

  if (knowledgeBlock) {
    blocks.push(knowledgeBlock);
  }

  if (lastQuestion && lastQuestion.text) {
    blocks.push(`ÚLTIMA PERGUNTA DO ASSISTENTE: ${lastQuestion.text}`);
  }

  blocks.push(`MENSAGEM ATUAL: ${currentText}`);
  return blocks.filter(Boolean).join('\n\n');
}

function getLastQuestionFromReply(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const hasQuestion = /\?/.test(t) || /\b(qual|quais|quanto|quantos|quanta|como|onde|quem|por que|porque|porquê)\b/i.test(t);
  if (!hasQuestion) return null;
  const fingerprint = questionFingerprint(t);
  const sanitized = t.replace(/\d[\d\.\-\/]+/g, '___').slice(0, 160);
  return { text: sanitized, fingerprint };
}

async function askGemini(prompt, conversationHistory = '', conversation = null, log = () => {}, mediaData = null, clientMemoryText = '', tenantOfficeId = null, assistantProfile = null) {
  // Prepara fatos e sinais de conhecimento antes de qualquer await, para que
  // o fallback também tenha acesso ao knowledgeBlock.
  const profile = assistantProfile || buildMatrixLegacyProfile();
  const effectiveOfficeId = tenantOfficeId || conversation?.office_id || getDefaultOfficeId();
  const previousFacts = (conversation && conversation.intake_data && conversation.intake_data.confirmedFacts) || {};
  const facts = extractConfirmedFacts(prompt, previousFacts);
  if (conversation) {
    conversation.intake_data = conversation.intake_data || {};
    conversation.intake_data.confirmedFacts = facts;
  }

  // Em contexto trabalhista, a base de conhecimento não é injetada:
  // evita poluir o modelo com peças de outras áreas (consumidor, bancário).
  const hasActiveLaborContext = (conversation?._laborCalculation || conversation?.intake_data?.laborCalculation) &&
    conversation?.intake_data?.laborContextActive !== false;
  const isLaborContext = hasActiveLaborContext ||
    classifyLaborIntent(prompt).intent !== 'other';
  const wantsKnowledge = !isLaborContext && shouldUseKnowledge(prompt);
  let knowledgeBlock = '';
  let systemVerificationBlock = '';
  const lastQuestion = conversation?.intake_data?.lastQuestion || null;

  try {
    console.log('[GEMINI] Tentando Gemini 3.5 Flash-Lite...');
    console.log('[GEMINI] API Key presente?', GEMINI_API_KEY ? 'Sim' : 'NÃO');

    if (wantsKnowledge) {
      knowledgeBlock = await getKnowledgeContext(prompt, log, effectiveOfficeId);
    }
    const useKnowledge = wantsKnowledge && !!knowledgeBlock;
    log(useKnowledge ? 'rag_called' : 'rag_skipped', {
      reason: isLaborContext ? 'labor_context' : (wantsKnowledge ? (knowledgeBlock ? 'relevant_chunks' : 'irrelevant_results') : 'no_knowledge_signal')
    });

    // Validação real no banco de dados para evitar alucinações sobre cadastros inexistentes ou contratos
    if (conversation && conversation.id && supabase) {
      try {
        const { data: convCases } = await supabase
          .from('cases')
          .select('id, title, process_number, status, procedural_step')
          .eq('conversation_id', conversation.id)
          .eq('office_id', effectiveOfficeId)
          .neq('status', 'encerrado')
          .limit(5);

        if (convCases && convCases.length > 0) {
          const caseItems = convCases.map(c => `- Processo no Escritório: ${c.title || 'Ação'} | CNJ: ${c.process_number || 'Não informado'} | Fase: ${c.procedural_step || c.status || 'Em andamento'}`).join('\n');
          systemVerificationBlock = buildSystemVerificationBlock(profile, { caseItems, phoneLinked: false });
        } else {
          // Busca restrita ao telefone do contato: NUNCA permite que terceiros consultem casos alheios
          const contactPhone = conversation.contact_phone || conversation.phone || '';
          let phoneCases = null;
          if (contactPhone) {
            const cleanPhone = contactPhone.replace(/\D/g, '');
            if (cleanPhone.length >= 8) {
              const { data: matchedClients } = await supabase
                .from('clients')
                .select('id, name')
                .ilike('phone', `%${cleanPhone.slice(-8)}%`)
                .limit(1);
              if (matchedClients && matchedClients.length > 0) {
                const { data: pCases } = await supabase
                  .from('cases')
                  .select('id, title, process_number, status, procedural_step')
                  .eq('client_id', matchedClients[0].id)
                  .eq('office_id', effectiveOfficeId)
                  .neq('status', 'encerrado')
                  .limit(3);
                if (pCases && pCases.length > 0) phoneCases = pCases;
              }
            }
          }

          if (phoneCases && phoneCases.length > 0) {
            const caseItems = phoneCases.map(c => `- Processo no Escritório: ${c.title || 'Ação'} | CNJ: ${c.process_number || 'Não informado'} | Fase: ${c.procedural_step || c.status || 'Em andamento'}`).join('\n');
            systemVerificationBlock = buildSystemVerificationBlock(profile, { caseItems, phoneLinked: true });
          } else {
            systemVerificationBlock = buildSystemVerificationBlock(profile);
          }
        }
      } catch (errCheck) {
        console.warn('[WEBHOOK] Erro ao consultar casos no Supabase:', errCheck);
      }
    }

    const fullPrompt = buildUserPrompt({
      currentText: prompt,
      conversationHistory,
      knowledgeBlock,
      facts,
      lastQuestion,
      systemVerificationBlock,
      clientMemoryText
    });

    const primaryParts = [{ text: fullPrompt }];
    if (mediaData) {
      primaryParts.push({
        inline_data: {
          mime_type: mediaData.mimeType,
          data: mediaData.base64
        }
      });
    }

    // Observabilidade do contexto: o que realmente orienta esta resposta.
    const contextSources = [];
    if (clientMemoryText) contextSources.push('client_memory_history');
    if (conversationHistory) contextSources.push('recent_messages');
    if (Object.keys(facts || {}).length) contextSources.push('confirmed_facts');
    if (knowledgeBlock) contextSources.push('knowledge');
    log('context_sources', { sources: contextSources });
    log('trusted_facts_count', { count: Object.keys(facts || {}).length });

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      console.error('[GEMINI] ⏱️ TIMEOUT de 12 segundos atingido!');
      controller.abort();
    }, 12000);
    
    console.log('[GEMINI] Iniciando fetch...');
    const response = await fetch(GEMINI_API_URL_PRIMARY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: profile.systemPrompt }]
        },
        contents: [
          {
            parts: primaryParts
          }
        ]
      }),
      signal: controller.signal
    });
    
    clearTimeout(timeout);
    console.log('[GEMINI] Fetch completou! Response status:', response.status);

    if (response.ok) {
      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      console.log('[GEMINI] ✅ Resposta do Gemini 3.5, comprimento:', text?.length || 0);
      return text || 'Desculpe, não consegui gerar uma resposta.';
    }

    console.warn(`[GEMINI] ⚠️ Gemini 3.5 falhou (${response.status}), tentando fallback...`);
  } catch (error) {
    console.warn(`[GEMINI] ⚠️ Erro ao tentar Gemini 3.5: ${error.message}`);
  }

  try {
    console.log('[GEMINI] Tentando Gemini 3.1 Flash-Lite (fallback)...');
    // Fallback recebe o mesmo bloco do prompt para manter contexto
    const fallbackPrompt = buildUserPrompt({
      currentText: prompt,
      conversationHistory,
      knowledgeBlock,
      facts,
      lastQuestion,
      systemVerificationBlock,
      clientMemoryText
    });

    const fallbackParts = [{ text: fallbackPrompt }];
    if (mediaData) {
      fallbackParts.push({
        inline_data: {
          mime_type: mediaData.mimeType,
          data: mediaData.base64
        }
      });
    }

    const response = await fetch(GEMINI_API_URL_FALLBACK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: profile.systemPrompt }]
        },
        contents: [
          {
            parts: fallbackParts
          }
        ]
      })
    });

    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`[GEMINI] ❌ Erro na API Gemini 3.1: status ${response.status} ${response.statusText}`);
      // console.error('[GEMINI] Corpo omitido');
      throw new Error(`Erro na API Gemini: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    console.log('[GEMINI] ✅ Resposta do Gemini 3.1, comprimento:', text?.length || 0);
    return text || 'Desculpe, não consegui gerar uma resposta.';
  } catch (error) {
    console.error(`[GEMINI] ❌ Erro em ambos os modelos Gemini: ${error.message}`);
    throw error;
  }
}

async function sendWhatsAppMessage(to, text, credentials = {}) {
  try {
    const apiUrl = credentials.phoneNumberId
      ? `https://graph.facebook.com/v20.0/${credentials.phoneNumberId}/messages`
      : WHATSAPP_API_URL;
    const token = credentials.accessToken || WHATSAPP_TOKEN;
    console.log('[WHATSAPP] Enviando mensagem de texto');
    console.log(`[WHATSAPP] Token: ${token ? '***' : 'NÃO CONFIGURADO'}`);

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to,
        type: 'text',
        text: { body: text }
      })
    });

    console.log(`[WHATSAPP] Status da resposta: ${response.status}`);

    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`[WHATSAPP] ❌ Erro ao enviar mensagem: status ${response.status} ${response.statusText}`);
      // console.error('[WHATSAPP] Corpo omitido');
      throw new Error(`Erro ao enviar mensagem WhatsApp: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const waMessageId = data.messages?.[0]?.id;
    console.log(`[WHATSAPP] ✅ Mensagem enviada com sucesso. ID: ${waMessageId}`);
    return waMessageId; // Retornar o ID da mensagem
  } catch (error) {
    console.error(`[WHATSAPP] ❌ Erro ao enviar mensagem: ${error.message}`);
    throw error;
  }
}

// Transcrição assíncrona de áudio (não bloqueia resposta do webhook)
// Orçamento da invocação para envio de mídia assíncrona: espelha o
// maxDuration de 60s do vercel.json; env ausente/inválida cai no default e
// valores excessivos são limitados ao teto — se o maxDuration do vercel.json
// for reduzido no futuro, ajustar MAX_INVOCATION_BUDGET_MS aqui também.
// Não é proteção absoluta contra encerramento de infraestrutura.
const MAX_INVOCATION_BUDGET_MS = 60000;
const invocationBudgetMs = () => {
  const n = Number(process.env.WEBHOOK_INVOCATION_BUDGET_MS);
  const configured = Number.isFinite(n) && n > 0 ? n : MAX_INVOCATION_BUDGET_MS;
  return Math.min(configured, MAX_INVOCATION_BUDGET_MS);
};
// Margem reservada antes do fim do orçamento para gravar 'unconfirmed' e
// fechar o media_status do áudio.
const sendReserveMs = () => {
  const n = Number(process.env.WHATSAPP_SEND_RESERVE_MS);
  return Number.isFinite(n) && n > 0 ? n : 5000;
};

async function transcribeAudioAsync(conversationId, mediaUrl, mediaType, messageId = null, sendDeadline = null, options = {}) {
  // Reivindicação atômica: só quem mudar pending->processing continua.
  // Evita corrida com o sweeper /api/process-media sobre o mesmo áudio.
  // Transição final condicional à posse: só grava se o áudio ainda está em
  // 'processing' (claimer atual). Se o estado mudou externamente (ex.:
  // needs_review), a escrita retorna 0 linhas e o valor atual é preservado.
  const setAudioStatus = async (status, extra = {}) => {
    if (!messageId) return true;
    const { data, error } = await supabase
      .from('messages')
      .update({ media_status: status, ...extra })
      .eq('id', messageId)
      .eq('media_status', 'processing')
      .select('id');
    if (error) {
      console.error(`[WEBHOOK] Falha ao gravar media_status=${status} do áudio:`, sanitizeError(error));
      return false;
    }
    if (!data || data.length === 0) {
      console.log(`[WEBHOOK] media_status do áudio não gravado (${status}): estado alterado externamente, mantendo valor atual`);
      return false;
    }
    return true;
  };

  let replyInserted = false;
  // 'skipped' = envio nunca tentado (orçamento esgotado antes do fetch);
  // 'unconfirmed' = fetch iniciado sem confirmação da Meta (entrega incerta).
  let replySendState = null;
  try {
    console.log(`[WEBHOOK] Iniciando transcrição assíncrona para conversa ${conversationId}`);

    if (messageId) {
      const { data: claimed, error: claimError } = await supabase
        .from('messages')
        .update({ media_status: 'processing' })
        .eq('id', messageId)
        .eq('media_status', 'pending')
        .select('id');
      if (claimError) {
        console.error('[WEBHOOK] Erro ao reivindicar áudio:', sanitizeError(claimError));
        return;
      }
      if (!claimed || claimed.length === 0) {
        console.log('[WEBHOOK] Áudio já reivindicado por outro processo, ignorando');
        return;
      }
    }

    const mimeType = mediaType === 'audio' ? 'audio/ogg' : 'video/mp4';
    const transcript = await transcribeAudio(mediaUrl, mimeType);

    if (!transcript) {
      console.log('[WEBHOOK] Transcrição retornou vazia');
      await setAudioStatus('failed');
      return;
    }

    // Persiste a transcrição imediatamente (condicional à posse): se a lambda
    // morrer mais adiante no envio à Meta, a transcrição não se perde.
    await setAudioStatus('processing', { media_transcript: transcript });

    console.log('[WEBHOOK] ✅ Áudio transcrito, comprimento:', transcript?.length || 0);

    // Se options.skipReply for verdadeiro (modo humano ativo):
    // gera resumo se possível e fecha como 'processed' sem enviar resposta automática pelo bot.
    if (options && options.skipReply) {
      let summary = null;
      try {
        summary = await summarizeMedia(mediaUrl, mimeType);
      } catch (_) {}
      await setAudioStatus('processed', {
        media_transcript: transcript,
        media_summary: summary || null
      });
      console.log('[WEBHOOK] ✅ Áudio processado em modo humano (sem resposta do bot)');
      return;
    }

    // Busca a conversa e histórico para gerar resposta
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('*')
      .eq('id', conversationId)
      .single();

    if (convError || !conversation) {
      console.error('[WEBHOOK] Conversa não encontrada para resposta de áudio');
      return;
    }

    let assistantProfile = null;
    try {
      assistantProfile = await resolveAssistantProfileForOffice(conversation.office_id || getDefaultOfficeId());
    } catch (profileError) {
      console.error('[WEBHOOK] Perfil do assistente indisponível para áudio:', sanitizeError(profileError));
      if (messageId) await setAudioStatus('needs_review');
      return;
    }

    const wasHuman = conversation.mode === 'human';
    if (wasHuman) {
      console.log('[WEBHOOK] Conversa em modo humano, mas áudio pendente será respondido para não perder a resposta gerada');
    }

    // Busca histórico recente (máximo 4h)
    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    const { data: messages } = await supabase
      .from('messages')
      .select('text, sender_type, created_at')
      .eq('conversation_id', conversationId)
      .gte('created_at', fourHoursAgo)
      .order('created_at', { ascending: true });

    const conversationHistory = messages?.slice(-50).map(m => {
      const role = m.sender_type === 'client' ? 'Cliente' : assistantProfile.assistantName;
      const time = new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return `[${time}] ${role}: ${m.text}`;
    }).join('\n') || '';

    const prompt = `O cliente enviou um áudio com a seguinte transcrição:\n\n"${transcript}"\n\nResponda de forma breve, objetiva e educada como se estivesse respondendo diretamente ao cliente. NUNCA mencione que é uma transcrição.`;

    // O pipeline trabalhista também se aplica ao áudio transcrito: extração,
    // cálculo determinístico e respostas de valor nunca passam pelo Gemini.
    const audioLog = (event, data) => console.log(`[LABOR] ${event}`, JSON.stringify(data || {}));
    let aiReply = null;
    try {
      const normalizedPhone = normalizePhoneForMatch(conversation.client_phone || '');
      const laborResult = assistantProfile.featureLaborCalculator === false ? null : await laborIntegration.handleLaborSettlementWebhook({
        conversation,
        normalizedPhone,
        waMessageId: null,
        textBody: transcript,
        messageType: 'text',
        messages: messages || [],
        log: audioLog
      });
      if (laborResult && laborResult.calculation && laborResult.calculation.totalEstimated != null) {
        try {
          const calc = laborResult.calculation;
          const laborCalculation = {
            totalEstimated: calc.totalEstimated,
            currency: calc.currency || 'BRL',
            calculatedAt: new Date().toISOString(),
            items: (calc.items || []).map(i => ({ code: i.code, name: i.name, amount: i.amount, status: i.status }))
          };
          conversation._laborCalculation = laborCalculation;
          const nextIntakeData = { ...(conversation.intake_data || {}), laborCalculation, laborContextActive: true };
          delete nextIntakeData.laborContextResetAt;
          const { data, error: laborCalcUpdateError } = await supabase
            .from('conversations')
            .update({ intake_data: nextIntakeData })
            .eq('id', conversation.id)
            .select();
          if (laborCalcUpdateError) {
            audioLog('labor_calculation_persist_failed', { error: sanitizeError(laborCalcUpdateError) });
          } else {
            conversation.intake_data = nextIntakeData;
            audioLog('labor_calculation_persisted', { success: true, itemsCount: laborCalculation.items.length });
          }
        } catch (err) {
          audioLog('labor_calculation_persist_failed', { error: sanitizeError(err) });
        }
      }
      if (laborResult && laborResult.handled && laborResult.reply) {
        aiReply = laborResult.reply;
      }
    } catch (err) {
      audioLog('labor_integration_exception', { error: sanitizeError(err) });
    }

    if (!aiReply) {
      console.log('[WEBHOOK] Gerando resposta automática para áudio');
      const { askGemini } = await import('../../lib/ai.js');
      aiReply = await askGemini(prompt, conversationHistory, conversation, assistantProfile);
    }

    // Salva resposta no banco com vínculo ao áudio de origem (sem nova coluna:
    // reutiliza internal_note/meta, mesmo padrão já usado pelo projeto)
    const { data: savedReply, error: saveError } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        text: aiReply,
        sender_type: 'bot',
        direction: 'outbound',
        content_type: 'text',
        internal_note: messageId ? buildMessageMeta({ sourceMessageId: messageId }) : undefined
      })
      .select('id')
      .single();

    if (saveError) {
      console.error('[WEBHOOK] Erro ao salvar resposta de áudio:', sanitizeError(saveError));
      // Falha transitória antes do envio: devolve para pending para o sweeper
      await setAudioStatus('pending');
      return;
    }
    replyInserted = true;

    // Envia resposta via WhatsApp ANTES de qualquer retorno por modo humano
    const { sendWhatsAppMessage } = await import('../../lib/whatsapp.js');
    const waChannel = await resolveWhatsAppChannelCredentials({ officeId: conversation.office_id || getDefaultOfficeId() });
    if (!waChannel.ok) {
      console.warn('[WEBHOOK] Canal WhatsApp não configurado para o escritório — resposta de áudio não enviada');
      await setAudioStatus('failed');
      return;
    }
    try {
      const replyWaId = await sendWhatsAppMessage(conversation.client_phone, aiReply, { deadline: sendDeadline, ...(waChannel.credentials || {}) });
      if (savedReply?.id) {
        // Meta confirmou o envio (response.ok); wa_message_id vincula callbacks
        await supabase
          .from('messages')
          .update({ ...(replyWaId ? { wa_message_id: replyWaId } : {}), status: 'sent' })
          .eq('id', savedReply.id);
      }
      console.log(`[WEBHOOK] ✅ Resposta automática enviada para áudio`);
    } catch (sendError) {
      if (sendError?.code === 'SEND_SKIPPED_NO_BUDGET') {
        // Envio NUNCA tentado (orçamento esgotado antes do fetch): não é
        // "entrega incerta" — é certo que não saiu. not_sent impede retry
        // automático e exige revisão; o áudio vira needs_review.
        replySendState = 'skipped';
        console.error('[WEBHOOK] Resposta de áudio não enviada (orçamento da invocação esgotado):', sanitizeError(sendError));
        if (savedReply?.id) {
          await supabase
            .from('messages')
            .update({ status: 'not_sent' })
            .eq('id', savedReply.id);
        }
      } else {
        // Intervalo incerto: a Meta pode ter recebido. Não reenviar — marca o
        // registro como unconfirmed para o operador decidir.
        replySendState = 'unconfirmed';
        console.error('[WEBHOOK] Envio da resposta de áudio sem confirmação:', sanitizeError(sendError));
        if (savedReply?.id) {
          await supabase
            .from('messages')
            .update({ status: 'unconfirmed' })
            .eq('id', savedReply.id);
        }
      }
    }

    // Envio nunca tentado → needs_review (operador decide); enviado ou
    // incerto → processed (pipeline de mídia concluído).
    await setAudioStatus(replySendState === 'skipped' ? 'needs_review' : 'processed', { media_transcript: transcript });

    // Só depois do envio: pedido explícito de humano no áudio notifica o admin.
    // NÃO marca mode='human' — handoff automático não deve silenciar a conversa
    // sem confirmação de que um humano assumiu.
    if (!wasHuman) {
      const needsHuman = detectNeedsHuman(transcript);
      if (needsHuman) {
        await notifyAdminHandoff({
          clientName: conversation.client_name,
          from: conversation.client_phone,
          textBody: transcript,
          log: console,
          officeId: conversation.office_id || getDefaultOfficeId()
        });
      }
    }
  } catch (error) {
    console.error('[WEBHOOK] Erro na transcrição assíncrona:', error.message);
    if (messageId) {
      // Se a resposta já foi inserida/enviada (ou incerta), não marcar pending:
      // reprocessar geraria resposta duplicada. Caso contrário, devolve ao
      // sweeper como falha transitória. Envio nunca tentado → needs_review.
      try {
        await setAudioStatus(replySendState === 'skipped' ? 'needs_review' : (replyInserted ? 'processed' : 'pending'));
      } catch (_) {}
    }
  }
}

// Função para baixar mídia do WhatsApp
async function downloadWhatsAppMedia(mediaId) {
  try {
    // 1. Obter URL assinada da mídia
    const metaResponse = await fetch(`https://graph.facebook.com/v20.0/${mediaId}`, {
      headers: {
        'Authorization': `Bearer ${WHATSAPP_TOKEN}`
      }
    });

    if (!metaResponse.ok) {
      const errorBody = await metaResponse.text();
      throw new Error(`Erro ao obter URL da mídia: ${metaResponse.status}`);
    }

    const metaData = await metaResponse.json();
    const mediaUrl = metaData.url;
    const mimeType = metaData.mime_type || 'application/octet-stream';

    // 2. Baixar conteúdo real da mídia
    const fileResponse = await fetch(mediaUrl, {
      headers: {
        'Authorization': `Bearer ${WHATSAPP_TOKEN}`
      }
    });

    if (!fileResponse.ok) {
      throw new Error(`Erro ao baixar mídia: ${fileResponse.status}`);
    }

    const arrayBuffer = await fileResponse.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    console.log(`[MEDIA] Mídia baixada: tipo=${mimeType}, tamanho=${buffer.length} bytes`);
    return { buffer, mimeType };
  } catch (error) {
    console.error('[MEDIA] Erro ao baixar mídia do WhatsApp:', error.message);
    return null;
  }
}

// Função para obter extensão do arquivo
function getFileExtension(mimeType, messageType) {
  const extensionMap = {
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/mp4': 'm4a',
    'video/mp4': 'mp4',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
  };

  return extensionMap[mimeType] || 
    (messageType === 'audio' ? 'ogg' :
     messageType === 'video' ? 'mp4' :
     messageType === 'image' ? 'jpg' :
     messageType === 'document' ? 'pdf' : 'bin');
}

// Sugerir marcação de documento no checklist do caso
async function suggestDocumentChecklist(conversationId, publicUrl, messageType, textBody, message, officeId = null) {
  try {
    // Buscar caso ativo da conversa
    let casesQuery = supabase
      .from('cases')
      .select('id, case_type')
      .eq('conversation_id', conversationId)
      .neq('status', 'encerrado')
      .order('created_at', { ascending: false })
      .limit(1);
    if (officeId) casesQuery = casesQuery.eq('office_id', officeId);

    const { data: cases, error: caseError } = await casesQuery;

    if (caseError || !cases || cases.length === 0) {
      console.log('[WEBHOOK] ℹ️ Nenhum caso ativo para sugerir documento');
      return;
    }

    const caseItem = cases[0];

    // Buscar itens pendentes do checklist
    const { data: items, error: itemsError } = await supabase
      .from('case_document_checklists')
      .select('*')
      .eq('case_id', caseItem.id)
      .eq('status', 'pending');

    if (itemsError || !items || items.length === 0) {
      console.log('[WEBHOOK] ℹ️ Nenhum documento pendente no checklist');
      return;
    }

    // Montar texto de referência para matching
    const filename = message?.document?.filename || '';
    const caption = (message?.image?.caption || message?.video?.caption || message?.document?.caption || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const lowerText = (textBody + ' ' + filename + ' ' + caption)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    const keywordsMap = {
      'RG': ['rg', 'identidade'],
      'CPF': ['cpf'],
      'CTPS': ['ctps', 'carteira de trabalho'],
      'Holerites (últimos 12 meses)': ['holerite', 'contracheque', 'recibo', 'pagamento'],
      'TRCT': ['trct', 'recibo de trabalho'],
      'FGTS': ['fgts'],
      'Carteira de Trabalho': ['carteira de trabalho', 'ctps'],
      'Laudos Médicos': ['laudo', 'laudo medico'],
      'Atestados': ['atestado', 'atestado medico']
    };

    for (const item of items) {
      const itemName = item.document_name;
      const normalizedName = itemName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const keys = keywordsMap[itemName] || [itemName.toLowerCase()];

      const matched = keys.some(key => {
        const normalizedKey = key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        return lowerText.includes(normalizedKey);
      });

      if (matched) {
        const { error: updateError } = await supabase
          .from('case_document_checklists')
          .update({
            status: 'sent',
            media_url: publicUrl,
            media_type: messageType,
            received_at: new Date().toISOString()
          })
          .eq('id', item.id);

        if (updateError) {
          console.error('[WEBHOOK] ❌ Erro ao sugerir documento:', sanitizeError(updateError));
        } else {
          console.log(`[WEBHOOK] 📎 Documento sugerido como enviado: ${itemName}`);
        }
        return;
      }
    }

    console.log('[WEBHOOK] ℹ️ Nenhum documento do checklist correspondente encontrado');
  } catch (error) {
    console.error('[WEBHOOK] ❌ Erro ao sugerir checklist:', sanitizeError(error));
  }
}

// Processar atualizações de status de entrega do WhatsApp
async function processDeliveryStatuses(statuses) {
  for (const status of statuses) {
    try {
      const waMessageId = status.id;
      const deliveryStatus = status.status;
      const error = status.errors?.[0] || null;

      console.log(`[WEBHOOK] 📬 Status de entrega: ${waMessageId} -> ${deliveryStatus}`);
      if (error) {
        console.log(`[WEBHOOK] 📬 Erro de entrega: ${error.code} - ${error.title}`);
      }

      // Buscar mensagem pelo wa_message_id
      const { data: messages, error: findError } = await supabase
        .from('messages')
        .select('id')
        .eq('wa_message_id', waMessageId)
        .limit(1);

      if (findError) {
        console.error(`[WEBHOOK] ❌ Erro ao buscar mensagem por wa_message_id:`, sanitizeError(findError));
        continue;
      }

      if (!messages || messages.length === 0) {
        console.log(`[WEBHOOK] ⚠️ Mensagem com wa_message_id ${waMessageId} não encontrada`);
        continue;
      }

      const updateData = {
        status: deliveryStatus,
      };

      if (error) {
        updateData.error_info = {
          code: error.code,
          title: error.title,
          message: error.message,
          details: error.error_data?.details,
          href: error.href
        };
      }

      const { error: updateError } = await supabase
        .from('messages')
        .update(updateData)
        .eq('id', messages[0].id);

      if (updateError) {
        console.error(`[WEBHOOK] ❌ Erro ao atualizar status da mensagem:`, sanitizeError(updateError));
      } else {
        console.log(`[WEBHOOK] ✅ Status da mensagem ${messages[0].id} atualizado para ${deliveryStatus}`);
      }
    } catch (statusError) {
      console.error(`[WEBHOOK] ❌ Erro ao processar status:`, sanitizeError(statusError));
    }
  }
}

// Hooks de teste (não afetam a rota; Next usa apenas o default export)
export const __test__ = { transcribeAudioAsync, processDeliveryStatuses, hasClientActiveLgpdConsent, getOrCreateConversation, askGemini };

