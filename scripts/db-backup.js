#!/usr/bin/env node
/**
 * Gera snapshot JSON de backup das tabelas criticas antes de alteracoes no banco.
 * Salva em backups/ (ignorado ou local fora do Git - nunca commitar dados pessoais/producao).
 * Uso: node scripts/db-backup.js --env production --tables tasks,process_movements,audit_logs,cases
 */

const fs = require('fs');
const path = require('path');

if (fs.existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}

const PROJECTS = {
  staging: 'cdihmlvsnncftzjdwaoq',
  production: 'uytvsxualogrimpueran',
};

function parseArgs(argv) {
  const args = { env: 'staging', tables: ['tasks', 'process_movements', 'audit_logs', 'cases'] };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--tables' && argv[i + 1]) args.tables = argv[++i].split(',').map((s) => s.trim());
  }
  return args;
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

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(__dirname, '..', 'backups', `${args.env}-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = { env: args.env, projectRef, createdAt: new Date().toISOString(), tables: {} };

  for (const table of args.tables) {
    if (!/^[a-zA-Z0-9_]+$/.test(table)) throw new Error(`Nome de tabela invalido: ${table}`);
    const rows = await execSql(projectRef, token, `SELECT * FROM public.${table};`);
    fs.writeFileSync(path.join(outDir, `${table}.json`), JSON.stringify(rows, null, 2), 'utf8');
    manifest.tables[table] = rows.length;
    console.log(`Backup ${args.env}.${table}: ${rows.length} registro(s)`);
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Snapshot salvo em: ${outDir}`);
}

main().catch((err) => {
  console.error('Falha no backup:', err.message);
  process.exit(1);
});
