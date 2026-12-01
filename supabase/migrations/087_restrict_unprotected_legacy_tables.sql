-- These legacy admin/billing tables have no RLS. They are used only by server
-- routes with the service role; browser and anonymous grants exposed their data.
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    '_agent_migrations', 'cupons_desconto', 'mensagens_admin',
    'modelos_documentos', 'pagamentos', 'planos', 'subscriptions'
  ]
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated',
      v_table
    );
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END;
$$;
NOTIFY pgrst, 'reload schema';
