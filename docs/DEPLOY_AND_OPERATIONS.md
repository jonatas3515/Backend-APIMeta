# Runbook de Operações, Staging, Backup e Deploy Coordenado

Este documento define o procedimento padrão e repetível para alterações de código, banco de dados (Supabase) e publicação (Vercel + Git) neste projeto.

---

## 1. Arquitetura de Ambientes (Isolamento)

| Ambiente | Branch Git | Deploy Vercel | Banco Supabase |
| :--- | :--- | :--- | :--- |
| **Produção** | `main` | Production (`jusjnc-api`) | `uytvsxualogrimpueran` (*Site N&C*) |
| **Homologação / Preview** | `staging` (ou PR/branch) | Preview (`jusjnc-api`) | `cdihmlvsnncftzjdwaoq` (*Site N&C - Staging*) |

**Regras de segurança:**
- Variáveis de ambiente de Preview na Vercel apontam **exclusivamente** para o projeto Supabase de Staging.
- Variáveis de Produção (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, etc.) são restritas ao target `production`.
- Nunca commitar arquivos `.env*` (exceto `.env.example`) nem a pasta `backups/`.

---

## 2. Procedimento Padrão de Alteração

1. **Desenvolvimento & Testes Locais**
   - Realizar alterações em branch de trabalho ou `staging`.
   - Rodar testes unitários/integração e build de produção:
     ```bash
     npm test
     npm run build
     ```
2. **Validação de Migration e App em Homologação (Staging)**
   - Aplicar novas migrations primeiro no banco de Staging:
     ```bash
     node scripts/db-migrate.js --env staging
     ```
   - Validar triggers, constraints, idempotência e fluxos na Vercel Preview (push na branch `staging`).
3. **Backup Pré-Produção e Plano de Recuperação**
   - Como o plano Free da Supabase não possui PITR/backups automáticos via API (`pitr_enabled: false`), o snapshot JSON local é obrigatório antes de qualquer alteração em produção:
     ```bash
     node scripts/db-backup.js --env production --tables tasks,process_movements,audit_logs,cases
     ```
   - Os arquivos gerados em `backups/` são ignorados pelo Git (`.gitignore`) e devem permanecer apenas localmente em ambiente seguro.
   - **Plano de Recuperação (Rollback):**
     1. Caso uma migration recém-aplicada cause regressão, reverter imediatamente o deploy na Vercel para o deployment anterior estável.
     2. Restaurar os registros do snapshot JSON usando o script testado em Staging:
        ```bash
        node scripts/db-restore.js --env production --confirm --dir backups/production-<timestamp>
        ```
4. **Implantação Coordenada em Produção**
   - Como a tabela `_agent_migrations` é nova em produção, **nunca** execute `db-migrate.js` sem `--file` em produção (o script possui trava de segurança contra isso).
   - Para aplicar apenas a Migration `075` em produção:
     1. Gerar backup pré-produção (`db-backup.js --env production`).
     2. Conferir em `--dry-run`:
        ```bash
        node scripts/db-migrate.js --env production --confirm --file 075_task_resolution_and_audit.sql --dry-run
        ```
     3. Aplicar somente a `075`:
        ```bash
        node scripts/db-migrate.js --env production --confirm --file 075_task_resolution_and_audit.sql
        ```
     4. Fazer merge `staging` → `main` e `git push origin main` imediatamente em seguida para publicar na Vercel Production.
     5. Verificar o site em produção (health check + verificação das 33 tarefas existentes intactas).

---

## 3. Regra de Aprovação Humana
- Alterações rotineiras em `staging` / testes locais podem ser executadas automaticamente seguindo este fluxo.
- Ações destrutivas ou de impacto irreversível (apagar dados, reescrever histórico Git, aplicar alterações em produção ou substituir dados reais) exigem explicação prévia e confirmação explícita do responsável.
