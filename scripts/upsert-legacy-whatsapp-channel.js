#!/usr/bin/env node
/*
 * Upsert operacional do canal WhatsApp legado da matriz Neves & Costa.
 * Uso: node scripts/upsert-legacy-whatsapp-channel.js --env staging
 * Producao exige --confirm. Este script nao le nem grava WHATSAPP_TOKEN.
 */

const fs = require('fs');

if (fs.existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}

const PROJECTS = {
  staging: 'cdihmlvsnncftzjdwaoq',
  production: 'uytvsxualogrimpueran'
};
const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';

function parseArgs(argv) {
  const args = { env: 'staging', confirm: false, dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--confirm') args.confirm = true;
    else if (argv[i] === '--dry-run') args.dryRun = true;
  }
  return args;
}

function sqlText(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function execSql(projectRef, token, query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return text ? JSON.parse(text) : [];
}

function buildLegacyChannelSql({ phoneNumberId, displayPhoneNumber }) {
  return `
INSERT INTO public.office_whatsapp_channels (
  office_id,
  channel_key,
  provider,
  display_name,
  phone_number_id,
  display_phone_number,
  credential_source,
  status,
  metadata
) VALUES (
  '${MATRIX_OFFICE_ID}'::uuid,
  'primary',
  'meta_whatsapp',
  'Matriz Neves & Costa — canal legado',
  ${sqlText(phoneNumberId)},
  ${sqlText(displayPhoneNumber)},
  'legacy_matrix_env',
  'active',
  '{"seeded_by":"upsert-legacy-whatsapp-channel","profile_key":"neves_costa_legacy_v1"}'::jsonb
)
ON CONFLICT (office_id, channel_key) DO UPDATE SET
  provider = EXCLUDED.provider,
  display_name = EXCLUDED.display_name,
  phone_number_id = EXCLUDED.phone_number_id,
  display_phone_number = EXCLUDED.display_phone_number,
  credential_source = EXCLUDED.credential_source,
  status = EXCLUDED.status,
  metadata = public.office_whatsapp_channels.metadata || EXCLUDED.metadata,
  updated_at = now();
`;
}

async function main() {
  const args = parseArgs(process.argv);
  const projectRef = PROJECTS[args.env];
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const phoneNumberId = process.env.LEGACY_MATRIX_WHATSAPP_PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID;
  const rawDisplayPhone = process.env.LEGACY_MATRIX_WHATSAPP_DISPLAY_PHONE_NUMBER || process.env.WHATSAPP_DISPLAY_PHONE_NUMBER || null;
  const displayPhoneNumber = rawDisplayPhone ? rawDisplayPhone.replace(/\D/g, '') : null;

  if (!projectRef) throw new Error('Ambiente inválido. Use staging ou production.');
  if (args.env === 'production' && !args.confirm) throw new Error('Produção exige --confirm explícito.');
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN não configurado.');
  if (!/^[0-9]{5,32}$/.test(String(phoneNumberId || ''))) {
    throw new Error('WHATSAPP_PHONE_NUMBER_ID ausente ou inválido para seed do canal legado.');
  }
  if (displayPhoneNumber && !/^[0-9]{8,20}$/.test(displayPhoneNumber)) {
    throw new Error('WHATSAPP_DISPLAY_PHONE_NUMBER inválido; use apenas dígitos com DDI/DDD.');
  }

  const sql = buildLegacyChannelSql({ phoneNumberId, displayPhoneNumber });
  if (args.dryRun) {
    console.log(`[DRY-RUN] Upsert do canal legado da matriz em ${args.env}; phone_number_id ***${String(phoneNumberId).slice(-4)}`);
    return;
  }

  await execSql(projectRef, token, sql);
  console.log(`Canal legado da matriz upsertado em ${args.env}; phone_number_id ***${String(phoneNumberId).slice(-4)}. Nenhum token foi lido ou gravado.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Falha no seed do canal legado:', err.message);
    process.exit(1);
  });
}

module.exports = { buildLegacyChannelSql };
