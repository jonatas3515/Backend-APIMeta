-- Coordinated rollback only: restores previously broad and unsafe browser grants.
BEGIN;
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    '_agent_migrations', 'cupons_desconto', 'mensagens_admin',
    'modelos_documentos', 'pagamentos', 'planos', 'subscriptions'
  ]
  LOOP
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO anon, authenticated', v_table);
  END LOOP;
END;
$$;
DELETE FROM public._agent_migrations WHERE filename = '087_restrict_unprotected_legacy_tables.sql';
NOTIFY pgrst, 'reload schema';
COMMIT;
