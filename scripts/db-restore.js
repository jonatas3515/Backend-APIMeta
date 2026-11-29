#!/usr/bin/env node
/**
 * Restaura um snapshot JSON gerado por scripts/db-backup.js.
 * Por seguranca, opera apenas em staging por padrao.
 * Uso:
 *   node scripts/db-restore.js --env staging --dir backups/staging-2026-... [--truncate]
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

const RESTORE_ORDER = ['cases', 'tasks', 'process_movements', 'audit_logs'];

function parseArgs(argv) {
  const args = { env: 'staging', dir: null, confirm: false, truncate: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--dir' && argv[i + 1]) args.dir = argv[++i];
    else if (argv[i] === '--confirm') args.confirm = true;
    else if (argv[i] === '--truncate') args.truncate = true;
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
  if (!args.dir || !fs.existsSync(args.dir)) {
    console.error('Erro: informe um diretorio --dir valido gerado por db-backup.js.');
    process.exit(1);
  }

  const files = fs.readdirSync(args.dir).filter((f) => f.endsWith('.json') && f !== 'manifest.json');
  const availableTables = files.map((f) => f.replace(/\.json$/, ''));
  const ordered = [
    ...RESTORE_ORDER.filter((t) => availableTables.includes(t)),
    ...availableTables.filter((t) => !RESTORE_ORDER.includes(t)),
  ];

  if (args.truncate) {
    const rev = [...ordered].reverse();
    for (const table of rev) {
      await execSql(projectRef, token, `DELETE FROM public."${table}";`);
    }
  }

  for (const table of ordered) {
    const rows = JSON.parse(fs.readFileSync(path.join(args.dir, `${table}.json`), 'utf8'));
    if (!Array.isArray(rows) || rows.length === 0) {
      console.log(`Restore ${args.env}.${table}: 0 registro(s)`);
      continue;
    }

    const cols = Object.keys(rows[0]);
    const colList = cols.map((c) => `"${c}"`).join(', ');
    const updateCols = cols.filter((c) => c !== 'id').map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ');

    // Desabilita triggers de usuario temporariamente se for tasks para restaurar estado fiel do snapshot
    if (table === 'tasks') {
      await execSql(projectRef, token, `ALTER TABLE public.tasks DISABLE TRIGGER USER;`);
    }
    try {
      for (let i = 0; i < rows.length; i += 25) {
        const batch = rows.slice(i, i + 25);
        const valuesSql = batch
          .map((r) => `(${cols.map((c) => sqlLiteral(r[c])).join(', ')})`)
          .join(',\n');
        const sql = `INSERT INTO public."${table}" (${colList}) VALUES\n${valuesSql}\nON CONFLICT (id) DO UPDATE SET ${updateCols};`;
        await execSql(projectRef, token, sql);
      }
    } finally {
      if (table === 'tasks') {
        await execSql(projectRef, token, `ALTER TABLE public.tasks ENABLE TRIGGER USER;`);
      }
    }
    console.log(`Restore ${args.env}.${table}: ${rows.length} registro(s) restaurado(s).`);
  }

  console.log('Restauracao concluida.');
}

main().catch((err) => {
  console.error('Falha na restauracao:', err.message);
  process.exit(1);
});
