const FEATURE_LABELS = {
  calendario: 'Calendário Jurídico',
  processos: 'Gestão de Processos',
  clientes: 'Gestão de Clientes',
  tarefas: 'Tarefas e Prazos',
  financeiro: 'Controle Financeiro',
  relatorios: 'Relatórios e Análises',
  whatsapp: 'Atendimento WhatsApp',
  ia: 'Assistente IA',
  zapsign: 'Assinatura Eletrônica',
  api: 'Integração API',
  multi_usuarios: 'Múltiplos Usuários',
  ai_decision_trial: '3 análises grátis com IA'
};

export function formatFeatureLabel(feature) {
  const label = String(feature || '').trim();
  if (!label) return '';
  const key = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return FEATURE_LABELS[key] || label;
}
