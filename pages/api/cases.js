import { createClient } from '@supabase/supabase-js';
import { withAuth, getTenantOfficeId } from '@/lib/auth';
import { getDefaultOfficeId } from '@/lib/officeContext';
import logger from '@/lib/logger';
import { incrementMetric } from '@/lib/metrics';
import { getCache, setCache, clearCacheByPrefix } from '@/lib/cache';
import { applyCaseVisibilityScope, getCaseVisibilityScope, isCaseVisibleToUser } from '@/lib/caseVisibility';
import { getCaseFeeFinancials, mergeFeeManagementConfig, parseCaseFee, preserveCaseFeeReceiptMetadata } from '@/lib/caseFeeHelper';
import { autoResyncSyncedEvents } from '@/lib/calendarSyncCore';
import { normalizeLegalArea } from '@/lib/legalAreas';

const ACTIVE_CLIENT_STATUSES = [
  'ativo',
  'active',
  'cliente_ativo',
  'lead',
  'contato',
  'em_atendimento',
  'qualificado',
  'novo_lead',
  'interessado',
  'prospect',
  ''
];

const INACTIVE_CLIENT_STATUSES = ['inativo', 'inactive', 'bloqueado', 'spam'];

const PROCESS_STRING_FIELDS = [
  'process_number',
  'court',
  'court_division',
  'judicial_district',
  'procedural_step'
];

const FEE_NUMERIC_FIELDS = ['awarded_value', 'fee_fixed_value', 'fee_final_value', 'fee_percentage'];
const FEE_STRING_FIELDS = ['fee_type', 'fee_basis'];

const PROCESS_FIELDS = [...PROCESS_STRING_FIELDS, 'case_value', 'distribution_date'];

const CASE_UPDATABLE_FIELDS = [
  'conversation_id',
  'title',
  'legal_area',
  'case_type',
  'municipality',
  'agency',
  'client_role',
  'status',
  'priority',
  'deadline_date',
  'deadline_type',
  'notes',
  'assigned_user_id',
  'fee_management',
  ...PROCESS_FIELDS
];

const CACHE_TTL_LIST = 10_000;
const CACHE_TTL_DETAIL = 15_000;

