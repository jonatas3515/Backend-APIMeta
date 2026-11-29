#!/usr/bin/env node
/**
 * Gera snapshot JSON transacional (REPEATABLE READ READ ONLY) e cifrado (AES-256-GCM)
 * das tabelas criticas antes de alteracoes no banco.
 * Uso: node scripts/db-backup.js --env production --tables offices,users,cases,case_processes,process_movements,tasks,audit_logs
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

const DEFAULT_TABLES = [
  'offices',
  'users',
  'cases',
  'case_processes',
  'process_movements',
  'tasks',
  'audit_logs',
];

function parseArgs(argv) {
  const args = { env: 'staging', tables: DEFAULT_TABLES };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--tables' && argv[i + 1]) args.tables = argv[++i].split(',').map((s) => s.trim());
  }
  return args;
}

function getBackupKey() {
  const secret = process.env.BACKUP_ENCRYPTION_KEY || process.env.SUPABASE_ACCESS_TOKEN;
  if (!secret) throw new Error('Nenhuma chave de cifragem (BACKUP_ENCRYPTION_KEY ou SUPABASE_ACCESS_TOKEN) disponivel.');
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptPayload(plaintext) {
  const key = getBackupKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  });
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

async function main() {
  const args = parseArgs(process.argv);
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const projectRef = PROJECTS[args.env];
  if (!token || !projectRef) {
    console.error('Token ou ambiente invalido.');
    process.exit(1);
  }

  for (const table of args.tables) {
    if (!/^[a-zA-Z0-9_]+$/.test(table)) throw new Error(`Nome de tabela invalido: ${table}`);
  }

  // Snapshot consistente em uma unica transacao REPEATABLE READ READ ONLY
  const jsonSubqueries = args.tables
    .map((t) => `'${t}', COALESCE((SELECT json_agg(row_to_json(x)) FROM public."${t}" x), '[]'::json)`)
    .join(',\n      ');

  const txSql = `
    BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SELECT json_build_object(
      ${jsonSubqueries}
    ) AS snapshot;
    COMMIT;
  `;

  const result = await execSql(projectRef, token, txSql);
  const snapshotRow = Array.isArray(result) ? result.find((r) => r && r.snapshot) : null;
  if (!snapshotRow || !snapshotRow.snapshot) {
    throw new Error('Falha ao obter snapshot transacional do banco.');
  }

  const snapshot = snapshotRow.snapshot;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(__dirname, '..', 'backups', `${args.env}-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });

  const counts = {};
  for (const table of args.tables) {
    counts[table] = Array.isArray(snapshot[table]) ? snapshot[table].length : 0;
    console.log(`Backup ${args.env}.${table}: ${counts[table]} registro(s)`);
  }

  const payload = JSON.stringify({
    env: args.env,
    projectRef,
    createdAt: new Date().toISOString(),
    transactional: true,
    isolation: 'REPEATABLE READ READ ONLY',
    tables: snapshot,
  });

  const encrypted = encryptPayload(payload);
  fs.writeFileSync(path.join(outDir, 'snapshot.json.enc'), encrypted, { encoding: 'utf8', mode: 0o600 });

  const manifest = {
    env: args.env,
    projectRef,
    createdAt: new Date().toISOString(),
    transactional: true,
    encrypted: true,
    counts,
    sha256: crypto.createHash('sha256').update(encrypted).digest('hex'),
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), { encoding: 'utf8', mode: 0o600 });

  console.log(`Snapshot transacional cifrado salvo em: ${outDir}`);
}

main().catch((err) => {
  console.error('Falha no backup:', err.message);
  process.exit(1);
});
