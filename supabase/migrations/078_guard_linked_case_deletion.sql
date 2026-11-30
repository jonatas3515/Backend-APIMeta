-- Keep exceptional physical deletion from destroying case history or orphaning tasks.
CREATE OR REPLACE FUNCTION public.fn_cases_prevent_linked_delete()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_reference record;
  v_has_rows boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM public.tasks WHERE case_id = OLD.id) THEN
    RAISE EXCEPTION 'Caso possui tarefas vinculadas. Encerre o caso sem excluir seu historico.'
      USING ERRCODE = '23503';
  END IF;

  -- Include every FK to cases, not just the process tables known today.
  FOR v_reference IN
    SELECT n.nspname AS schema_name, c.relname AS table_name,
           a.attname AS column_name, array_length(fk.conkey, 1) AS key_length
    FROM pg_catalog.pg_constraint fk
    JOIN pg_catalog.pg_class c ON c.oid = fk.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_catalog.pg_attribute a
      ON a.attrelid = fk.conrelid AND a.attnum = fk.conkey[1]
    WHERE fk.contype = 'f' AND fk.confrelid = TG_RELID
  LOOP
    IF v_reference.key_length <> 1 OR v_reference.column_name IS NULL THEN
      RAISE EXCEPTION 'Exclusao bloqueada: vinculo de caso nao verificavel.'
        USING ERRCODE = '23503';
    END IF;
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = $1)',
      v_reference.schema_name, v_reference.table_name, v_reference.column_name
    ) INTO v_has_rows USING OLD.id;
    IF v_has_rows THEN
      RAISE EXCEPTION 'Caso possui registros vinculados em %.%. Encerre o caso sem excluir seu historico.',
        v_reference.schema_name, v_reference.table_name
        USING ERRCODE = '23503';
    END IF;
  END LOOP;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_before_linked_delete ON public.cases;
CREATE TRIGGER trg_cases_before_linked_delete
  BEFORE DELETE ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_prevent_linked_delete();
