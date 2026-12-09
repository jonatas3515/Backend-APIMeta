DROP TRIGGER IF EXISTS trg_office_whatsapp_channels_updated_at ON public.office_whatsapp_channels;
DROP TRIGGER IF EXISTS trg_office_whatsapp_channels_block_office_change ON public.office_whatsapp_channels;
DROP TABLE IF EXISTS public.office_whatsapp_channels;
DROP FUNCTION IF EXISTS public.current_user_is_office_admin(uuid);
DROP FUNCTION IF EXISTS public.fn_block_office_id_change();
NOTIFY pgrst, 'reload schema';
