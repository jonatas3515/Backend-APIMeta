import { withAuth, supabaseAdmin } from '@/lib/auth';
import { clearCacheByPrefix } from '@/lib/cache';
import logger from '@/lib/logger';

// A aba Modelos do painel admin gerencia a biblioteca GLOBAL da plataforma:
// linhas de document_templates com is_global=true, visíveis a todos os
// escritórios (somente master grava; escritórios têm leitura via /api/templates).

const TIPO_LABELS = {
  peticao_inicial: 'Petição Inicial',
  contestacao: 'Contestação',
  contrato: 'Contrato',
  procuracao: 'Procuração',
  recurso: 'Recurso',
  acordo: 'Acordo',
  outro: 'Outro'
};
const TIPO_FROM_LABEL = Object.fromEntries(
  Object.entries(TIPO_LABELS).map(([k, v]) => [v.toLowerCase(), k])
);

const MAX_NOME = 200;
const MAX_DESCRICAO = 2000;
const MAX_TEXTO = 100000;
const MAX_URL = 2000;

function toAdmin(m) {
  return {
    id: m.id,
    nome: m.name,
    tipo: TIPO_FROM_LABEL[String(m.case_type || '').toLowerCase()] || 'outro',
    area: m.legal_area || 'geral',
    descricao: m.description || '',
    link_arquivo: m.file_url || '',
    texto_base: m.template_text || '',
    ativo: m.is_active !== false,
    criado_em: m.created_at
  };
}

function extractPlaceholders(text) {
  const found = new Set();
  for (const match of String(text || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    found.add(match[1]);
  }
  return [...found];
}

function toRow(body, userId) {
  const nome = String(body?.nome || '').trim();
  const tipoLabel = TIPO_LABELS[body?.tipo] || TIPO_LABELS.outro;
  const texto = String(body?.texto_base || '');
  return {
    row: {
      name: nome.slice(0, MAX_NOME),
      description: String(body?.descricao || '').slice(0, MAX_DESCRICAO) || null,
      legal_area: String(body?.area || 'geral').slice(0, 100),
      case_type: tipoLabel,
      template_text: texto.slice(0, MAX_TEXTO),
      placeholders: extractPlaceholders(texto),
      file_url: String(body?.link_arquivo || '').slice(0, MAX_URL) || null,
      is_active: body?.ativo !== false,
      is_global: true,
      office_id: '00000000-0000-0000-0000-000000000001', // templates globais pertencem à matriz (NOT NULL)
      created_by: 'admin-master'
    },
    nome
  };
}

async function handler(req, res) {
  const userId = req.user?.id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });

  try {
    if (req.method === 'GET') {
      const { area, tipo } = req.query || {};
      let query = supabaseAdmin
        .from('document_templates')
        .select('*')
        .eq('is_global', true)
        .order('name', { ascending: true });

      if (area) query = query.eq('legal_area', area);
      if (tipo) query = query.eq('case_type', TIPO_LABELS[tipo] || tipo);

      const { data, error } = await query;
      if (error) throw error;
      return res.status(200).json({ modelos: (data || []).map(toAdmin) });
    }

    if (req.method === 'POST') {
      const { row, nome } = toRow(req.body, userId);
      if (!nome) return res.status(400).json({ error: 'Nome do modelo é obrigatório' });
      if (!row.template_text && !row.file_url) {
        return res.status(400).json({ error: 'Informe o texto-base ou o link do arquivo' });
      }

      const { data, error } = await supabaseAdmin
        .from('document_templates')
        .insert({ ...row, created_at: new Date().toISOString() })
        .select()
        .single();
      if (error) throw error;

      clearCacheByPrefix('templates:applicable:');
      return res.status(201).json({ success: true, modelo: toAdmin(data) });
    }

    if (req.method === 'PATCH' || req.method === 'PUT') {
      const { id, ...body } = req.body || {};
      if (!id) return res.status(400).json({ error: 'ID do modelo é obrigatório' });

      // Whitelist: só os campos editáveis da biblioteca global
      const { row } = toRow(body, userId);
      if (!row.name) return res.status(400).json({ error: 'Nome do modelo é obrigatório' });

      const { data, error } = await supabaseAdmin
        .from('document_templates')
        .update({ ...row, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('is_global', true) // nunca toca em templates de escritórios
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Modelo global não encontrado' });

      clearCacheByPrefix('templates:applicable:');
      return res.status(200).json({ success: true, modelo: toAdmin(data) });
    }

    if (req.method === 'DELETE') {
      const id = req.query.id || req.body?.id;
      if (!id) return res.status(400).json({ error: 'ID do modelo é obrigatório' });

      const { error } = await supabaseAdmin
        .from('document_templates')
        .delete()
        .eq('id', id)
        .eq('is_global', true); // protege templates dos escritórios
      if (error) throw error;

      clearCacheByPrefix('templates:applicable:');
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    logger('error', 'ADMIN_MODELOS_ERROR', { userId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao gerenciar modelos' });
  }
}

export default withAuth(handler, { requireMaster: true });
