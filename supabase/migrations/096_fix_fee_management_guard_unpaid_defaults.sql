-- Treat missing/null/false sucumbency receipt state as simply unpaid.
-- This allows ordinary configuration updates while still blocking any real
-- receipt metadata transition outside the audited RPC.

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
  v_old_paid boolean;
  v_new_paid boolean;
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
    IF v_key = 'paid' THEN
      v_old_paid := COALESCE(jsonb_extract_path_text(OLD.fee_management, 'succumbency', 'paid') = 'true', false);
      v_new_paid := COALESCE(jsonb_extract_path_text(NEW.fee_management, 'succumbency', 'paid') = 'true', false);
      IF v_old_paid IS DISTINCT FROM v_new_paid THEN
        RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar sucumbencia recebida.'
          USING ERRCODE = '23514';
      END IF;
    ELSIF COALESCE(jsonb_extract_path_text(OLD.fee_management, 'succumbency', v_key), '<absent>') IS DISTINCT FROM
       COALESCE(jsonb_extract_path_text(NEW.fee_management, 'succumbency', v_key), '<absent>') THEN
      RAISE EXCEPTION 'Use a operacao transacional de recebimento para alterar sucumbencia recebida.'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
