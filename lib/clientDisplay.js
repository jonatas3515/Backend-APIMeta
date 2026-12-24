// Exibição de nome de cliente: contatos vindos do WhatsApp frequentemente
// chegam com nomes placeholder (".", emojis, "••") ou o próprio telefone
// como nome. Este helper decide o que mostrar na UI.

export function isPlaceholderName(name) {
  const s = String(name || '').trim();
  if (!s) return true;
  // Menos de 2 caracteres alfanuméricos = placeholder (".", "🦉", "••", "~")
  const alnum = s.replace(/[^\p{L}\p{N}]/gu, '');
  return alnum.length < 2;
}

export function isPhoneLikeName(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  const digits = s.replace(/\D/g, '');
  // Telefone no lugar do nome: muitos dígitos e quase nenhuma letra
  return digits.length >= 8 && !/\p{L}{2,}/u.test(s);
}

/**
 * Retorna o nome a exibir para um cliente/conversa.
 * - Nome real → o próprio nome (ou só o primeiro, com firstNameOnly)
 * - Nome placeholder ou telefone-como-nome → "Sem nome" + telefone formatado
 * @param {{ client_name?: string, client_phone?: string }} client
 * @param {{ formatPhone?: (p: string) => string, firstName?: (n: string) => string }} opts
 */
export function displayClientName(client, opts = {}) {
  const name = String(client?.client_name || '').trim();
  if (name && !isPlaceholderName(name) && !isPhoneLikeName(name)) {
    return opts.firstName ? opts.firstName(name) : name;
  }
  const phone = String(client?.client_phone || '').trim();
  if (phone) {
    const formatted = opts.formatPhone ? opts.formatPhone(phone) : phone;
    return `Sem nome · ${formatted}`;
  }
  return 'Sem nome';
}
