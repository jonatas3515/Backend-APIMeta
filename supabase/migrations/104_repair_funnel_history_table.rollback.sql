-- Remove apenas objetos criados pela migration de reparo. Se a tabela já existia
-- antes, este rollback não deve apagá-la nem remover dados.
DROP POLICY IF EXISTS funnel_history_service_role_all ON public.funnel_history;

DO $$
BEGIN
  -- A migration é idempotente e não marca se a tabela preexistia. Por segurança,
  -- o rollback preserva a tabela e os dados em todos os ambientes.
  RAISE NOTICE 'rollback 104: tabela funnel_history preservada para evitar perda de dados';
END $$;
