import { createClient } from '@supabase/supabase-js';
import { verifyAuthAndGetUser, isMasterAdmin } from '@/lib/auth';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

export default async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    // Todos os métodos requerem autenticação
    const { profile } = await verifyAuthAndGetUser(req);

    if (req.method === 'GET') {
      return handleGet(req, res, profile);
    } else if (req.method === 'POST') {
      return handlePost(req, res, profile);
    } else if (req.method === 'PATCH') {
      return handleMutation(req, res, profile);
    } else if (req.method === 'DELETE') {
      return handleMutation(req, res, profile);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    console.error('[USERS] request_failed:', error.message);
    return res.status(401).json({ error: error.message });
  }
}

async function handleGet(req, res, profile) {
  // Admin vê os usuários do seu escritório; advogado vê estagiários do seu escritório; estagiário não vê nada
  if (profile.role === 'estagiario') {
    return res.status(403).json({ error: 'Acesso negado' });
  }

  const officeId = (profile.is_master && req.query.office_id)
    ? req.query.office_id
    : (profile.office_id || profile.office?.id || '00000000-0000-0000-0000-000000000001');

  let query = supabase.from('users').select('id, name, email, role, is_active, is_master, created_at, auth_user_id, office_id');

  // Cada admin/advogado vê ESTRITAMENTE os integrantes do seu próprio escritório
  query = query.eq('office_id', officeId);

  if (profile.role === 'advogado') {
    // Advogado vê apenas estagiários
    query = query.eq('role', 'estagiario');
  }

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) throw error;

  return res.status(200).json(data || []);
}

async function handlePost(req, res, profile) {
  const { name, email, role, password } = req.body;

  const normalizedName = typeof name === 'string' ? name.trim() : '';
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedName || normalizedName.length > 150 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      typeof password !== 'string' || password.length < 8 || !role) {
    return res.status(400).json({ error: 'Nome, email, papel e senha são obrigatórios' });
  }

  // Valida permissões de criação
  if (profile.role === 'estagiario') {
    return res.status(403).json({ error: 'Acesso negado: estagiários não podem cadastrar membros.' });
  }

  if (profile.role === 'advogado' && role !== 'estagiario') {
    return res.status(403).json({ error: 'Advogados só podem cadastrar estagiários.' });
  }

  if (profile.role === 'admin' && !profile.is_master && !['advogado', 'estagiario'].includes(role)) {
    return res.status(403).json({ error: 'Administradores podem cadastrar apenas advogados e estagiários.' });
  }

  if (!['admin', 'advogado', 'estagiario'].includes(role)) {
    return res.status(400).json({ error: 'Papel inválido' });
  }
  const { data: existing, error: existingError } = await supabase
    .from('users').select('id').ilike('email', normalizedEmail).maybeSingle();
  if (existingError) return res.status(500).json({ error: 'Falha ao conferir cadastro existente.' });
  if (existing) return res.status(409).json({ error: 'E-mail já vinculado a um usuário. Edite ou reative a conta existente.' });

  let authUserId = null;
  let createdUserId = null;
  try {
    // 1. Cria usuário no Supabase Auth
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
      user_metadata: { name: normalizedName }
    });

    if (authError) {
      if (authError.message.includes('already been registered')) {
        return res.status(409).json({ error: 'Email já cadastrado no Supabase Auth' });
      }
      throw authError;
    }

    authUserId = authData?.user?.id;
    if (!authUserId) throw new Error('Supabase Auth não retornou a conta criada.');

    const { data: inserted, error: insertError } = await supabase
      .from('users')
      .insert({ name: normalizedName, email: normalizedEmail, role, is_active: true, auth_user_id: authUserId, office_id: profile.office_id, is_master: false })
      .select('id')
      .single();
    if (insertError) throw insertError;
    if (!inserted?.id) throw new Error('O perfil do usuário não foi persistido.');
    createdUserId = inserted.id;
    const userId = inserted.id;

    // 3. Registra audit log
    const { error: auditError } = await supabase.rpc('log_audit', {
      p_user_id: profile.id,
      p_entity_type: 'user',
      p_entity_id: userId,
      p_action: 'create',
      p_new_value: `${normalizedName} (${normalizedEmail}) - ${role}`,
      p_details: JSON.stringify({ role, created_by: profile.email })
    });
    if (auditError) throw auditError;

    return res.status(201).json({
      success: true,
      message: 'Usuário criado com sucesso',
      user: {
        id: userId,
        name: normalizedName,
        email: normalizedEmail,
        role,
        auth_user_id: authUserId
      }
    });
  } catch (error) {
    if (createdUserId) {
      try { await supabase.from('users').delete().eq('id', createdUserId); } catch (_) {}
    }
    if (authUserId) {
      try { await supabase.auth.admin.deleteUser(authUserId); } catch (_) {}
    }
    console.error('[USERS] create_user_failed:', error.message);
    return res.status(500).json({ error: 'Não foi possível concluir o cadastro com auditoria.' });
  }
}

