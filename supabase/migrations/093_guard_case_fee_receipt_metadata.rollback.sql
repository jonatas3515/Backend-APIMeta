DROP TRIGGER IF EXISTS trg_cases_guard_fee_receipt_metadata ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_guard_fee_receipt_metadata();
NOTIFY pgrst, 'reload schema';
