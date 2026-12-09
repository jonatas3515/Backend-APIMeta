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
   - Como o plano Free da Supabase não possui PITR/backups automáticos via API (`pitr_enabled: false`), o snapshot transacional cifrado é obrigatório antes de qualquer alteração em produção:
     ```bash
     node scripts/db-backup.js --env production
     ```
   - O script executa uma única transação `REPEATABLE READ READ ONLY` abrangendo `offices`, `users`, `cases`, `case_processes`, `process_movements`, `tasks` e `audit_logs`, cifrando o conteúdo em `snapshot.json.enc` (AES-256-GCM) dentro de `backups/` (ignorado pelo `.gitignore`).
   - **Plano de Recuperação (Rollback de Deploy, Esquema e Dados):**
     1. Caso o deploy na Vercel falhe ou apresente regressão, reverter imediatamente para o deployment anterior estável na Vercel.
     2. Caso seja necessário reverter o esquema da Migration `075`, executar `supabase/migrations/075_task_resolution_and_audit.rollback.sql` (remove triggers, funções, constraints e colunas da `075` sem apagar tarefas existentes).
     3. Caso seja necessário restaurar registros a partir do snapshot cifrado, executar o restore atômico (toda a restauração, inclusive `DISABLE/ENABLE TRIGGER USER`, ocorre em uma única transação `BEGIN ... COMMIT`):
        ```bash
        node scripts/db-restore.js --env production --confirm --dir backups/production-<timestamp>
        ```
4. **Implantação Coordenada em Produção**
   - Como a tabela `_agent_migrations` é nova em produção, **nunca** execute `db-migrate.js` sem `--file` em produção (o script possui trava de segurança contra isso).
   - Para aplicar apenas uma migration em produção, use sempre `--file` individual após backup. Para a rodada financeira de parcelas/sucumbência, a ordem obrigatória é:
     1. Gerar backup pré-produção (`db-backup.js --env production`).
     2. Conferir cada arquivo em `--dry-run`; depois aplicar nesta sequência:
        ```bash
        node scripts/db-migrate.js --env production --confirm --file 095_case_fee_installments_and_succumbency.sql --dry-run
        node scripts/db-migrate.js --env production --confirm --file 096_fix_fee_management_guard_unpaid_defaults.sql --dry-run
        node scripts/db-migrate.js --env production --confirm --file 097_installment_entry_fully_paid_guard.sql --dry-run
        node scripts/db-migrate.js --env production --confirm --file 095_case_fee_installments_and_succumbency.sql
        node scripts/db-migrate.js --env production --confirm --file 096_fix_fee_management_guard_unpaid_defaults.sql
        node scripts/db-migrate.js --env production --confirm --file 097_installment_entry_fully_paid_guard.sql
        ```
     3. Fazer merge `staging` → `main` e `git push origin main` imediatamente em seguida para publicar na Vercel Production.
     4. Verificar o site em produção (health check + verificação dos casos/tarefas existentes intactos).

   - Para a Etapa 3 do assistente multi-tenant, a publicação em produção ainda exige aprovação humana explícita. Quando aprovada, aplicar somente após backup, nesta ordem:
     ```bash
     node scripts/db-migrate.js --env production --confirm --file 098_office_whatsapp_channels.sql --dry-run
     node scripts/db-migrate.js --env production --confirm --file 099_office_assistant_settings.sql --dry-run
     node scripts/db-migrate.js --env production --confirm --file 100_seed_matrix_assistant_settings.sql --dry-run
     node scripts/db-migrate.js --env production --confirm --file 098_office_whatsapp_channels.sql
     node scripts/db-migrate.js --env production --confirm --file 099_office_assistant_settings.sql
     node scripts/db-migrate.js --env production --confirm --file 100_seed_matrix_assistant_settings.sql
     node scripts/upsert-legacy-whatsapp-channel.js --env production --confirm
     ```
   - `WHATSAPP_CHANNEL_ENCRYPTION_KEY` deve ser configurada como chave dedicada antes de cadastrar canais cifrados; o canal legado da matriz continua usando somente as variáveis de ambiente já existentes até o roteamento ser implementado.

---

## 3. Regra de Aprovação Humana
- Alterações rotineiras em `staging` / testes locais podem ser executadas automaticamente seguindo este fluxo.
- Ações destrutivas ou de impacto irreversível (apagar dados, reescrever histórico Git, aplicar alterações em produção ou substituir dados reais) exigem explicação prévia e confirmação explícita do responsável.
