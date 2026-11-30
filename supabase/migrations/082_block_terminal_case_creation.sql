-- A new case cannot start closed without a review or a closure audit.
CREATE OR REPLACE FUNCTION public.fn_cases_block_terminal_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IN ('encerrado', 'arquivado') THEN
    RAISE EXCEPTION 'Crie o caso ativo antes do encerramento.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_block_terminal_insert ON public.cases;
CREATE TRIGGER trg_cases_block_terminal_insert
  BEFORE INSERT ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_cases_block_terminal_insert();
