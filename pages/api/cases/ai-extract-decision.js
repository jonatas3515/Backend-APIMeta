import { withAuth, supabaseAdmin } from '@/lib/auth';
import { askGeminiJson } from '@/lib/ai';
import { safeError } from '@/lib/safeLogger';
import { canAccessFeature } from '@/lib/plans';
import { sanitizeDecisionExtraction } from '@/lib/decisionTaskPolicy';

function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    return JSON.parse(candidate);
  } catch {}
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

const MATRIZ_IDENTITY = {
  officeLabel: 'NEVES & COSTA ADVOCACIA',
  lawyerNames: ['JONATAS DO NASCIMENTO COSTA']
};

// Degustação do Agente IA: escritórios fora de Master/Matriz/Trial/Enterprise
// (ex.: plano Básico) têm 3 análises gratuitas, contadas 100% server-side.
export const AI_DECISION_TRIAL_LIMIT = 3;

async function getAiDecisionTrialUsage(officeId) {
  if (!officeId) return 0;
  const { data } = await supabaseAdmin
    .from('offices')
    .select('ai_decision_trial_used')
    .eq('id', officeId)
    .maybeSingle();
  return Math.max(0, Number(data?.ai_decision_trial_used || 0));
}

// Incremento atômico condicional: só incrementa se o contador ainda estiver no
// valor lido (evita corrida entre chamadas simultâneas do mesmo escritório).
// Retorna o saldo real atualizado.
async function consumeAiDecisionTrial(officeId, expectedUsed) {
  const { data } = await supabaseAdmin
    .from('offices')
    .update({ ai_decision_trial_used: expectedUsed + 1 })
    .eq('id', officeId)
    .eq('ai_decision_trial_used', expectedUsed)
    .select('ai_decision_trial_used')
    .maybeSingle();
  if (data && data.ai_decision_trial_used != null) {
    return Number(data.ai_decision_trial_used);
  }
  // Corrida: outro request incrementou entre a leitura e o update — relê o saldo real
  return getAiDecisionTrialUsage(officeId);
}

// Identidade do escritório autenticado para o prompt: a matriz mantém os
// termos exatos originais; demais escritórios usam seu nome real + os
// usuários advogados/admins ativos do próprio office_id.
export async function getOfficeIdentity(office) {
  if (!office?.id || office.id === '00000000-0000-0000-0000-000000000001') {
    return MATRIZ_IDENTITY;
  }
  let lawyerNames = [];
  try {
    const { data: members } = await supabaseAdmin
      .from('users')
      .select('name')
      .eq('office_id', office.id)
      .eq('is_active', true)
      .in('role', ['admin', 'advogado'])
      .order('created_at', { ascending: true })
      .limit(10);
    lawyerNames = (members || [])
      .map((m) => String(m.name || '').trim().toUpperCase())
      .filter(Boolean);
  } catch (_) {}
  return {
    officeLabel: String(office.name || 'ESCRITÓRIO DO USUÁRIO').toUpperCase(),
    lawyerNames: lawyerNames.length ? lawyerNames : [String(office.name || 'ADVOGADO DO ESCRITÓRIO').toUpperCase()]
  };
}

export const MAX_DECISION_TEXT_CHARS = 45000;
const DECISION_TEXT_HALF = 22500;
const OMISSION_MARKER = '\n[... trecho intermediário omitido ...]\n';

// Recorte inteligente: preserva o início (cabeçalho + eventos mais recentes)
// e o final (dispositivo da sentença/acórdão e valores condenatórios),
// omitindo apenas o miolo quando o texto excede o limite do prompt.
export function trimDecisionText(text) {
  const value = String(text || '');
  if (value.length <= MAX_DECISION_TEXT_CHARS) return value;
  return value.slice(0, DECISION_TEXT_HALF) + OMISSION_MARKER + value.slice(-DECISION_TEXT_HALF);
}

