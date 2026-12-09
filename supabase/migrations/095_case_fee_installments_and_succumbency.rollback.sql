-- Rollback for 095. Removes only objects introduced by the migration;
-- it does not rewrite legacy [HONORARIOS:] notes.

DROP TRIGGER IF EXISTS trg_cases_guard_fee_management_receipts ON public.cases;
DROP FUNCTION IF EXISTS public.fn_cases_guard_fee_management_receipts();

REVOKE ALL ON FUNCTION public.mark_case_fee_installment_received(
  uuid, uuid, text, timestamptz, text, text, integer
) FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.mark_case_fee_installment_received(
  uuid, uuid, text, timestamptz, text, text, integer
);

REVOKE ALL ON FUNCTION public.mark_case_succumbency_fee_received(
  uuid, uuid, text, timestamptz, text, text
) FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION IF EXISTS public.mark_case_succumbency_fee_received(
  uuid, uuid, text, timestamptz, text, text
);

ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_fee_management_object;
ALTER TABLE public.cases DROP COLUMN IF EXISTS fee_management;
NOTIFY pgrst, 'reload schema';
