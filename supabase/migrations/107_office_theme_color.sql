-- Migration 107: cor principal por escritório (theme_color).
-- Permite que cada escritório escolha entre 5 cores de destaque para a
-- área logada. Matriz Neves & Costa fica em 'yellow'; demais/novos
-- escritórios usam o padrão 'red'. Aditivo e retrocompatível.

ALTER TABLE public.offices
  ADD COLUMN IF NOT EXISTS theme_color TEXT NOT NULL DEFAULT 'red';

ALTER TABLE public.offices
  DROP CONSTRAINT IF EXISTS offices_theme_color_check;

ALTER TABLE public.offices
  ADD CONSTRAINT offices_theme_color_check
  CHECK (theme_color IN ('red', 'yellow', 'gold', 'blue', 'green'));

COMMENT ON COLUMN public.offices.theme_color IS 'Cor de destaque da área logada do escritório: red, yellow, gold, blue ou green';

UPDATE public.offices
  SET theme_color = 'yellow'
  WHERE id = '00000000-0000-0000-0000-000000000001';