function sanitizeProcessField(field, value) {
  if (PROCESS_STRING_FIELDS.includes(field) || FEE_STRING_FIELDS.includes(field)) {
    return { value: typeof value === 'string' && value.trim() !== '' ? value.trim() : null };
  }

  if (field === 'case_value' || FEE_NUMERIC_FIELDS.includes(field)) {
    if (value === undefined || value === null || value === '') return { value: null };
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { error: field === 'case_value' ? 'Valor da causa inválido' : `Campo ${field} inválido` };
    }
    return { value: parsed };
  }

  if (field === 'distribution_date') {
    if (value === undefined || value === null || value === '') return { value: null };
    if (Number.isNaN(Date.parse(value))) {
      return { error: 'Data de distribuição inválida' };
    }
    return { value };
  }

  return { value };
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { method } = req;

  try {
    if (method === 'GET') {
      return handleGet(req, res);
    } else if (method === 'POST') {
      return handlePost(req, res);
    } else if (method === 'PATCH') {
      return handlePatch(req, res);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    console.error('[CASES] Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

async function validateConversation(conversationId, expectedOfficeId = null) {
  if (!conversationId) return { valid: true };
  const { data, error } = await supabase
    .from('conversations')
    .select('id, client_status, office_id')
    .eq('id', conversationId)
    .maybeSingle();

  if (error) {
    console.error('[CASES] Erro ao verificar conversa:', error.message);
    return { valid: false, status: 500, error: 'Erro ao verificar conversa' };
  }

  if (!data) {
    return { valid: false, status: 404, error: 'Conversa nao encontrada' };
  }

  if (expectedOfficeId && (!data.office_id || data.office_id !== expectedOfficeId)) {
    return { valid: false, status: 403, error: 'A conversa não possui escritório válido ou pertence a outro escritório' };
  }

  const status = (data.client_status || '').toLowerCase().trim();
  if (INACTIVE_CLIENT_STATUSES.includes(status) || !ACTIVE_CLIENT_STATUSES.includes(status)) {
    return { valid: false, status: 400, error: 'Conversa nao esta ativa' };
  }

  return { valid: true };
}

function feeReminderKey(caseId) {
  return `case-fee-due:${caseId}`;
}

function shouldHaveFeeReminder(caseItem) {
  const fee = parseCaseFee(caseItem);
  const financials = getCaseFeeFinancials(caseItem);
  return Boolean(
    fee.fee_notify_due &&
    financials.contractual.next_due_date &&
    financials.contractual.open > 0
  );
}

async function syncCaseFeeReminder(caseItem, user) {
  if (!caseItem?.id || !caseItem?.office_id) return { synced: false, warning: 'fee_reminder_missing_scope' };

  const fee = parseCaseFee(caseItem);
  const financials = getCaseFeeFinancials(caseItem);
  const key = feeReminderKey(caseItem.id);
  const active = shouldHaveFeeReminder(caseItem);

  try {
    const { data: existing, error: existingError } = await supabase
      .from('tasks')
      .select('id, status')
      .eq('office_id', caseItem.office_id)
      .eq('idempotency_key', key)
      .maybeSingle();

    if (existingError) throw existingError;

    if (active) {
      const payload = {
        title: `Cobrança de Honorários — ${caseItem.title}`,
        description: `Vencimento de honorários agendado para ${financials.contractual.next_due_date}. Saldo contratual: R$ ${financials.contractual.open || 'a apurar'}.`,
        case_id: caseItem.id,
        office_id: caseItem.office_id,
        user_id: user?.id || null,
        due_date: financials.contractual.next_due_date,
        priority: 'alta',
        status: 'pendente',
        done: false,
        idempotency_key: key
      };

      if (existing?.id) {
        if (existing.status !== 'cancelada') {
          const { error } = await supabase
            .from('tasks')
            .update({
              title: payload.title,
              description: payload.description,
              due_date: payload.due_date,
              priority: 'alta',
              status: 'pendente',
              done: false,
              updated_at: new Date().toISOString()
            })
            .eq('id', existing.id);
          if (error) throw error;
        }
      } else {
        const { error } = await supabase.from('tasks').insert(payload);
        if (error && error.code !== '23505') throw error;
      }
    } else if (existing?.id && ['pendente', 'em_andamento'].includes(existing.status)) {
      const { error } = await supabase
        .from('tasks')
        .update({
          status: 'cancelada',
          done: false,
          cancellation_reason: fee.fee_paid ? 'Honorários recebidos' : 'Alerta de honorários desativado',
          resolved_by: user?.id || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', existing.id);
      if (error) throw error;
    }

    return { synced: true };
  } catch (error) {
    logger('warn', 'CASE_FEE_REMINDER_SYNC_FAILED', { caseId: caseItem.id, errorCode: error.code || 'sync_failed' });
    return { synced: false, warning: 'fee_reminder_sync_failed' };
  }
}

async function hasPendingOperations(caseId) {
  const { data: requests } = await supabase
    .from('document_checklist_requests')
    .select('id, status')
    .eq('case_id', caseId)
    .in('status', ['draft', 'sent', 'resent']);

  const { data: routines } = await supabase
    .from('routine_executions')
    .select('id, status')
    .eq('case_id', caseId)
    .in('status', ['pending', 'in_progress']);

  return { requests: requests || [], routines: routines || [] };
}

function buildFiltersHash(filters) {
  const ordered = Object.keys(filters)
    .sort()
    .reduce((acc, key) => {
      if (filters[key]) acc[key] = filters[key];
      return acc;
    }, {});
  return JSON.stringify(ordered);
}

async function handleGet(req, res) {
  const { id, conversation_id, status, priority, legal_area, municipality, process_number, court, procedural_step } = req.query;
  const user = req.user;
  const officeId = (req.user?.is_master && req.query?.office_id) || (typeof getTenantOfficeId === 'function' ? getTenantOfficeId(req) : null) || req.user?.office_id || getDefaultOfficeId();

  try {
    const visibilityScope = await getCaseVisibilityScope(supabase, user, officeId);
    if (id) {
      const detailKey = `cases:detail:${officeId}:${user.role}:${user.id}:${id}`;
      const cached = getCache(detailKey);
      if (cached) {
        if (!req.user?.is_master && cached.office_id !== officeId) {
          return res.status(403).json({ error: 'Acesso não autorizado' });
        }
        if (!isCaseVisibleToUser(cached, user)) {
          return res.status(403).json({ error: 'Acesso não autorizado' });
        }
        return res.status(200).json(cached);
      }

      const selectClause = '*, conversations(assigned_user_id)';

      const { data, error } = await supabase
        .from('cases')
        .select(selectClause)
        .eq('id', id)
        .eq('office_id', officeId)
        .maybeSingle();

      if (error || !data) {
        return res.status(403).json({ error: 'Acesso não autorizado' });
      }

      if (!isCaseVisibleToUser(data, user)) {
        return res.status(403).json({ error: 'Acesso não autorizado' });
      }

      setCache(detailKey, data, CACHE_TTL_DETAIL);
      return res.status(200).json(data);
    }

    if (conversation_id) {
      const { data: conv, error: convError } = await supabase
        .from('conversations')
        .select('id, assigned_user_id, office_id')
        .eq('id', conversation_id)
        .maybeSingle();

      if (convError || !conv) {
        return res.status(404).json({ error: 'Conversa não encontrada' });
      }

      if (!req.user?.is_master && conv.office_id !== officeId) {
        return res.status(403).json({ error: 'Acesso não autorizado' });
      }
    }

    const filters = { office_id: officeId, conversation_id, status, priority, legal_area, municipality, process_number, court, procedural_step };
    const listKey = `cases:list:${officeId}:${user.id}:${buildFiltersHash(filters)}`;
    const cachedList = getCache(listKey);
    if (cachedList) {
      return res.status(200).json(cachedList);
    }

    const selectClause = '*, conversations(assigned_user_id)';

    let query = supabase
      .from('cases')
      .select(selectClause)
      .eq('office_id', officeId);

    query = applyCaseVisibilityScope(query, visibilityScope);

    if (conversation_id) query = query.eq('conversation_id', conversation_id);
    if (status) query = query.eq('status', status);
    if (priority) query = query.eq('priority', priority);
    if (municipality) query = query.eq('municipality', municipality);
    if (process_number) query = query.ilike('process_number', `%${process_number}%`);
    if (court) query = query.eq('court', court);
    if (procedural_step) query = query.eq('procedural_step', procedural_step);

    query = query.order('deadline_date', { ascending: true, nullsFirst: false });

    const { data, error } = await query;

    if (error) throw error;

    // legal_area é texto livre no cadastro — compara via normalizeLegalArea para casar variantes
    const wantedArea = normalizeLegalArea(legal_area);
    const result = wantedArea
      ? (data || []).filter((row) => normalizeLegalArea(row.legal_area) === wantedArea)
      : (data || []);
    setCache(listKey, result, CACHE_TTL_LIST);
    return res.status(200).json(result);
  } catch (error) {
    console.error('[CASES] Erro ao listar casos:', error);
    return res.status(500).json({ error: 'Erro ao listar casos' });
  }
}

async function handlePost(req, res) {
  const start = Date.now();
  const {
    conversation_id,
    title,
    legal_area,
    case_type,
    municipality,
    agency,
    client_role,
    status,
    priority,
    deadline_date,
    deadline_type,
    notes,
    office_id,
    idempotency_key
  } = req.body;
  const userId = req.user?.id;

  logger('info', 'CASE_CREATE_START', { userId, conversationId: conversation_id });

  const userRole = req.user?.role;
  if (userRole !== 'admin' && userRole !== 'advogado') {
    logger('warn', 'CASE_CREATE_FORBIDDEN', { userId, httpStatus: 403 });
    return res.status(403).json({ error: 'Apenas admin e advogado podem criar casos' });
  }

  if (!title) {
    logger('warn', 'CASE_CREATE_VALIDATION', { userId, httpStatus: 400, errorCode: 'TITLE_MISSING' });
    return res.status(400).json({ error: 'Título do caso é obrigatório' });
  }
  if (status === 'encerrado' || status === 'arquivado') {
    return res.status(400).json({ error: 'Crie o caso ativo antes de encerrá-lo ou arquivá-lo.' });
  }

  const targetOfficeId = (req.user?.is_master && req.body?.office_id)
    ? req.body.office_id
    : ((typeof getTenantOfficeId === 'function' ? getTenantOfficeId(req) : null) || req.user?.office_id || getDefaultOfficeId());

  try {
    if (conversation_id) {
      const convCheck = await validateConversation(conversation_id, targetOfficeId);
      if (!convCheck.valid) {
        logger('warn', 'CASE_CREATE_CONVERSATION_INVALID', { userId, conversationId: conversation_id, httpStatus: convCheck.status, errorCode: convCheck.error });
        return res.status(convCheck.status).json({ error: convCheck.error });
      }

      const { data: existingCases, error: checkError } = await supabase
        .from('cases')
        .select('id, status, title')
        .eq('conversation_id', conversation_id)
        .neq('status', 'encerrado')
        .neq('status', 'arquivado');

      if (checkError) {
        console.error('[CASES] Erro ao verificar casos existentes:', checkError);
      } else if (existingCases && existingCases.length > 0) {
        logger('warn', 'CASE_CREATE_CONFLICT', { userId, conversationId: conversation_id, httpStatus: 409 });
        return res.status(409).json({
          error: 'Esta conversa já possui um caso ativo vinculado',
          existingCase: existingCases[0]
        });
      }
    }
    const processData = {};
    for (const field of PROCESS_FIELDS) {
      const sanitized = sanitizeProcessField(field, req.body?.[field]);
      if (sanitized.error) {
        logger('warn', 'CASE_CREATE_VALIDATION', { userId, httpStatus: 400, errorCode: 'INVALID_PROCESS_FIELD', field });
        return res.status(400).json({ error: sanitized.error });
      }
      processData[field] = sanitized.value;
    }

    let feeManagementInsert = {};
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'fee_management')) {
      const feeManagement = mergeFeeManagementConfig({}, req.body.fee_management);
      if (feeManagement.error) {
        return res.status(400).json({ error: feeManagement.error });
      }
      feeManagementInsert = feeManagement.value;
    }

    const insertData = {
      conversation_id: conversation_id || null,
      title,
      legal_area: legal_area || null,
      case_type: case_type || null,
      municipality: municipality || null,
      agency: agency || null,
      client_role: client_role || null,
      status: status || 'prospect',
      priority: priority || 'media',
      deadline_date: deadline_date || null,
      deadline_type: deadline_type || null,
      notes: notes || null,
      office_id: targetOfficeId,
      idempotency_key: idempotency_key || null,
      fee_management: feeManagementInsert,
      ...processData
    };

    const { data, error } = await supabase
      .from('cases')
      .insert(insertData)
      .select()
      .single();

    if (error) {
      const isIdempotencyConflict = error.code === '23505' && idempotency_key;
      if (isIdempotencyConflict) {
        const { data: existingCase, error: existingError } = await supabase
          .from('cases')
          .select('*')
          .eq('office_id', targetOfficeId)
          .eq('idempotency_key', idempotency_key)
          .maybeSingle();
        if (!existingError && existingCase) {
          const reminderSync = await syncCaseFeeReminder(existingCase, req.user);
          return res.status(200).json(reminderSync.warning ? { ...existingCase, warning: reminderSync.warning } : existingCase);
        }
      }
      logger('error', 'CASE_CREATE_ERROR', { userId, httpStatus: 400, errorCode: 'DB_ERROR', durationMs: Date.now() - start });
      return res.status(400).json({
        error: 'Não foi possível criar o caso. Verifique os dados e tente novamente.'
      });
    }

    clearCacheByPrefix('cases:list:');
    clearCacheByPrefix('cases:detail:');

    const reminderSync = await syncCaseFeeReminder(data, req.user);
    incrementMetric('cases', 'create');
    if (conversation_id) incrementMetric('cases', 'link');
    logger('info', 'CASE_CREATE_SUCCESS', { userId, caseId: data.id, httpStatus: 201, durationMs: Date.now() - start });
    return res.status(201).json(reminderSync.warning ? { ...data, warning: reminderSync.warning } : data);
  } catch (error) {
    logger('error', 'CASE_CREATE_ERROR', { userId, httpStatus: 500, durationMs: Date.now() - start });
    return res.status(500).json({
      error: 'Erro ao criar caso. Tente novamente em instantes.'
    });
  }
}

async function handlePatch(req, res) {
  const start = Date.now();
  const { id } = req.query;
  const updates = req.body;
  const userId = req.user?.id;
  const conversationId = updates?.conversation_id;

  logger('info', 'CASE_UPDATE_START', { userId, caseId: id, conversationId });

  const userRole = req.user?.role;
  if (userRole !== 'admin' && userRole !== 'advogado') {
    logger('warn', 'CASE_UPDATE_FORBIDDEN', { userId, caseId: id, httpStatus: 403 });
    return res.status(403).json({ error: 'Apenas admin e advogado podem atualizar casos' });
  }

  if (!id) {
    logger('warn', 'CASE_UPDATE_VALIDATION', { userId, httpStatus: 400, errorCode: 'ID_MISSING' });
    return res.status(400).json({ error: 'ID do caso é obrigatório' });
  }

  try {
    if (updates.conversation_id === null || updates.conversation_id === '') {
      const { requests, routines } = await hasPendingOperations(id);
      if (requests.length > 0 || routines.length > 0) {
        logger('warn', 'CASE_UNLINK_CONVERSATION_BLOCKED_PENDING_OPS', { userId, caseId: id, httpStatus: 409, pendingRequests: requests.length, pendingRoutines: routines.length });
        return res.status(409).json({
          error: 'Nao e possivel remover a conversa. Existem solicitacoes de documento ou rotinas pendentes para este caso.',
          pendingRequests: requests.length,
          pendingRoutines: routines.length
        });
      }
    }

    if (conversationId) {
      const { data: targetCaseRow } = await supabase
        .from('cases')
        .select('office_id')
        .eq('id', id)
        .maybeSingle();
      if (!targetCaseRow) {
        return res.status(404).json({ error: 'Caso não encontrado' });
      }
      const tenantOfficeIdForCheck = typeof getTenantOfficeId === 'function' ? getTenantOfficeId(req) : (req.user?.office_id || null);
      if (!req.user?.is_master && tenantOfficeIdForCheck && targetCaseRow.office_id !== tenantOfficeIdForCheck) {
        return res.status(403).json({ error: 'Acesso não autorizado' });
      }
      const convCheck = await validateConversation(conversationId, targetCaseRow.office_id);
      if (!convCheck.valid) {
        logger('warn', 'CASE_UPDATE_CONVERSATION_INVALID', { userId, caseId: id, conversationId, httpStatus: convCheck.status, errorCode: convCheck.error });
        return res.status(convCheck.status).json({ error: convCheck.error });
      }

      const { data: existingCases, error: checkError } = await supabase
        .from('cases')
        .select('id, status, title')
        .eq('conversation_id', conversationId)
        .neq('status', 'encerrado')
        .neq('status', 'arquivado')
        .neq('id', id);

      if (checkError) {
        console.error('[CASES] Erro ao verificar casos existentes:', checkError);
      } else if (existingCases && existingCases.length > 0) {
        logger('warn', 'CASE_UPDATE_CONFLICT', { userId, caseId: id, conversationId, httpStatus: 409 });
        return res.status(409).json({
          error: 'A conversa de destino já possui um caso ativo vinculado',
          existingCase: existingCases[0]
        });
      }
    }
    // Busca unica do registro atual para merge de fee_management e preservacao
    // dos metadados auditaveis de recebimento em notes (triggers 093/095).
    let existingCaseRow = null;
    if (Object.prototype.hasOwnProperty.call(updates, 'fee_management') || Object.prototype.hasOwnProperty.call(updates, 'notes')) {
      const tenantOfficeForRow = typeof getTenantOfficeId === 'function' ? getTenantOfficeId(req) : (req.user?.office_id || null);
      let existingRowQuery = supabase
        .from('cases')
        .select('id, notes, fee_management, office_id')
        .eq('id', id);
      if (tenantOfficeForRow && !req.user?.is_master) existingRowQuery = existingRowQuery.eq('office_id', tenantOfficeForRow);
      const { data: row, error: rowError } = await existingRowQuery.maybeSingle();
      if (rowError) throw rowError;
      if (!row) return res.status(403).json({ error: 'Caso não encontrado neste escritório.' });
      existingCaseRow = row;
    }

    const sanitizedUpdates = {};
    for (const field of CASE_UPDATABLE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(updates, field)) continue;
      if (PROCESS_FIELDS.includes(field)) {
        const sanitized = sanitizeProcessField(field, updates[field]);
        if (sanitized.error) {
          logger('warn', 'CASE_UPDATE_VALIDATION', { userId, caseId: id, httpStatus: 400, errorCode: 'INVALID_PROCESS_FIELD', field });
          return res.status(400).json({ error: sanitized.error });
        }
        sanitizedUpdates[field] = sanitized.value;
      } else if (field === 'fee_management') {
        const feeManagement = mergeFeeManagementConfig(existingCaseRow.fee_management, updates.fee_management);
        if (feeManagement.error) {
          return res.status(400).json({ error: feeManagement.error });
        }
        sanitizedUpdates[field] = feeManagement.value;
      } else if (field === 'notes') {
        sanitizedUpdates[field] = preserveCaseFeeReceiptMetadata(existingCaseRow.notes, updates.notes);
      } else {
        sanitizedUpdates[field] = updates[field];
      }
    }

    if (Object.keys(sanitizedUpdates).length === 0) {
      logger('warn', 'CASE_UPDATE_VALIDATION', { userId, caseId: id, httpStatus: 400, errorCode: 'NO_FIELDS' });
      return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
    }

    const tenantOfficeId = typeof getTenantOfficeId === 'function' ? getTenantOfficeId(req) : (req.user?.office_id || null);
    if (sanitizedUpdates.status === 'encerrado' || sanitizedUpdates.status === 'arquivado') {
      const { data: currentCase, error: currentError } = await supabase
        .from('cases')
        .select('id, status, office_id')
        .eq('id', id)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!currentCase || (!req.user?.is_master && (!tenantOfficeId || currentCase.office_id !== tenantOfficeId))) {
        return res.status(403).json({ error: 'Caso não encontrado neste escritório.' });
      }
      if (currentCase.status !== 'encerrado' && currentCase.status !== 'arquivado') {
        return res.status(409).json({ error: 'Use a revisão transacional de tarefas para encerrar o caso.' });
      }
    }

    let updateQuery = supabase
      .from('cases')
      .update(sanitizedUpdates)
      .eq('id', id);

    if (tenantOfficeId && !req.user?.is_master) {
      updateQuery = updateQuery.eq('office_id', tenantOfficeId);
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'expected_deadline_date') && updates.expected_deadline_date !== undefined) {
      updateQuery = updates.expected_deadline_date === null
        ? updateQuery.is('deadline_date', null)
        : updateQuery.eq('deadline_date', updates.expected_deadline_date);
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'expected_deadline_type') && updates.expected_deadline_type !== undefined) {
      updateQuery = updates.expected_deadline_type === null
        ? updateQuery.is('deadline_type', null)
        : updateQuery.eq('deadline_type', updates.expected_deadline_type);
    }

    const { data, error } = await updateQuery
      .select()
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      const deadlineGuarded = (Object.prototype.hasOwnProperty.call(updates, 'expected_deadline_date') && updates.expected_deadline_date !== undefined) ||
        (Object.prototype.hasOwnProperty.call(updates, 'expected_deadline_type') && updates.expected_deadline_type !== undefined);
      logger('warn', 'CASE_UPDATE_PRECONDITION_FAILED', { userId, caseId: id, httpStatus: 409, deadlineGuarded });
      return res.status(409).json({
        error: deadlineGuarded
          ? 'Este prazo foi alterado por outro usuário enquanto você editava. Suas alterações não foram salvas; atualize os dados antes de tentar novamente.'
          : 'O registro não foi alterado porque já foi modificado por outro usuário ou não pertence ao seu escritório.'
      });
    }

    clearCacheByPrefix('cases:list:');
    clearCacheByPrefix('cases:detail:');

    if (conversationId) {
      incrementMetric('cases', 'link');
      logger('info', 'CASE_LINK_CONVERSATION_SUCCESS', { userId, caseId: id, conversationId, httpStatus: 200, durationMs: Date.now() - start });
    } else if (conversationId === null) {
      incrementMetric('cases', 'unlink');
      logger('info', 'CASE_UNLINK_CONVERSATION_SUCCESS', { userId, caseId: id, httpStatus: 200, durationMs: Date.now() - start });
    } else {
      incrementMetric('cases', 'update');
      logger('info', 'CASE_UPDATE_SUCCESS', { userId, caseId: id, httpStatus: 200, durationMs: Date.now() - start });
    }

    const reminderSync = await syncCaseFeeReminder(data, req.user);

    const CALENDAR_EVENT_FIELDS = ['title', 'deadline_date', 'case_type', 'legal_area', 'municipality', 'priority'];
    const calendarWarnings = CALENDAR_EVENT_FIELDS.some((f) => Object.prototype.hasOwnProperty.call(sanitizedUpdates, f))
      ? (await autoResyncSyncedEvents({ supabaseAdmin: supabase, eventId: id, internalTable: 'cases', internalEvent: data })).warnings
      : [];

    const warnings = [...(reminderSync.warning ? [reminderSync.warning] : []), ...calendarWarnings];
    return res.status(200).json(warnings.length ? { ...data, warning: warnings.join(' ') } : data);
  } catch (error) {
    logger('error', 'CASE_UPDATE_ERROR', { userId, caseId: id, httpStatus: 500, durationMs: Date.now() - start });
    return res.status(500).json({ error: 'Erro ao atualizar caso' });
  }
}