async function handleMutation(req, res, profile) {
  const { id, action, name, role, reason, expected_role, expected_active } = req.body || {};
  const operation = req.method === 'DELETE' ? 'disable' : action;
  if (!id || !['edit', 'disable', 'enable'].includes(operation) ||
      typeof expected_role !== 'string' || typeof expected_active !== 'boolean') {
    return res.status(400).json({ error: 'Ação ou versão do usuário inválida.' });
  }
  if (req.method === 'DELETE' && action && action !== 'disable') {
    return res.status(400).json({ error: 'Ação inválida para desligamento.' });
  }
  if (profile.role === 'estagiario') {
    return res.status(403).json({ error: 'Sem permissão para gerir usuários.' });
  }

  const { data: target, error: lookupError } = await supabase.from('users')
    .select('id, email, role, office_id, is_master, is_active, auth_user_id')
    .eq('id', id).maybeSingle();
  if (lookupError) return res.status(500).json({ error: 'Falha ao consultar usuário.' });
  if (!target) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if ((!profile.is_master && target.office_id !== profile.office_id) ||
      isMasterAdmin(target) || target.id === profile.id ||
      (profile.role === 'advogado' && target.role !== 'estagiario') ||
      (!profile.is_master && target.role === 'admin')) {
    return res.status(403).json({ error: 'Sem permissão para este usuário.' });
  }
  if (operation === 'edit' &&
      (typeof name !== 'string' || !name.trim() || name.trim().length > 150 ||
       !['admin', 'advogado', 'estagiario'].includes(role) ||
       (!profile.is_master && role === 'admin') ||
       (profile.role === 'advogado' && role !== 'estagiario'))) {
    return res.status(400).json({ error: 'Nome ou papel inválido.' });
  }
  if (operation !== 'edit' &&
      (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500)) {
    return res.status(400).json({ error: 'Justificativa é obrigatória.' });
  }
  if (target.role !== expected_role || target.is_active !== expected_active) {
    return res.status(409).json({ error: 'Usuário alterado. Recarregue a equipe.' });
  }

  try {
    // Unban first: if the database rejects reactivation, RLS still denies access.
    if (operation === 'enable' && target.auth_user_id) {
      const { error } = await supabase.auth.admin.updateUserById(
        target.auth_user_id, { ban_duration: 'none' }
      );
      if (error) throw error;
    }
    const { data, error } = await supabase.rpc('manage_office_user', {
      p_actor_id: profile.id,
      p_target_id: id,
      p_action: operation,
      p_name: operation === 'edit' ? name.trim() : null,
      p_role: operation === 'edit' ? role : null,
      p_expected_role: expected_role,
      p_expected_active: expected_active,
      p_reason: operation === 'edit' ? null : reason.trim()
    });
    if (error) {
      if (error.code === '40001') return res.status(409).json({ error: 'Usuário alterado. Recarregue a equipe.' });
      if (error.code === '42501') return res.status(403).json({ error: 'Sem permissão para este usuário.' });
      if (error.code === '23514') return res.status(400).json({ error: error.message });
      throw error;
    }
    if (!data || data.id !== id) throw new Error('Resposta inválida da gestão de usuários.');
    if (operation === 'disable' && target.auth_user_id) {
      const { error: banError } = await supabase.auth.admin.updateUserById(
        target.auth_user_id, { ban_duration: '876000h' }
      );
      if (banError) {
        return res.status(503).json({
          error: 'Usuário desativado no sistema, mas o bloqueio do login está pendente. Contate o suporte.',
          partial: true
        });
      }
    }
    return res.status(200).json(data);
  } catch (error) {
    console.error('[USERS] manage_user_failed:', error.message);
    return res.status(500).json({ error: 'Não foi possível atualizar o usuário.' });
  }
}
