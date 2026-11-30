-- Archived cases are terminal, matching the unique index installed in 077.
CREATE OR REPLACE FUNCTION public.sync_conversation_has_case()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.conversations c
    SET has_case = EXISTS (
      SELECT 1 FROM public.cases
      WHERE conversation_id = OLD.conversation_id
        AND status NOT IN ('encerrado', 'arquivado')
    )
    WHERE c.id = OLD.conversation_id;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.conversation_id IS DISTINCT FROM NEW.conversation_id THEN
    UPDATE public.conversations c
    SET has_case = EXISTS (
      SELECT 1 FROM public.cases
      WHERE conversation_id = OLD.conversation_id
        AND status NOT IN ('encerrado', 'arquivado')
    )
    WHERE c.id = OLD.conversation_id;
  END IF;

  UPDATE public.conversations c
  SET has_case = EXISTS (
    SELECT 1 FROM public.cases
    WHERE conversation_id = NEW.conversation_id
      AND status NOT IN ('encerrado', 'arquivado')
  )
  WHERE c.id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

UPDATE public.conversations c
SET has_case = EXISTS (
  SELECT 1 FROM public.cases
  WHERE conversation_id = c.id
    AND status NOT IN ('encerrado', 'arquivado')
)
WHERE c.has_case IS DISTINCT FROM EXISTS (
  SELECT 1 FROM public.cases
  WHERE conversation_id = c.id
    AND status NOT IN ('encerrado', 'arquivado')
);
