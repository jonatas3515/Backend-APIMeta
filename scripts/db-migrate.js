#!/usr/bin/env node
/**
 * Executor seguro de migrations via Supabase Management API.
 * Uso:
 *   node scripts/db-migrate.js --env staging [--to 074] [--file 075_task_resolution_and_audit.sql]
 *   node scripts/db-migrate.js --env production --confirm --file 075_task_resolution_and_audit.sql
 *   node scripts/db-migrate.js --env production --confirm --baseline-to 074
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

function parseArgs(argv) {
  const args = { env: 'staging', confirm: false, to: null, file: null, baselineTo: null, dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) args.env = argv[++i];
    else if (argv[i] === '--to' && argv[i + 1]) args.to = argv[++i];
    else if (argv[i] === '--file' && argv[i + 1]) args.file = argv[++i];
    else if (argv[i] === '--baseline-to' && argv[i + 1]) args.baselineTo = argv[++i];
    else if (argv[i] === '--confirm') args.confirm = true;
    else if (argv[i] === '--dry-run') args.dryRun = true;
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
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : [];
}

async function ensureTrackingTable(projectRef, token) {
  await execSql(
    projectRef,
    token,
    `
    CREATE TABLE IF NOT EXISTS public._agent_migrations (
      filename TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    `
  );
}

async function main() {
  const args = parseArgs(process.argv);
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    console.error('Erro: SUPABASE_ACCESS_TOKEN nao encontrado no ambiente.');
    process.exit(1);
  }

  const projectRef = PROJECTS[args.env];
  if (!projectRef) {
    console.error(`Erro: ambiente invalido "${args.env}". Use staging ou production.`);
    process.exit(1);
  }

  if (args.env === 'production' && !args.confirm) {
    console.error('BLOQUEADO: operacoes em producao exigem --confirm explicito.');
    process.exit(1);
  }

  const migrationsDir = path.join(__dirname, '..', 'supabase', 'migrations');
  let files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.rollback.sql'))
    .sort();

  // Modo baseline: apenas registra migrations ja aplicadas manualmente no passado
  if (args.baselineTo) {
    await ensureTrackingTable(projectRef, token);
    const baselineFiles = files.filter((f) => f.slice(0, 3) <= args.baselineTo);
    for (const file of baselineFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      if (args.dryRun) {
        console.log(`[DRY-RUN] Registraria baseline: ${file}`);
      } else {
        await execSql(
          projectRef,
          token,
          `INSERT INTO public._agent_migrations (filename, checksum) VALUES ('${file.replace(/'/g, "''")}', '${checksum}') ON CONFLICT (filename) DO NOTHING;`
        );
      }
    }
    console.log(`Baseline ate ${args.baselineTo} concluido (${baselineFiles.length} arquivos).`);
    return;
  }

  await ensureTrackingTable(projectRef, token);
  const appliedRows = await execSql(projectRef, token, 'SELECT filename, checksum FROM public._agent_migrations;');
  const appliedMap = new Map(appliedRows.map((r) => [r.filename, r.checksum]));

  // Trava de seguranca: se _agent_migrations estiver vazio mas o banco ja tem tabelas (ex: producao),
  // bloqueia execucao em massa de 001..074 para evitar reexecutar migrations antigas!
  if (!args.file && appliedMap.size === 0) {
    const existingTables = await execSql(
      projectRef,
      token,
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('tasks', 'cases', 'users');`
    );
    if (existingTables.length > 0) {
      console.error(
        'BLOQUEADO POR SEGURANCA: o banco ja possui tabelas existentes, mas _agent_migrations esta vazio.\n' +
        'Nao execute todas as migrations em massa. Use --file <arquivo.sql> para aplicar apenas a migration desejada\n' +
        'ou execute primeiro --baseline-to 074.'
      );
      process.exit(1);
    }
  }

  if (args.file) {
    files = files.filter((f) => f === args.file);
    if (files.length === 0) {
      console.error(`Erro: arquivo ${args.file} nao encontrado.`);
      process.exit(1);
    }
  } else if (args.to) {
    files = files.filter((f) => f.slice(0, 3) <= args.to);
  }

  console.log(`Ambiente: ${args.env} (${projectRef}) | Arquivos candidatos: ${files.length}`);

  for (const file of files) {
    const fullPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(fullPath, 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');

    if (appliedMap.has(file)) {
      if (appliedMap.get(file) !== checksum) {
        console.warn(`[AVISO] ${file} ja aplicada com checksum diferente!`);
      }
      continue;
    }

    if (args.dryRun) {
      console.log(`[DRY-RUN] Aplicaria: ${file}`);
      continue;
    }

    console.log(`-> Aplicando ${file}...`);
    await execSql(projectRef, token, sql);
    await execSql(
      projectRef,
      token,
      `INSERT INTO public._agent_migrations (filename, checksum) VALUES ('${file.replace(/'/g, "''")}', '${checksum}') ON CONFLICT (filename) DO NOTHING;`
    );
    console.log(`   OK: ${file}`);
  }

  // Recarrega o schema cache do PostgREST via Management API para evitar PGRST204 apos DDL
  if (!args.dryRun) {
    try {
      const pgRes = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/postgrest`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (pgRes.ok) {
        const cfg = await pgRes.json();
        await fetch(`https://api.supabase.com/v1/projects/${projectRef}/postgrest`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ db_schema: cfg.db_schema }),
        });
        console.log('PostgREST schema cache recarregado.');
      }
    } catch (_) {}
  }

  console.log('Concluido.');
}

main().catch((err) => {
  console.error('Falha na migration:', err.message);
  process.exit(1);
});
