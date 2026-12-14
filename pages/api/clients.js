import { withAuth, supabaseAdmin } from '@/lib/auth';
import { normalizePhoneForMatch, splitMunicipalityState } from '@/lib/formatters';
import logger from '@/lib/logger';

// Cadastro manual de cliente (aba Chat > Clientes).
// Isolamento estrito: office_id vem EXCLUSIVAMENTE de req.user.office_id —
// qualquer office_id no body é ignorado (anti-spoofing multi-tenant).
// A unicidade real é (office_id, client_phone_normalized) — migration 101.

const MAX_NAME = 180;
const MAX_DOC = 20;
const MAX_EMAIL = 180;
const MAX_MUNICIPALITY = 120;

const PERSON_TYPES = ['fisica', 'juridica'];

function sanitizeText(value, max) {
  const cleaned = String(value || '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, max);
}

function isValidDate(value) {
  if (!value) return true;
  const d = new Date(value);
  return !Number.isNaN(d.getTime());
}

async function handler(req, res) {
  const userId = req.user?.id;
  const officeId = req.user?.office_id;

  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!officeId) return res.status(403).json({ error: 'Usuário sem escritório vinculado' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  try {
    const body = req.body || {};
    const clientName = sanitizeText(body.client_name, MAX_NAME);
    const phoneDigits = String(body.client_phone || '').replace(/\D/g, '');

    if (!clientName) {
      return res.status(400).json({ error: 'Nome do cliente é obrigatório' });
    }
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      return res.status(400).json({ error: 'Informe um WhatsApp/telefone válido (com DDD)' });
    }

    const personType = PERSON_TYPES.includes(String(body.person_type || '').toLowerCase())
      ? String(body.person_type).toLowerCase()
      : 'fisica';

    const email = sanitizeText(body.email, MAX_EMAIL);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'E-mail inválido' });
    }

    const birthDate = body.birth_or_foundation_date || null;
    if (!isValidDate(birthDate)) {
      return res.status(400).json({ error: 'Data de nascimento/fundação inválida' });
    }

    // Aceita "Cidade/UF" no campo município sem duplicar a UF (ex.: "Itamaraju/BA")
    const municipalityInput = sanitizeText(body.municipality, MAX_MUNICIPALITY + 4);
    const municipalityParts = splitMunicipalityState(municipalityInput);
    let state = sanitizeText(body.state, 2).toUpperCase();
    if (!state && municipalityParts.state) state = municipalityParts.state;
    if (!state) state = (req.user?.office?.address_state || 'BA').toUpperCase();
    const municipality = (municipalityParts.municipality || municipalityInput).slice(0, MAX_MUNICIPALITY);
    const phoneNormalized = normalizePhoneForMatch(phoneDigits);
    if (phoneNormalized.length < 8) {
      return res.status(400).json({ error: 'Informe um WhatsApp/telefone válido (com DDD)' });
    }

    // Duplicidade por (office_id, client_phone_normalized) — mensagem amigável
    const { data: existing, error: dupError } = await supabaseAdmin
      .from('conversations')
      .select('id')
      .eq('office_id', officeId)
      .eq('client_phone_normalized', phoneNormalized)
      .limit(1);
    if (dupError) throw dupError;
    if (existing && existing.length > 0) {
      return res.status(409).json({
        error: 'Já existe um cliente cadastrado com este WhatsApp neste escritório'
      });
    }

    const insertPayload = {
      office_id: officeId,
      client_name: clientName,
      client_phone: phoneDigits,
      client_phone_normalized: phoneNormalized,
      person_type: personType,
      document_number: sanitizeText(body.document_number, MAX_DOC).replace(/\D/g, '') || null,
      email: email || null,
      birth_or_foundation_date: birthDate || null,
      municipality: municipality || null,
      state: state || null,
      status: 'open',
      mode: 'human',
      unread: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { data, error } = await supabaseAdmin
      .from('conversations')
      .insert(insertPayload)
      .select('id, office_id, client_name, client_phone, client_phone_normalized, person_type, document_number, email, birth_or_foundation_date, municipality, state, status, mode, unread, created_at, updated_at')
      .single();

    if (error) {
      // Corrida simultânea: mesma resposta amigável do pre-check
      if (error.code === '23505') {
        return res.status(409).json({
          error: 'Já existe um cliente cadastrado com este WhatsApp neste escritório'
        });
      }
      throw error;
    }

    try {
      await supabaseAdmin.from('audit_logs').insert({
        user_id: userId || null,
        entity_type: 'conversations',
        entity_id: data.id,
        action: 'client_create',
        details: { office_id: officeId, person_type: personType },
        created_at: new Date().toISOString()
      });
    } catch (auditErr) {
      logger('warn', 'CLIENT_CREATE_AUDIT_WARN', { userId, officeId });
    }

    logger('info', 'CLIENT_CREATED', { userId, officeId, httpStatus: 201 });
    return res.status(201).json({ success: true, client: data });
  } catch (err) {
    logger('error', 'CLIENT_CREATE_ERROR', { userId, officeId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao cadastrar cliente' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
