-- Keep the database enforcement aligned with the server-side master fallback.
CREATE FUNCTION public.user_is_platform_master(p_is_master boolean, p_email text)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(p_is_master, false)
     OR lower(COALESCE(p_email, '')) = 'jonatascosta.adv@gmail.com';
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_master()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((
    SELECT public.user_is_platform_master(is_master, email) FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active IS TRUE LIMIT 1
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.fn_guard_last_active_office_admin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.is_active IS TRUE
     AND (NEW.role <> 'admin' OR NEW.is_active IS NOT TRUE) THEN
    PERFORM 1 FROM public.offices WHERE id = OLD.office_id FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id <> OLD.id AND u.office_id = OLD.office_id
        AND u.role = 'admin' AND u.is_active IS TRUE
        AND public.user_is_platform_master(u.is_master, u.email) IS NOT TRUE
    ) THEN
      RAISE EXCEPTION 'O ultimo administrador ativo deve permanecer no escritorio.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_office_user(
  p_actor_id uuid,
  p_target_id uuid,
  p_action text,
  p_name text,
  p_role text,
  p_expected_role text,
  p_expected_active boolean,
  p_reason text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_target public.users%ROWTYPE;
  v_actor_is_master boolean;
  v_target_is_master boolean;
  v_new_name text;
  v_new_role text;
  v_new_active boolean;
BEGIN
  IF p_actor_id IS NULL OR p_target_id IS NULL OR p_action NOT IN ('edit', 'disable', 'enable')
     OR p_action IS NULL OR p_expected_role IS NULL OR p_expected_active IS NULL THEN
    RAISE EXCEPTION 'Dados invalidos para gestao de usuario.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_actor FROM public.users WHERE id = p_actor_id AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND OR v_actor.role NOT IN ('admin', 'advogado') THEN
    RAISE EXCEPTION 'Sem permissao para gerir usuarios.' USING ERRCODE = '42501';
  END IF;
  v_actor_is_master := public.user_is_platform_master(v_actor.is_master, v_actor.email);
  SELECT * INTO v_target FROM public.users WHERE id = p_target_id FOR UPDATE;
  IF FOUND THEN
    v_target_is_master := public.user_is_platform_master(v_target.is_master, v_target.email);
  ELSE
    v_target_is_master := false;
  END IF;
  IF NOT FOUND OR v_target.id = v_actor.id OR v_target_is_master
     OR v_target.office_id IS NULL
     OR (NOT v_actor_is_master AND v_target.office_id IS DISTINCT FROM v_actor.office_id)
     OR (v_actor.role = 'advogado' AND v_target.role <> 'estagiario')
     OR (NOT v_actor_is_master AND v_target.role = 'admin') THEN
    RAISE EXCEPTION 'Usuario fora da equipe ou sem permissao.' USING ERRCODE = '42501';
  END IF;
  IF v_target.role IS DISTINCT FROM p_expected_role OR v_target.is_active IS DISTINCT FROM p_expected_active THEN
    RAISE EXCEPTION 'Usuario alterado. Recarregue a equipe.' USING ERRCODE = '40001';
  END IF;

  v_new_name := v_target.name;
  v_new_role := v_target.role;
  v_new_active := v_target.is_active;
  IF p_action = 'edit' THEN
    IF p_reason IS NOT NULL OR p_name IS NULL OR NULLIF(btrim(p_name), '') IS NULL
       OR length(btrim(p_name)) > 150 OR p_role NOT IN ('admin', 'advogado', 'estagiario')
       OR p_role IS NULL
       OR (v_actor.role = 'advogado' AND p_role <> 'estagiario')
       OR (NOT v_actor_is_master AND p_role = 'admin')
       OR (v_target.role = 'admin' AND NOT v_actor_is_master) THEN
      RAISE EXCEPTION 'Edicao invalida ou papel nao permitido.' USING ERRCODE = '23514';
    END IF;
    v_new_name := btrim(p_name);
    v_new_role := p_role;
  ELSE
    IF NULLIF(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) > 500
       OR p_name IS NOT NULL OR p_role IS NOT NULL OR v_target.is_active = (p_action = 'enable') THEN
      RAISE EXCEPTION 'Justificativa ou estado da conta invalido.' USING ERRCODE = '23514';
    END IF;
    v_new_active := (p_action = 'enable');
  END IF;

  IF v_target.role = 'admin' AND v_target.is_active IS TRUE
     AND (v_new_role <> 'admin' OR v_new_active IS FALSE)
     AND NOT EXISTS (
       SELECT 1 FROM public.users u WHERE u.office_id = v_target.office_id
         AND u.id <> v_target.id AND u.role = 'admin' AND u.is_active IS TRUE
         AND public.user_is_platform_master(u.is_master, u.email) IS NOT TRUE
     ) THEN
    RAISE EXCEPTION 'O ultimo administrador ativo deve permanecer no escritorio.' USING ERRCODE = '23514';
  END IF;

  UPDATE public.users SET name = v_new_name, role = v_new_role, is_active = v_new_active
  WHERE id = v_target.id;

  INSERT INTO public.audit_logs
    (user_id, entity_type, entity_id, action, old_value, new_value, details)
  VALUES
    (v_actor.id, 'user', v_target.id, p_action || '_office_user',
     jsonb_build_object('name', v_target.name, 'role', v_target.role, 'is_active', v_target.is_active)::text,
     jsonb_build_object('name', v_new_name, 'role', v_new_role, 'is_active', v_new_active)::text,
     jsonb_build_object('office_id', v_target.office_id, 'reason', NULLIF(btrim(p_reason), '')));

  RETURN jsonb_build_object('id', v_target.id, 'role', v_new_role,
                            'name', v_new_name, 'is_active', v_new_active);
END;
$$;

REVOKE ALL ON FUNCTION public.manage_office_user(
  uuid, uuid, text, text, text, text, boolean, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_office_user(
  uuid, uuid, text, text, text, text, boolean, text
) TO service_role;
NOTIFY pgrst, 'reload schema';
