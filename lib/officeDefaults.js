import { DEFAULT_OFFICE_ID } from './officeContext';

// Template padrão de aniversário — preservado ipsis litteris para a matriz
// Neves & Costa (DEFAULT_OFFICE_ID). Escritórios não-matriz recebem a versão
// parametrizada com {escritorio}, sem telefone/site da matriz.
export const BIRTHDAY_DEFAULT_MATRIZ = `Prezado(a) {nome},

Em nome de toda a equipe Neves & Costa Advocacia e Consultoria, gostaríamos de lhe desejar um *Feliz Aniversário!*
Que este novo ciclo que se inicia seja repleto de realizações, saúde, paz e muitas conquistas, tanto na vida pessoal quanto na profissional. É uma imensa honra contar com sua confiança e tê-lo(a) como parte da nossa trajetória.
Tenha um excelente dia ao lado de seus familiares e amigos.

Atenciosamente,

⚖️ Equipe Neves & Costa
📱 (73) 99934-8552
🌐 www.nevesecosta.com.br`;

export function isMatrizOffice(office) {
  return office?.id === DEFAULT_OFFICE_ID;
}

/**
 * Retorna o template padrão de aniversário adequado ao escritório logado.
 * A matriz mantém o texto institucional atual; demais escritórios usam
 * {escritorio} (substituído pelo office.name na hora do envio/exibição).
 */
export function buildBirthdayDefault(office) {
  if (isMatrizOffice(office)) return BIRTHDAY_DEFAULT_MATRIZ;
  return `Prezado(a) {nome},

Em nome de toda a equipe {escritorio}, gostaríamos de lhe desejar um *Feliz Aniversário!*
Que este novo ciclo que se inicia seja repleto de realizações, saúde, paz e muitas conquistas, tanto na vida pessoal quanto na profissional. É uma imensa honra contar com sua confiança e tê-lo(a) como parte da nossa trajetória.
Tenha um excelente dia ao lado de seus familiares e amigos.

Atenciosamente,

⚖️ Equipe {escritorio}`;
}

export const BIRTHDAY_WEEKLY_DEFAULT = 'Olá {nome}! Seu aniversário está chegando! 🎉 Desejamos uma semana maravilhosa. Equipe {escritorio}.';
