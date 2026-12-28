/**
 * Anexos do canal de suporte Admin Master <-> Escritórios.
 *
 * Armazenamento: bucket PRIVADO `support-files` no Supabase Storage.
 * Upload: URL assinada (cliente faz PUT direto — não passa pela Vercel).
 * Leitura: URLs assinadas curtas embutidas no GET das mensagens.
 *
 * Caminho obrigatório: support/<office_id>/... ou support/_broadcast/...
 * — impede que um escritório referencie anexo de outro escritório.
 */

export const SUPPORT_BUCKET = 'support-files';
export const MAX_ATTACHMENT_SIZE = 15 * 1024 * 1024; // 15 MB
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

const EXT_TO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation'
};

export const ALLOWED_EXTENSIONS = Object.keys(EXT_TO_MIME);
export const ALLOWED_MIME_TYPES = new Set(Object.values(EXT_TO_MIME));

export function isImageAttachment(a) {
  const type = a?.type || EXT_TO_MIME[extOf(a?.name)] || '';
  return type.startsWith('image/');
}

export function extOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

export function sanitizeFileName(name) {
  const base = String(name || 'arquivo').split(/[\\/]/).pop() || 'arquivo';
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return clean || 'arquivo';
}

/**
 * Valida intenção de upload (antes de gerar a URL assinada).
 * @returns {{ok:boolean, error?:string}}
 */
export function validateUploadIntent({ name, type, size }) {
  const ext = extOf(name);
  const mime = String(type || '').toLowerCase();
  if (!ext || !ALLOWED_EXTENSIONS.includes(ext)) {
    return { ok: false, error: `Tipo de arquivo não permitido (.${ext || '?'})` };
  }
  if (mime && mime !== 'application/octet-stream' && !ALLOWED_MIME_TYPES.has(mime)) {
    return { ok: false, error: 'Tipo de arquivo não permitido' };
  }
  if (typeof size === 'number' && size > MAX_ATTACHMENT_SIZE) {
    return { ok: false, error: 'Arquivo excede o limite de 15 MB' };
  }
  return { ok: true };
}

/**
 * Valida os metadados de anexos enviados junto à mensagem.
 * Cada anexo precisa apontar para um path dentro do prefixo do escritório.
 * @returns {{ok:boolean, error?:string, list?:Array}}
 */
export function validateAnexosPayload(anexos, requiredPrefix) {
  if (anexos == null) return { ok: true, list: [] };
  if (!Array.isArray(anexos)) return { ok: false, error: 'Formato de anexos inválido' };
  if (anexos.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return { ok: false, error: `Máximo de ${MAX_ATTACHMENTS_PER_MESSAGE} anexos por mensagem` };
  }
  const list = [];
  for (const a of anexos) {
    if (!a || typeof a !== 'object') return { ok: false, error: 'Anexo inválido' };
    const name = String(a.name || '').slice(0, 200);
    const path = String(a.path || '');
    const type = String(a.type || '').slice(0, 100);
    const size = Number(a.size) || 0;
    if (!name || !path) return { ok: false, error: 'Anexo incompleto' };
    if (requiredPrefix && !path.startsWith(requiredPrefix)) {
      return { ok: false, error: 'Anexo fora do espaço permitido' };
    }
    if (size < 0 || size > MAX_ATTACHMENT_SIZE) {
      return { ok: false, error: 'Tamanho de anexo inválido' };
    }
    list.push({ name, path, type, size });
  }
  return { ok: true, list };
}

/**
 * Gera URLs assinadas de leitura para os anexos de uma lista de mensagens.
 * Retorna novas mensagens com cada anexo enriquecido com `url`.
 */
export async function signMessageAnexos(supabase, mensagens, expiresIn = 3600) {
  const jobs = [];
  (mensagens || []).forEach((m) => {
    (Array.isArray(m?.anexos) ? m.anexos : []).forEach((a) => {
      if (a?.path) {
        jobs.push(
          supabase.storage
            .from(SUPPORT_BUCKET)
            .createSignedUrl(a.path, expiresIn)
            .then(({ data }) => { a.url = data?.signedUrl || null; })
            .catch(() => { a.url = null; })
        );
      }
    });
  });
  if (jobs.length) await Promise.all(jobs);
  return mensagens;
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
