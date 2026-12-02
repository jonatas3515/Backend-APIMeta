/**
 * Regra oficial de visibilidade de casos:
 * master/admin/advogado: todos os casos do escritório;
 * estagiário: casos atribuídos diretamente a ele ou cuja conversa esteja atribuída a ele.
 */
export function canSeeAllOfficeCases(user) {
  return Boolean(user?.is_master || user?.role === 'admin' || user?.role === 'advogado');
}

export async function getCaseVisibilityScope(supabase, user, officeId) {
  if (canSeeAllOfficeCases(user)) {
    return { restricted: false, userId: user?.id, conversationIds: [] };
  }

  const { data, error } = await supabase
    .from('conversations')
    .select('id')
    .eq('office_id', officeId)
    .eq('assigned_user_id', user.id);

  if (error) throw error;

  return {
    restricted: true,
    userId: user.id,
    conversationIds: (data || []).map((row) => row.id).filter(Boolean)
  };
}

export function applyCaseVisibilityScope(query, scope) {
  if (!scope?.restricted) return query;
  const clauses = [`assigned_user_id.eq.${scope.userId}`];
  if (scope.conversationIds?.length) {
    clauses.push(`conversation_id.in.(${scope.conversationIds.join(',')})`);
  }
  return query.or(clauses.join(','));
}

export function isCaseVisibleToUser(caseRow, user) {
  if (!caseRow || !user) return false;
  if (canSeeAllOfficeCases(user)) return true;
  return caseRow.assigned_user_id === user.id ||
    caseRow.conversations?.assigned_user_id === user.id;
}

export async function getVisibleCaseIds(supabase, user, officeId) {
  if (canSeeAllOfficeCases(user)) return null;
  const scope = await getCaseVisibilityScope(supabase, user, officeId);
  let query = supabase.from('cases').select('id').eq('office_id', officeId);
  query = applyCaseVisibilityScope(query, scope);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => row.id);
}
