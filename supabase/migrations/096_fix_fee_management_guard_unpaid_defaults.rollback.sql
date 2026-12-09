-- Restores the stricter receipt guard exactly as defined in migration 095.

CREATE OR REPLACE FUNCTION public.fn_cases_guard_fee_management_receipts()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_key text;
  v_succumbency_receipt_keys text[] := ARRAY[
    'paid', 'paid_amount', 'paid_at', 'received_by', 'receipt_idempotency_key', 'receipt_note'
  ];
BEGIN
  IF OLD.fee_management IS NOT DISTINCT FROM NEW.fee_management THEN
    RETURN NEW;
  END IF;

  IF COALESCE(current_setting('app.case_fee_receipt_id', true), '') = OLD.id::text THEN
    RETURN NEW;
  END IF;

  IF COALESCE(OLD.fee_management->'installment_receipts', 'null'::jsonb)
     IS DISTINCT FROM COALESCE(NEW.fee_management->'installment_receipts', 'null'::jsonb) THEN
    RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar parcelas recebidas.'
      USING ERRCODE = '23514';
  END IF;

  FOREACH v_key IN ARRAY v_succumbency_receipt_keys LOOP
    IF COALESCE(jsonb_extract_path(OLD.fee_management, 'succumbency', v_key), 'null'::jsonb)
       IS DISTINCT FROM COALESCE(jsonb_extract_path(NEW.fee_management, 'succumbency', v_key), 'null'::jsonb) THEN
      RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar sucumbencia recebida.'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;


NOTIFY pgrst, 'reload schema';
