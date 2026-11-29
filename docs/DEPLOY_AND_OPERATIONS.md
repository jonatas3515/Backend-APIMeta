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
   - Antes de qualquer migration ou alteração estrutural em produção, gerar snapshot das tabelas afetadas:
     ```bash
     node scripts/db-backup.js --env production --tables tasks,process_movements,audit_logs,cases
     ```
   - **Plano de Recuperação (Rollback):**
     1. Caso uma migration recém-aplicada cause regressão, reverter imediatamente o deploy na Vercel para o deployment anterior estável.
     2. Remover triggers/constraints novos ou restaurar registros a partir do snapshot JSON salvo em `backups/production-<timestamp>/`.
4. **Implantação Coordenada em Produção**
   - Quando houver alteração conjunta de banco + aplicação (como a Migration `075` + remoção de baixas automáticas):
     1. Gerar backup pré-produção (`db-backup.js --env production`).
     2. Aplicar a migration em produção (`node scripts/db-migrate.js --env production --confirm`).
     3. Fazer merge para `main` e `git push origin main` imediatamente em seguida para publicar na Vercel Production.
     4. Verificar o site em produção (health check / smoke test de login, listagem de tarefas e abertura de caso).

---

## 3. Regra de Aprovação Humana
- Alterações rotineiras em `staging` / testes locais podem ser executadas automaticamente seguindo este fluxo.
- Ações destrutivas ou de impacto irreversível (apagar dados, reescrever histórico Git, aplicar alterações em produção ou substituir dados reais) exigem explicação prévia e confirmação explícita do responsável.
