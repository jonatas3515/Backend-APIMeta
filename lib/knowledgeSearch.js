import { supabaseServer } from './supabaseServer';
import { safeLog } from './safeLogger';
import { expandQuery } from './knowledgeQueryExpansion';

const STOPWORDS = new Set([
  'a','o','as','os','um','uma','uns','umas','de','da','do','das','dos','e','em','no','na','nos','nas','por','para','com','como','mais','menos','muito','pouco','se','sem','sob','sobre','entre','ate','antes','depois','durante','so','que','quem','qual','quais','cujo','cuja','este','esta','estes','estas','esse','essa','esses','essas','aquele','aquela','aqueles','aquelas','isto','isso','aquilo','meu','minha','meus','minhas','teu','tua','teus','tuas','seu','sua','seus','suas','nosso','nossa','nossos','nossas','me','mim','te','ti','ele','ela','eles','elas','nos','vos','lhes','lhe','lhe','la','aqui','agora','hoje','ontem','amanha','ja','ainda','so','somente','talvez','deve','dever','deveria','pode','poder','posso','ser','estar','ter','haver','fazer','dar','dizer','ver','ir','vir','sair','chegar','ficar','passar','voltar','entrar','comecar','acabar','terminar','continuar','parecer','achar','sendo','sido','gere','gerar','rascunho','inicial','peticao','petição','dê','me','nos','favor','obrigado','obrigada','fico','grato','gostaria','poderia','pode','faca','faz','diga','meu','minha','nossa','sua','qualquer','todos','todas','todo','toda','cada','tanto','tanta','sempre','nunca','jamais','nem','tambem','ou','mas','porem','contudo','entretanto','logo','portanto','assim','pois','porque','porquê','quando','onde','quanto','quantos','exemplo','tipo','dessa','desse','daquele','disto','disso','daquilo','nele','nela','dele','dela','pro','pra','pros','pras'
]);

function cleanText(text) {
  return (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function extractKeywords(query) {
  if (!query) return '';
  const normalized = cleanText(query);
  const tokens = normalized.match(/[\p{L}]+/gu) || [];
  const keywords = tokens
    .map(t => t.normalize('NFC'))
    .filter(t => t.length >= 3 && !STOPWORDS.has(t));
  if (keywords.length === 0) {
    return query.trim().toLowerCase().replace(/\s+/g, ' ').trim();
  }
  return keywords.join(' ');
}

export async function searchKnowledge({ query, status = 'aprovado', area = null, tribunal = null, type = null, limit = 8, minRank = 0, officeId = null }) {
  if (!supabaseServer) {
    throw new Error('Cliente Supabase do servidor não configurado');
  }

  if (status !== 'aprovado') {
    throw new Error('Apenas documentos aprovados podem ser consultados');
  }

  const expandedQuery = expandQuery(query);
  const searchQuery = extractKeywords(expandedQuery);

  const { data, error } = await supabaseServer.rpc('search_knowledge', {
    search_query: searchQuery,
    filter_status: status,
    filter_area: area,
    filter_tribunal: tribunal,
    filter_type: type
  });

  // Isolamento multi-escritório: a RPC search_knowledge não recebe office_id,
  // então o filtro é aplicado aqui — nenhum chunk/documento de outro
  // escritório pode entrar no contexto da IA nem nas fontes retornadas.
  let rows = data || [];
  if (officeId) {
    const docIds = [...new Set(rows.map((r) => r.document_id).filter(Boolean))];
    if (docIds.length > 0) {
      const { data: docOffices } = await supabaseServer
        .from('knowledge_documents')
        .select('id, office_id')
        .in('id', docIds);
      const allowed = new Set((docOffices || []).filter((d) => d.office_id === officeId).map((d) => d.id));
      rows = rows.filter((r) => allowed.has(r.document_id));
    } else {
      rows = [];
    }
  }

  const minRankValue = parseFloat(minRank) || 0;
  const results = rows
    .filter(r => (r.rank || 0) >= minRankValue)
    .slice(0, limit);
  const uniqueDocs = [...new Map(results.map(r => [r.document_id, {
    document_id: r.document_id,
    title: r.title,
    type: r.doc_type,
    area: r.area,
    tribunal: r.tribunal,
    tags: r.tags
  }])).values()];

  safeLog('info', 'knowledge_search', {
    rawQueryLength: query?.length,
    expandedQueryLength: expandedQuery?.length,
    searchQueryLength: searchQuery?.length,
    status,
    area,
    tribunal,
    type,
    limit,
    minRank: minRankValue,
    resultCount: results.length,
    documentCount: uniqueDocs.length,
    hasError: !!error
  });

  if (error) throw error;

  return { results, documents: uniqueDocs };
}
