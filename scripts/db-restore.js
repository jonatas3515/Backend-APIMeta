#!/usr/bin/env node
/**
 * Restaura um snapshot transacional cifrado (snapshot.json.enc) gerado por scripts/db-backup.js.
 * Executa TODA a restauracao (inclusive DISABLE/ENABLE TRIGGER USER) dentro de UMA UNICA
 * transacao BEGIN ... COMMIT, garantindo que triggers nunca fiquem desabilitados em caso de erro.
 *
 * Uso:
 *   node scripts/db-restore.js --env staging --dir backups/staging-2026-... [--tables tasks,cases] [--truncate]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

if (fs.existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}

const PROJECTS = {
  staging: 'cdihmlvsnncftzjdwaoq',
  production: 'uytvsxualogrimpueran',
};

const RESTORE_ORDER = [
  'offices',
  'users',
  'cases',
  'case_processes',
  'process_movements',
  'tasks',
  'audit_logs',
];

function parseArgs(argv) {
  const args = { env: 'staging', dir: null, confirm: false, truncate: false, tables: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--dir' && argv[i + 1]) args.dir = argv[++i];
    else if (argv[i] === '--tables' && argv[i + 1]) args.tables = argv[++i].split(',').map((s) => s.trim());
    else if (argv[i] === '--confirm') args.confirm = true;
    else if (argv[i] === '--truncate') args.truncate = true;
  }
  return args;
}

function decryptPayload(encText) {
  const parsed = JSON.parse(encText);
  const candidates = [
    process.env.BACKUP_ENCRYPTION_KEY,
    process.env.SUPABASE_ACCESS_TOKEN,
  ].filter(Boolean);

  if (candidates.length === 0) {
    throw new Error('Nenhuma chave de decifragem disponivel.');
  }

  let lastErr = null;
  for (const secret of candidates) {
    try {
      const key = crypto.createHash('sha256').update(secret).digest();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(parsed.data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      return JSON.parse(plain);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Falha ao decifrar snapshot.');
}

async function execSql(projectRef, token, query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return text ? JSON.parse(text) : [];
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function main() {
  const args = parseArgs(process.argv);
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const projectRef = PROJECTS[args.env];
  if (!token || !projectRef) {
    console.error('Token ou ambiente invalido.');
    process.exit(1);
  }
  if (args.env === 'production' && !args.confirm) {
    console.error('BLOQUEADO: restauracao em producao exige --confirm explicito.');
    process.exit(1);
  }
  if (!args.dir || !fs.existsSync(path.join(args.dir, 'snapshot.json.enc'))) {
    console.error('Erro: informe um diretorio --dir valido contendo snapshot.json.enc.');
    process.exit(1);
  }

  const snapshotObj = decryptPayload(fs.readFileSync(path.join(args.dir, 'snapshot.json.enc'), 'utf8'));
  const tablesData = snapshotObj.tables || {};
  const availableTables = Object.keys(tablesData).filter((t) => !args.tables || args.tables.includes(t));

  const ordered = [
    ...RESTORE_ORDER.filter((t) => availableTables.includes(t)),
    ...availableTables.filter((t) => !RESTORE_ORDER.includes(t)),
  ];

  // Monta UM UNICO bloco transacional BEGIN ... COMMIT
  const sqlParts = ['BEGIN;'];

  if (args.truncate) {
    for (const table of [...ordered].reverse()) {
      sqlParts.push(`DELETE FROM public."${table}";`);
    }
  }

  for (const table of ordered) {
    const rows = tablesData[table];
    if (!Array.isArray(rows) || rows.length === 0) {
      console.log(`Restore ${args.env}.${table}: 0 registro(s)`);
      continue;
    }

    const cols = Object.keys(rows[0]);
    const colList = cols.map((c) => `"${c}"`).join(', ');
    const updateCols = cols.filter((c) => c !== 'id').map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ');

    if (table === 'tasks') {
      sqlParts.push(`ALTER TABLE public.tasks DISABLE TRIGGER USER;`);
    }

    for (let i = 0; i < rows.length; i += 50) {
      const batch = rows.slice(i, i + 50);
      const valuesSql = batch
        .map((r) => `(${cols.map((c) => sqlLiteral(r[c])).join(', ')})`)
        .join(',\n');
      sqlParts.push(
        `INSERT INTO public."${table}" (${colList}) VALUES\n${valuesSql}\nON CONFLICT (id) DO UPDATE SET ${updateCols};`
      );
    }

    if (table === 'tasks') {
      sqlParts.push(`ALTER TABLE public.tasks ENABLE TRIGGER USER;`);
    }
    console.log(`Preparado restore ${args.env}.${table}: ${rows.length} registro(s).`);
  }

  sqlParts.push('COMMIT;');

  await execSql(projectRef, token, sqlParts.join('\n'));
  console.log('Restauracao transacional atomica concluida com sucesso.');
}

main().catch((err) => {
  console.error('Falha na restauracao (rollback automatico garantido pela transacao):', err.message);
  process.exit(1);
});
