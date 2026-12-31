import { createClient } from '@supabase/supabase-js';
import { fetchComunicacoes, parseOabList } from '@/lib/djenClient';
import { sendOfficeNotification } from '@/lib/officeNotify';
import { safeLog, safeError } from '@/lib/safeLogger';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const CRON_SECRET = process.env.CRON_SECRET;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

// Busca comunicações de ontem e hoje — a re-lê de ontem cobre dias em que o
// cron não rodou; a deduplicação por comunicacao_id evita reprocessar.
function dateOnlyBR(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export default async function handler(req, res) {
  const authHeader = req.headers.authorization || '';
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: 'Não autorizado' });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    const { data: offices, error: offErr } = await supabase
      .from('office_assistant_settings')
      .select('office_id, djen_oab_number, djen_oab_uf, whatsapp_alerts_phone')
      .eq('djen_sync_enabled', true)
      .not('djen_oab_number', 'is', null);
    if (offErr) throw offErr;

    const results = [];
    const dataInicio = dateOnlyBR(-1);
    const dataFim = dateOnlyBR(0);

    for (const office of offices || []) {
      const oabs = parseOabList(office.djen_oab_number, office.djen_oab_uf);
      if (!oabs.length) continue;

      // Uma busca por OAB cadastrada — comunicações que citam mais de uma
      // caem no dedupe por comunicacao_id.
      let items = [];
      for (const oab of oabs) {
        const page1 = await fetchComunicacoes({
          numeroOab: oab.numero,
          ufOab: oab.uf || undefined,
          dataInicio,
          dataFim,
          itensPorPagina: 100,
          pagina: 1
        });

        if (page1.status !== 'success') {
          results.push({ office: office.office_id, oab: oab.numero, status: page1.status, error: page1.error });
          continue;
        }

        let oabItems = page1.items;
        // Paginação: até 3 páginas (300 comunicações/dia por OAB é muito acima do real)
        for (let p = 2; p <= 3 && page1.count > oabItems.length; p++) {
          const next = await fetchComunicacoes({
            numeroOab: oab.numero, ufOab: oab.uf || undefined,
            dataInicio, dataFim, itensPorPagina: 100, pagina: p
          });
          if (next.status !== 'success') break;
          oabItems = oabItems.concat(next.items);
        }
        items = items.concat(oabItems);
      }

      // Deduplicação pré-insert entre OABs do mesmo escritório
      const seen = new Set();
      items = items.filter((i) => (seen.has(i.comunicacao_id) ? false : (seen.add(i.comunicacao_id), true)));

      // Match com processos monitorados/casos do escritório
      const procNumbers = [...new Set(items.map((i) => i.numero_processo_normalized).filter(Boolean))];
      let caseMap = {};
      if (procNumbers.length) {
        const { data: procs } = await supabase
          .from('case_processes')
          .select('id, case_id, process_number_normalized')
          .eq('office_id', office.office_id)
          .in('process_number_normalized', procNumbers);
        for (const p of procs || []) caseMap[p.process_number_normalized] = p;
      }

      const rows = items.map((i) => ({
        office_id: office.office_id,
        comunicacao_id: i.comunicacao_id,
        numero_comunicacao: i.numero_comunicacao,
        data_disponibilizacao: i.data_disponibilizacao,
        sigla_tribunal: i.sigla_tribunal,
        tipo_comunicacao: i.tipo_comunicacao,
        nome_orgao: i.nome_orgao,
        numero_processo: i.numero_processo,
        numero_processo_normalized: i.numero_processo_normalized || null,
        nome_classe: i.nome_classe,
        meio: i.meio,
        texto: i.texto,
        link: i.link,
        hash: i.hash,
        destinatarios: i.destinatarios,
        advogados: i.advogados,
        case_id: caseMap[i.numero_processo_normalized]?.case_id || null,
        case_process_id: caseMap[i.numero_processo_normalized]?.id || null
      }));

      let inserted = 0;
      if (rows.length) {
        // upsert com ignoreDuplicates: só linhas realmente novas retornam
        const { data: saved, error: insErr } = await supabase
          .from('djen_comunicacoes')
          .upsert(rows, { onConflict: 'office_id,comunicacao_id', ignoreDuplicates: true })
          .select('id, comunicacao_id, tipo_comunicacao, numero_processo, sigla_tribunal, link, data_disponibilizacao');
        if (insErr) safeError('djen_sync_insert_error', insErr, { officeId: office.office_id });
        inserted = saved?.length || 0;

        if (inserted > 0) {
          await notifyOffice(supabase, office, saved);
        }
      }

      results.push({ office: office.office_id, fetched: items.length, inserted });
    }

    safeLog('djen_sync_done', { offices: results.length });
    return res.status(200).json({ success: true, results });
  } catch (error) {
    safeError('djen_sync_error', error, {});
    return res.status(500).json({ error: 'Erro interno' });
  }
}

async function notifyOffice(supabase, office, saved) {
  try {
    const phone = String(office.whatsapp_alerts_phone || '').replace(/\D/g, '');
    if (!phone) return;
    const list = saved.slice(0, 6).map((c) => {
      const d = c.data_disponibilizacao
        ? c.data_disponibilizacao.split('-').reverse().join('/')
        : '';
      return `• *${c.tipo_comunicacao || 'Comunicação'}* — ${c.sigla_tribunal || ''}\n  Processo ${c.numero_processo || 's/ número'}\n  ${d}${c.link ? `\n  ${c.link}` : ''}`;
    }).join('\n\n');
    const extra = saved.length > 6 ? `\n\n…e mais ${saved.length - 6} publicações.` : '';
    const text = `⚖️ *Intimações publicadas no DJE*\n\n${list}${extra}\n\nVeja a lista completa no painel (Casos → Intimações DJE).`;
    await sendOfficeNotification({ officeId: office.office_id, phone, text });
  } catch (e) {
    safeError('djen_sync_notify_error', e, { officeId: office.office_id });
  }
}