export function buildPrompt(decisionText, caseContext = '', identity = MATRIZ_IDENTITY) {
  const officeLabel = identity.officeLabel;
  const primaryLawyer = identity.lawyerNames[0] || 'O ADVOGADO DO ESCRITÓRIO';
  const lawyerList = identity.lawyerNames.join(', ');
  const today = new Date().toISOString().slice(0, 10);
  return `Você é um advogado especialista em processo civil, juizados especiais e direito bancário/consumidor no Brasil.
Analise o texto do ato judicial (despacho, decisão monocrática, sentença, acórdão ou certidão) abaixo e extraia com máxima precisão jurídica todas as informações processuais, valores e diligências.

Data de hoje para referência de cálculo de prazos: ${today}.
${caseContext ? `Contexto do Caso Atual: ${caseContext}` : ''}

Texto do Ato Judicial:
"""
${trimDecisionText(decisionText)}
"""

Retorne ESTRITAMENTE um objeto JSON válido (sem markdown em volta, sem introdução e sem explicações), seguindo EXATAMENTE esta estrutura:
{
  "dados_processo": {
    "numero_processo": "<Número CNJ completo se encontrado, ex: 0000555-25.2026.8.05.0120 ou null>",
    "tribunal": "<TJBA | TJ | TRT | TRF | STJ | STF ou null>",
    "orgao_julgador": "<ex: 1ª Turma Recursal do Sistema dos Juizados | 1ª Vara do Sistema dos Juizados ou null>",
    "classe": "<ex: Procedimento do Juizado Especial Cível | Recurso Inominado | Apelação | Cumprimento de Sentença ou null>",
    "tipo_caso": "<assunto resumido do caso, ex: Cobrança Indevida | Negativação Indevida | Cancelamento de Voo | Telefonia | Rescisão Contratual | Danos Morais ou null>",
    "relator": "<Nome do magistrado(a) relator(a) se houver ou null>",
    "comarca": "<Nome da comarca ou município se identificado, ex: Itamaraju ou null>",
    "vara": "<Nome da vara ou juízo de origem se identificado, ex: Vara do Sistema dos Juizados ou null>",
    "cidade": "<Cidade de origem se identificada, ex: Itamaraju ou null>",
    "autor": "<Nome da parte autora / recorrida / exequente / requerente se identificado>",
    "reu": "<Nome da parte ré / recorrente / executada / requerida se identificado>",
    "autor_dados": {
      "nome": "<Nome completo da parte autora / requerente / exequente>",
      "cpf_cnpj": "<CPF ou CNPJ se constar no texto, senão null>",
      "data_nascimento": "<Data de nascimento no formato AAAA-MM-DD se constar no texto, senão null>",
      "telefone": "<Número de telefone ou WhatsApp se constar no texto, senão null>"
    },
    "reu_dados": {
      "nome": "<Nome completo da parte ré / requerida / executada>",
      "cpf_cnpj": "<CPF ou CNPJ se constar no texto, senão null>",
      "data_nascimento": "<Data de nascimento no formato AAAA-MM-DD se constar no texto, senão null>",
      "telefone": "<Número de telefone se constar no texto, senão null>"
    },
    "advogado_autor": "<Nome do advogado da parte autora/recorrida se identificado>",
    "advogado_reu": "<Nome do advogado da parte ré/recorrente se identificado>",
    "cliente_provavel": "<Nome da parte cliente do escritório (ex: Rogerio Araujo Costa se o advogado for Jonatas do Nascimento Costa)>",
    "polo_representado_sugerido": "<autor | reu>",
    "titulo_sugerido": "<Título do caso, ex: Cumprimento de Sentença — Rogerio Araujo Costa>",
    "area_juridica": "<consumidor | civel | trabalhista | previdenciario | bancario | outro>"
  },
  "data_ato": "<Data em que o ato foi protocolado, proferido ou movimentado no formato AAAA-MM-DD (ex: 2026-11-20), se constar no texto, senão null>",
  "tipo_ato": "<Petição / Manifestação | Despacho | Decisão Interlocutória | Decisão Monocrática | Sentença | Acórdão | Ato Ordinatório | Certidão | Audiência Designada | Intimação>",
  "resumo": "<Resumo claro e objetivo em 1 a 3 frases do que foi decidido ou peticionado/manifestado>",
  "resultado": "<recurso_negado_provimento | recurso_provido | procedencia | procedencia_parcial | improcedencia | acordo_homologado | intimacao_prazo | audiencia_marcada | peticao_juntada | mero_expediente>",
  "fase_sugerida": "<conciliacao | instrucao | sentenca | recurso | execucao | acordo>",
  "audiencia": {
    "identificada": false,
    "tipo": "<Conciliação | Instrução e Julgamento | Una | null>",
    "data": "<AAAA-MM-DD ou null se não houver>",
    "hora": "<HH:MM ou null>",
    "modalidade": "<Presencial | Telepresencial / Virtual | null>"
  },
  "prazo": {
    "identificado": false,
    "tipo": "<tipo de prazo, ex: Recurso Inominado, Apelação, Cumprimento de Sentença, Agravo Interno, Manifestação ou null>",
    "destinatario": "<autor | reu | ambos | null — para QUEM o prazo/intimação corre>",
    "dias": null,
    "tipo_dias": "<úteis | corridos | null>",
    "sugestao_data_limite": "<AAAA-MM-DD estimada se calculável, ou null>"
  },
  "valores": {
    "tem_valores": false,
    "valor_dano_material": null,
    "valor_dano_moral": null,
    "outras_verbas": null,
    "valor_da_causa": null,
    "valor_condenacao": null,
    "valor_condenacao_fonte": "<condenacao | acordo | execucao | planilha_atualizada | null>",
    "justica_gratuita": null,
    "justica_gratuita_parte": null,
    "honorarios_percentual": null,
    "honorarios_base": "<condenacao | causa | fixo | null>",
    "honorarios_valor_estimado": null,
    "observacao_correcao_juros": "<Nota sobre incidência de juros e correção monetária>",
    "detalhes": "<ex: Ressarcimento de R$ 7.154,68 + Danos Morais de R$ 4.000,00 = Total de R$ 11.154,68. Honorários em 20% do valor da condenação>"
  },
  "tarefas_sugeridas": [
    "<diligência 1 a ser realizada>",
    "<diligência 2 a ser realizada>"
  ],
  "tarefas_obsoletas_sugeridas": [
    "<título EXATO de uma tarefa aberta existente (listada no contexto) que este ato tornou obsoleta — opcional, retorne [] se nenhuma>"
  ]
}

Regras Cruciais:
1. REGRA MANDATÓRIA DE CÁLCULO DA CONDENAÇÃO (SOMA TOTAL):
   - Se houver mais de uma verba deferida (ex: ressarcimento/dano material E danos morais), o campo 'valor_condenacao' DEVE SER A SOMA TOTAL de todas as verbas deferidas!
   - Exemplo concreto: Ressarcimento de R$ 7.154,68 + Danos Morais de R$ 4.000,00 (ou R$ 3.000,00) -> 'valor_condenacao' DEVE SER 11154.68 (7154.68 + 4000.00).
   - JAMAIS atribua ao 'valor_condenacao' apenas a parcela do ressarcimento ou dano material se houver dano moral também deferido.
   - Discrimine sempre 'valor_dano_material' e 'valor_dano_moral' nos seus respectivos campos.
2. HONORÁRIOS SUCUMBENCIAIS (NUNCA CONFUNDIR COM HONORÁRIOS CONTRATUAIS):
   - Os campos honorarios_percentual, honorarios_base e honorarios_valor_estimado referem-se EXCLUSIVAMENTE aos honorários de sucumbência fixados pelo juízo. Não descreva nem trate esses valores como honorários contratuais do escritório.
   - Se houver fixação de honorários (ex: "honorários em 20% do valor da condenação"), preencha "honorarios_percentual": 20 e "honorarios_base": "condenacao".
   - Calcule "honorarios_valor_estimado" aplicando o percentual sobre o valor TOTAL da condenação (ex: 20% de 11.154,68 = 2230.94).
   - Adicione na observação que o valor é aproximado antes da incidência de juros moratórios e correção monetária.
   - JUIZADOS ESPECIAIS — ART. 55 DA LEI 9.099/95 (REGRA ABSOLUTA): em 1º grau nos Juizados Especiais (Vara do Sistema dos Juizados / Procedimento do Juizado Especial Cível / JEC) NÃO EXISTE condenação em honorários sucumbenciais (salvo litigância de má-fé EXPRESSAMENTE declarada na decisão). Se o ato for de 1º grau de Juizado (sentença, decisão de extinção, despacho) e NÃO houver fixação expressa de honorários no texto, retorne 'honorarios_percentual': null, 'honorarios_base': null e 'honorarios_valor_estimado': null. Sucumbência no Juizado SÓ EXISTE em 2º grau / Turma Recursal (recurso inominado improvido/não conhecido) — aí sim extraia normalmente.
   - ATENÇÃO — TURMA RECURSAL MANTENDO SENTENÇA DE JUIZADO: quando o texto trouxer sentença de 1º grau de Juizado MANTIDA por acórdão da Turma Recursal (ex: recurso inominado improvido), SOMe as verbas condenatórias líquidas do dispositivo da sentença em 'valor_condenacao' (ex: danos materiais R$ 7.154,68 + danos morais R$ 4.000,00 = 11154.68) E extraia o percentual de sucumbência fixado no acórdão (ex: "Custas e honorários, estes em 20% do valor da condenação" -> 'honorarios_percentual': 20, 'honorarios_base': 'condenacao'). A vedação de sucumbência do Art. 55 aplica-se SOMENTE a decisões de 1º grau — condenação expressa em honorários pela Turma Recursal/2º grau DEVE ser extraída e calculada normalmente.
   - DISTINÇÃO OBRIGATÓRIA — JUIZADO ESPECIAL (PJe/JEC) vs JUSTIÇA COMUM ESTADUAL (PROJUDI), especialmente na Bahia: identifique o sistema pelo órgão julgador, classe e formato do ato. São JUIZADO ESPECIAL (PJe): "Vara do Sistema dos Juizados", "Juizado Especial Cível/Criminal", "Procedimento do Juizado Especial Cível", "Turma Recursal dos Juizados", "Recurso Inominado", "Recurso Exímeme". São JUSTIÇA COMUM (PROJUDI): "Vara Cível", "Vara da Fazenda", "Apelação", "Agravo", gabinete de juiz/desenbargador de Câmara/Turma, movimentações com códigos PROJUDI. Em dúvida, use o órgão julgador como critério decisivo — NUNCA trate decisão de Juizado como se fosse de vara comum para fins de honorários.
   - EXTINÇÃO SEM RESOLUÇÃO DO MÉRITO (art. 485 CPC / art. 51 da Lei 9.099/95 — ex: "extinto o processo, sem resolução do mérito", "inadequação da via processual eleita"): NÃO há êxito neste processo. Retorne 'resultado' mais próximo (ex: improcedencia ou mero_expediente conforme o caso) e NÃO presuma honorários do escritório nem valores devidos neste processo. Se o texto indicar que o crédito/parcelas devem ser requeridos nos autos do processo de origem, mencione isso no 'resumo' e sugira a tarefa prática de avaliar o requerimento no processo de origem (sem inventar número de autos não citado).
   - JUSTIÇA GRATUITA (Art. 98, §3º CPC): se a decisão deferir ou mencionar gratuidade de justiça, preencha 'justica_gratuita': true e 'justica_gratuita_parte': 'autor' | 'reu' | 'ambos'. Se NÃO houver menção, retorne 'justica_gratuita': null.
   - VALOR DA CAUSA vs VALOR DA CONDENAÇÃO (REGRA ABSOLUTA): 'valor_da_causa' recebe APENAS o valor atribuído à causa na petição inicial. 'valor_condenacao' recebe APENAS o valor real de condenação, acordo homologado ou débito atualizado em cumprimento de sentença/planilha — JAMAIS copie o valor da causa para 'valor_condenacao'. Se o texto só menciona o valor da causa (ex: petição inicial), 'valor_condenacao' DEVE SER null. Preencha 'valor_condenacao_fonte' com a origem do valor ('condenacao', 'acordo', 'execucao' ou 'planilha_atualizada').
3. DADOS DE COMARCA, VARA E ÓRGÃO:
   - Se houver no texto "ORIGEM: Vara do Sistema dos Juizados - ITAMARAJU", extraia com precisão: comarca "Itamaraju", vara "Vara do Sistema dos Juizados", cidade "Itamaraju".
   - Extraia o Tribunal (ex: .8.05 = TJBA), Órgão (ex: 1ª Turma Recursal) e Relator(a).
4. FASE PROCESSUAL:
   - Se o recurso foi improvido/negado provimento e confirmada a condenação, a fase sugerida deve ser "execucao" (Cumprimento de Sentença).
   - Se houver audiência de instrução ou despacho determinando provas/depoimentos, a fase sugerida deve ser "instrucao".
5. REGRAS OBRIGATÓRIAS PARA 'tarefas_sugeridas' E 'resumo' (PERSPECTIVA DO ESCRITÓRIO DO ADVOGADO):
   - O sistema é utilizado pelo escritório de advocacia 'NEVES & COSTA ADVOCACIA' (advogado principal Jonatas do Nascimento Costa).
   - As tarefas e o resumo DEVEM ser redigidos ESTRITAMENTE sob a ótica do que o ADVOGADO ou a EQUIPE DO ESCRITÓRIO deve fazer para defender os interesses do seu CLIENTE (seja Autor ou Réu).
   - NUNCA crie tarefas como "Intimar as partes...", "Agendar AIJ...", "Expedir mandado...", "Publicar decisão...". Quem intima, agenda audiência e expede atos é o Juiz/Cartório judicial, NUNCA o advogado!
   - PROIBIÇÃO DE TAREFAS PASSIVAS: NUNCA crie tarefas de mera espera ou acompanhamento passivo como "Aguardar manifestação...", "Aguardar cumprimento voluntário...", "Acompanhar intimação...", "Acompanhar citação...", "Acompanhar apreciação judicial...", "Monitorar andamento...". Crie apenas providências práticas reais (audiências com data, peças/defesas/recursos com prazo, contato/orientação ao cliente ou execução). Se não houver providência prática para o advogado agora, retorne 'tarefas_sugeridas': [].
   
   A) SE O ESCRITÓRIO REPRESENTA O RÉU / EXECUTADO (DEFESA):
      * Só sugira tarefa quando houver AÇÃO PRÁTICA REAL DA DEFESA: intimação dirigida ao nosso cliente/advogados exigindo providência, bloqueio/penhora EFETIVADO e vigente contra a cliente, audiência futura designada, ou decisão desfavorável com prazo recursal do réu.
      * Se a ordem de SISBAJUD / bloqueio / penhora foi NEGATIVA, CANCELADA ou DESBLOQUEADA (inclusive por valor irrisório) e a intimação for dirigida apenas ao exequente, retorne 'tarefas_sugeridas': [] — não há providência prática para a defesa agora.
      * Se houver ordem de SISBAJUD / bloqueio judicial / penhora de ativos EFETIVADA E VIGENTE contra a parte executada:
        - NUNCA diga para comemorar ou recolher o dinheiro! O dinheiro a ser bloqueado é da cliente defendida!
        - Crie tarefas práticas como: "Avaliar cabimento de impugnação ao cumprimento de sentença por impenhorabilidade (salário / poupança até 40 salários mínimos) ou excesso de execução."
        - "Contatar e orientar a cliente executada sobre a ordem de bloqueio judicial (SISBAJUD)."
      * Se a decisão for desfavorável ao réu (condenação):
        - "Avaliar cabimento de recurso inominado/apelação ou orientar a parte ré sobre cumprimento voluntário/acordo."

   B) SE O ESCRITÓRIO REPRESENTA O AUTOR / EXEQUENTE:
      * Se houver condenação definitiva ou fase de cumprimento contra a parte ré:
        - "Protocolar Cumprimento de Sentença / requerer SISBAJUD (valor: R$ [valor total]) caso não haja pagamento."
      * Se não houver ação prática imediata (ex: apenas prazo correndo para a parte contrária):
        - Retorne 'tarefas_sugeridas': [] (não crie tarefa passiva de "Aguardar").

   C) REGRAS COMUNS (AUDIÊNCIAS E PRAZOS DO ESCRITÓRIO):
      * Se houver audiência designada ou pautada (AIJ, Conciliação, Una) com data futura:
        - "Participar da [tipo da audiência] designada para [data e hora] e preparar/orientar o cliente."
      * Se houver prazo aberto para o escritório peticionar:
        - "Apresentar [tipo da peça, ex: Contestação, Contrarrazões, Impugnação, Recurso] até [data limite ou prazo]."

   D) TITULARIDADE DO PRAZO ('prazo.destinatario') — REGRA OBRIGATÓRIA:
      * Identifique SEMPRE para QUEM o prazo/intimação foi aberto: 'autor', 'reu', 'ambos' ou null.
      * Se o prazo corre EXCLUSIVAMENTE para a parte contrária à que o escritório representa (ex: "Intime-se o exequente para manifestar-se sobre o desbloqueio" quando defendemos a executada), preencha 'prazo.destinatario' com o polo contrário ('autor' se representamos o réu, 'reu' se representamos o autor) e NÃO crie tarefa de prazo — esse prazo NÃO será lançado no caso.
      * Prazo para 'ambos' (ambas as partes intimadas a se manifestar) continua sendo prazo do escritório.

   E) CALENDÁRIO FORENSE (ART. 219, 220 E 224 DO CPC):
      * Dias de recesso forense (20 de dezembro a 20 de janeiro, inclusive, em todos os anos) NÃO contam em prazos de dias úteis.
      * Feriados nacionais (fixos e móveis como Carnaval, Sexta-feira Santa e Corpus Christi) e fins de semana NÃO contam em prazos de dias úteis.
      * Em prazo de dias corridos, se o vencimento cair em sábado, domingo, feriado ou recesso, prorroga-se para o primeiro dia útil seguinte.
      * Ao sugerir 'sugestao_data_limite' a partir de 'data_ato' + 'dias' + 'tipo_dias', aplique essas regras (ex.: intimação em dezembro com prazo que atravessa o recesso só retoma a contagem em 21/01).

   F) ANTI-DUPLICIDADE E TAREFAS OBSOLETAS:
      * Se o 'Contexto do Caso Atual' listar tarefas abertas já existentes, NÃO repita nenhuma delas em 'tarefas_sugeridas' (nenhuma variação do mesmo título/sentido).
      * Se este ato tornou alguma tarefa aberta obsoleta (ex: bloqueio SISBAJUD cancelado/desbloqueado torna obsoleta a tarefa "Avaliar impenhorabilidade/excesso de execução"), copie o título EXATO dela em 'tarefas_obsoletas_sugeridas'. A decisão final de concluir/cancelar é SEMPRE do advogado — apenas sinalize.
6. REGRAS CRÍTICAS PARA 'tipo_de_prazo', 'audiencia' E EVENTOS PASSADOS:
   - ATENÇÃO MÁXIMA A HISTÓRICO PROCESSUAL: Em extratos de sistemas judiciais (Projudi, PJe, e-SAJ), os eventos mais recentes aparecem no topo com numeração maior (ex: evento 103, 102... ou evento 227, 226...). Dê prioridade total aos eventos mais recentes do topo!
   - PRAZOS EM HISTÓRICO DE EVENTOS (REGRA ABSOLUTA CONTRA PRAZOS FANTASMAS): a existência de prazo ativo DEVE ser avaliada EXCLUSIVAMENTE a partir do(s) evento(s) mais recente(s) do topo e da última decisão/despacho ainda pendente.
     * Se a intimação/movimentação mais recente dirigida à nossa parte indicar explicitamente 'Sem prazo' (ex: 'Juntada de Alvará', '(P/ Advgs. de ...) Sem prazo', 'Transitado em Julgado', 'Baixa definitiva'), retorne 'prazo.identificado': false — NÃO crie prazo.
     * JAMAIS extraia como prazo ativo um prazo de evento anterior que já possua evento posterior de cumprimento ('Intimação cumprido(a)', 'Juntada de Petição' da nossa parte após a intimação) ou de decurso ('Decorrido prazo').
   - NUNCA identifique audiências que já foram REALIZADAS, REDESIGNADAS NO PASSADO ou CANCELADAS como audiência futura! Se no histórico constar "Audiência de Conciliação Realizada" em datas passadas (2025, início de 2026, etc.), a 'audiencia.identificada' DEVE SER FALSE.
   - Só marque 'audiencia.identificada = true' se houver uma AUDIÊNCIA FUTURA efetivamente agendada/pautada e pendente.
   - 'titulo_sugerido' e 'tipo_caso': JAMAIS dê nome de "Conciliação" ou "Audiência de Conciliação" ao processo por causa de conciliações passadas. Use a fase ou matéria principal (ex: "Cumprimento de Sentença — [Cliente]" ou "Recurso Inominado — [Cliente]" ou o assunto "Dano Moral / Consumidor").
   - Se o ato processual recente marcar ou mencionar Audiência de Instrução e Julgamento (AIJ) futura, preencha 'prazo.tipo' com "Audiência de Instrução e Julgamento".
   - Preencha 'fase_sugerida' como "instrucao" se houver AIJ futura, "execucao" se for cumprimento de sentença/penhora/bloqueio, e "recurso" se estiver na Turma Recursal ou Tribunal.
7. QUALIFICAÇÃO DAS PARTES E IDENTIFICAÇÃO DO POLO REPRESENTADO:
   - Extraia com atenção os dados de qualificação de ambas as partes (autor e réu): nome completo, CPF/CNPJ, data de nascimento (formato AAAA-MM-DD) e telefone/WhatsApp, caso constem no cabeçalho, relatório, petição ou qualificação processual.
   - PRIORIDADE 1 - CONTEXTO FORNECIDO: Se o 'Contexto do Caso Atual' informar qual polo o escritório representa ('reu' ou 'autor') ou o nome do cliente já cadastrado, defina OBRIGATORIAMENTE 'polo_representado_sugerido' com esse mesmo polo e 'cliente_provavel' com o nome desse cliente!
   - PRIORIDADE 2 - ADVOGADOS DO ESCRITÓRIO (${lawyerList} / ${officeLabel}):
     * O escritório usuário deste sistema é '${officeLabel}' e o(s) advogado(s) do escritório é(são) '${lawyerList}'.
     * ATENÇÃO AO HISTÓRICO DE EVENTOS / MOVIMENTAÇÕES: Se o cabeçalho tiver "Advogados Mostrar/Ocultar", examine os eventos do processo!
     * Se constar petição juntada por '${primaryLawyer}' ou advogado de '${officeLabel}' em prol da ré/executada (ex: logo após prazo da ré/executada), defina 'polo_representado_sugerido' como 'reu' e 'cliente_provavel' com o nome da parte ré/executada!
     * Se constar atuação em prol do autor/exequente, defina 'polo_representado_sugerido' como 'autor' e 'cliente_provavel' com o nome da parte autora.
   - PRIORIDADE 3 - TÍTULO DO CASO NO CONTEXTO: Se o título contiver o nome da parte ré (ex: "Cumprimento de Sentença — DALCINEIA SANTOS DA HORA"), essa parte é a cliente defendida! Defina 'polo_representado_sugerido' como 'reu'.
   - Apenas se for impossível identificar por qualquer dos critérios acima, sugira 'autor'.
8. DISTINÇÃO JURÍDICA ESSENCIAL DE 'tipo_ato' (QUEM PRATICA O ATO):
   - MAGISTRADOS (Juiz de Direito, Desembargador, Ministro): São as ÚNICAS autoridades que proferem 'Despacho', 'Decisão Interlocutória', 'Decisão Monocrática', 'Sentença' ou 'Acórdão'.
     * 'Despacho': ato judicial de mero andamento processual, SEM conteúdo decisório (ex: "Diga a parte autora...", "Cumpra-se", "Intime-se", "Aguarde-se").
     * 'Decisão Interlocutória': pronunciamento do juiz COM conteúdo decisório sobre incidente, liminar, tutela, penhora, bloqueio, IDPJ, perícia, etc.
     * 'Sentença': ato do juiz de 1º grau que resolve o mérito ou extingue o processo.
     * 'Acórdão': decisão colegiada de turma recursal ou tribunal.
   - ADVOGADOS / PARTES (${lawyerList}, ${officeLabel}, Autor, Réu, Exequente, Executado):
     * NUNCA classifique uma manifestação, requerimento ou protocolo de petição feito por advogado ou partes como 'Despacho' ou 'Decisão'! Quem despacha é o juiz!
     * Se a movimentação do topo for 'Juntada de Petição', 'Petição', 'Manifestação', 'Requerimento', 'Contestação', 'Protocolo do IDPJ', 'Cumprimento de Sentença' ou qualquer peça protocolada pelo advogado (ex: ${primaryLawyer}), defina 'tipo_ato' obrigatoriamente como 'Petição / Manifestação' (ou 'Juntada de Petição') e 'resultado' como 'peticao_juntada'!
   - CARTÓRIO / SECRETARIA / SERVENTUÁRIO:
     * 'Ato Ordinatório': atos administrativos praticados pela secretaria/cartório (ex: "Remetidos os autos", "Ato ordinatório praticado").
     * 'Certidão': atos que atestam fatos processuais (ex: decurso de prazo, trânsito em julgado).
9. REGRA CRUCIAL PARA 'data_ato':
   - Extraia a data exata em que o ato/movimentação processual do topo foi praticado, protocolado ou publicado.
   - Exemplo concreto de histórico Projudi: '239 Juntada de Petição 20/11/26 ${primaryLawyer}' -> a data do ato é '2026-11-20' (20 de novembro de 2026)!
   - NÃO invente a data de hoje. Use a data que consta na movimentação no formato AAAA-MM-DD. Se ausente, retorne null.
10. Seja estrito: não invente datas ou valores ausentes no texto.`;
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const profile = req.user;
  const office = profile?.office;
  const isMasterOrMatriz = profile?.is_master || office?.id === '00000000-0000-0000-0000-000000000001';
  const hasAccess = isMasterOrMatriz || canAccessFeature(office?.plan, 'ai_extract_decision', office);

  // Degustação (3 grátis) para planos sem acesso ilimitado ao recurso
  let aiTrial = null;
  if (!hasAccess) {
    const officeId = office?.id || profile?.office_id;
    if (!officeId) {
      return res.status(403).json({
        error: 'O Agente de IA para análise de atos judiciais é exclusivo do Plano Enterprise.',
        upgradeRequired: true,
        requiredPlan: 'Enterprise'
      });
    }
    const used = await getAiDecisionTrialUsage(officeId);
    if (used >= AI_DECISION_TRIAL_LIMIT) {
      return res.status(403).json({
        error: 'Você utilizou suas 3 análises gratuitas do Agente IA. Faça upgrade para o Plano Enterprise para uso ilimitado.',
        upgradeRequired: true,
        trialExhausted: true,
        trialLimit: AI_DECISION_TRIAL_LIMIT,
        trialUsed: AI_DECISION_TRIAL_LIMIT
      });
    }
    aiTrial = { officeId, used };
  }

  const { text, caseContext, openTasks } = req.body || {};
  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Texto da decisão ou despacho é obrigatório.' });
  }

  try {
    const identity = await getOfficeIdentity(office);
    const prompt = buildPrompt(text.trim(), caseContext, identity);
    const rawAiResponse = await askGeminiJson(prompt);
    const parsed = extractJson(rawAiResponse);

    if (!parsed) {
      return res.status(502).json({
        error: 'Não foi possível estruturar a resposta da IA.',
        raw: rawAiResponse
      });
    }

    // Normalização e extração de data do ato processual (AAAA-MM-DD)
    if (parsed.data_ato && typeof parsed.data_ato === 'string') {
      const trimmedDate = parsed.data_ato.trim();
      const brMatch = trimmedDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
      if (brMatch) {
        const day = brMatch[1].padStart(2, '0');
        const month = brMatch[2].padStart(2, '0');
        const year = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
        parsed.data_ato = `${year}-${month}-${day}`;
      } else if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
        parsed.data_ato = null;
      }
    }

    // Se a IA não pegou data_ato mas o texto possui cabeçalho de evento com data (ex: "239 Juntada de Petição 20/11/26")
    if (!parsed.data_ato) {
      const eventDateMatch = text.slice(0, 1500).match(/(?:Juntada de Petição|Petição|Despacho|Decisão|Sentença|Audiência|Ato Ordinatório|Certidão)[^\n\r]*?(\d{2}\/\d{2}\/\d{2,4})/i)
        || text.slice(0, 1500).match(/(\d{2}\/\d{2}\/\d{2,4})/);
      if (eventDateMatch) {
        const parts = eventDateMatch[1].split('/');
        const day = parts[0].padStart(2, '0');
        const month = parts[1].padStart(2, '0');
        const year = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
        parsed.data_ato = `${year}-${month}-${day}`;
      }
    }

    // Salvaguarda: NUNCA permitir que petição/manifestação protocolada por advogado seja rotulada como Despacho
    if (parsed.tipo_ato) {
      parsed.tipo_ato = parsed.tipo_ato.trim();
      if (/despacho/i.test(parsed.tipo_ato)) {
        const snippet = text.slice(0, 1500);
        const lawyerPattern = identity.lawyerNames
          .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('|');
        const lawyerRe = lawyerPattern ? new RegExp(lawyerPattern, 'i') : null;
        if (/juntada de peti[cç][aã]o|manifesta[cç][aã]o|protocolo do idpj|peti[cç][aã]o do autor|peti[cç][aã]o do r[eé]u/i.test(snippet) ||
            (lawyerRe && lawyerRe.test(snippet))) {
          parsed.tipo_ato = 'Petição / Manifestação';
          if (parsed.resultado === 'mero_expediente') {
            parsed.resultado = 'peticao_juntada';
          }
        }
      }
    }

    // Pós-processamento determinístico: filtro de tarefas passivas, titularidade do prazo
    // (parte contrária -> para_parte_contraria), anti-duplicidade e normalização de obsoletas
    const sanitizedOpenTasks = Array.isArray(openTasks)
      ? openTasks.filter((t) => t && typeof t === 'object').slice(0, 50).map((t) => ({ id: t.id, title: t.title }))
      : [];
    sanitizeDecisionExtraction(parsed, { caseContext, openTasks: sanitizedOpenTasks, text });

    // Normalização e proteção matemática de valores (Garantia de integridade)
    if (parsed.valores) {
      const mat = Number(parsed.valores.valor_dano_material) || 0;
      const mor = Number(parsed.valores.valor_dano_moral) || 0;
      const out = Number(parsed.valores.outras_verbas) || 0;
      let cond = Number(parsed.valores.valor_condenacao) || 0;

      // Se há dano material e moral identificados, garante que a condenação é a SOMA de ambos
      if (mat > 0 && mor > 0) {
        const somaTotal = Number((mat + mor + out).toFixed(2));
        if (!cond || Math.abs(cond - mat) < 0.01 || Math.abs(cond - mor) < 0.01) {
          cond = somaTotal;
          parsed.valores.valor_condenacao = somaTotal;
        }
      } else if (cond === 0 && (mat > 0 || mor > 0)) {
        cond = Number((mat + mor + out).toFixed(2));
        parsed.valores.valor_condenacao = cond;
      }

      if (cond > 0) {
        parsed.valores.tem_valores = true;
      }

      // Calcula honorários estimados sobre a condenação se houver percentual
      const pct = Number(parsed.valores.honorarios_percentual) || 0;
      if (pct > 0 && cond > 0 && parsed.valores.honorarios_base === 'condenacao') {
        parsed.valores.honorarios_valor_estimado = Number(((cond * pct) / 100).toFixed(2));
      }

      if (!parsed.valores.observacao_correcao_juros) {
        parsed.valores.observacao_correcao_juros = 'Valores aproximados sujeitos a atualização por juros e correção monetária na execução.';
      }
    }

    // Contabiliza a degustação SOMENTE após a análise concluída com sucesso.
    if (aiTrial) {
      const newUsed = await consumeAiDecisionTrial(aiTrial.officeId, aiTrial.used);
      return res.status(200).json({
        success: true,
        analysis: parsed,
        trial: {
          active: true,
          used: newUsed,
          remaining: Math.max(0, AI_DECISION_TRIAL_LIMIT - newUsed),
          limit: AI_DECISION_TRIAL_LIMIT
        }
      });
    }

    return res.status(200).json({ success: true, analysis: parsed, trial: { active: false } });
  } catch (error) {
    safeError('ai_extract_decision_error', error, { route: '/api/cases/ai-extract-decision' });
    return res.status(500).json({ error: 'Erro ao processar despacho com IA. Tente novamente.' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
