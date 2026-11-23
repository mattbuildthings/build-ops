-- Admin-created single-use copy-link invites with pre-assigned role & sites.
-- CRITICAL RULE: Additive-only. Never alter or drop existing tables, never touch
-- expense_* tables, and never change the `diary_entries` schema.
--
-- Admins generate a shareable link (?invite=<token>) after explicitly picking
-- the invitee's role ('guest' | 'user' | 'admin') and assigned project_ids.
-- When the recipient signs up or signs in with that link, siteop_claim_invite()
-- applies the pre-assigned role and project membership atomically and burns the
-- token so it cannot be reused or forged.

CREATE TABLE IF NOT EXISTS public.user_invites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token       TEXT NOT NULL UNIQUE,
  role        TEXT NOT NULL CHECK (role IN ('guest', 'user', 'admin')),
  project_ids UUID[] NOT NULL DEFAULT '{}',
  note        TEXT,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '7 days'),
  used_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  used_at     TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_invites_active_idx
  ON public.user_invites (created_at DESC)
  WHERE used_at IS NULL AND revoked_at IS NULL;

ALTER TABLE public.user_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "siteop_invites_admin_select" ON public.user_invites;
CREATE POLICY "siteop_invites_admin_select" ON public.user_invites
  FOR SELECT TO authenticated
  USING (siteop_is_manager());

DROP POLICY IF EXISTS "siteop_invites_admin_insert" ON public.user_invites;
CREATE POLICY "siteop_invites_admin_insert" ON public.user_invites
  FOR INSERT TO authenticated
  WITH CHECK (siteop_is_manager());

DROP POLICY IF EXISTS "siteop_invites_admin_update" ON public.user_invites;
CREATE POLICY "siteop_invites_admin_update" ON public.user_invites
  FOR UPDATE TO authenticated
  USING (siteop_is_manager())
  WITH CHECK (siteop_is_manager());

-- ---------------------------------------------------------------------------
-- 1. Create a single-use invite link (admin only; role is mandatory).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.siteop_create_invite(
  p_role TEXT,
  p_project_ids UUID[] DEFAULT '{}',
  p_note TEXT DEFAULT NULL,
  p_expires_days INT DEFAULT 7
)
RETURNS public.user_invites
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_row public.user_invites;
  v_days INT := GREATEST(1, LEAST(COALESCE(p_expires_days, 7), 30));
BEGIN
  IF NOT siteop_is_manager() THEN
    RAISE EXCEPTION 'Only admins can create invite links.';
  END IF;

  IF p_role NOT IN ('guest', 'user', 'admin') THEN
    RAISE EXCEPTION 'Invalid role: %. Must be guest, user, or admin.', p_role;
  END IF;

  INSERT INTO public.user_invites (token, role, project_ids, note, created_by, expires_at)
  VALUES (
    encode(gen_random_bytes(16), 'hex'),
    p_role,
    CASE WHEN p_role = 'admin' THEN '{}'::UUID[] ELSE COALESCE(p_project_ids, '{}'::UUID[]) END,
    NULLIF(btrim(COALESCE(p_note, '')), ''),
    auth.uid(),
    now() + make_interval(days => v_days)
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.siteop_create_invite(TEXT, UUID[], TEXT, INT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Revoke an unused invite link (admin only).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.siteop_revoke_invite(p_invite_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT siteop_is_manager() THEN
    RAISE EXCEPTION 'Only admins can revoke invite links.';
  END IF;

  UPDATE public.user_invites
  SET revoked_at = now()
  WHERE id = p_invite_id AND used_at IS NULL AND revoked_at IS NULL;
END;
$$;

GRANT EXECUTE ON FUNCTION public.siteop_revoke_invite(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Claim an invite token after sign-up / sign-in (single-use, atomic).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.siteop_claim_invite(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_invite public.user_invites;
  v_current_role TEXT;
  v_pid UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Must be signed in to accept an invite.';
  END IF;

  SELECT * INTO v_invite
  FROM public.user_invites
  WHERE token = btrim(COALESCE(p_token, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite link is invalid.';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invite link has been revoked.';
  END IF;

  IF v_invite.used_at IS NOT NULL THEN
    IF v_invite.used_by = v_uid THEN
      RETURN jsonb_build_object('role', v_invite.role, 'already_claimed', true);
    END IF;
    RAISE EXCEPTION 'Invite link has already been used.';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'Invite link has expired.';
  END IF;

  -- Ensure profile row exists, then apply pre-assigned role (never demote an existing admin).
  SELECT role INTO v_current_role FROM public.user_profiles WHERE user_id = v_uid;

  IF NOT FOUND THEN
    INSERT INTO public.user_profiles (user_id, display_name, role, reviewed_at)
    VALUES (v_uid, 'User', v_invite.role, now());
  ELSE
    UPDATE public.user_profiles
    SET
      role = CASE WHEN v_current_role = 'admin' THEN 'admin' ELSE v_invite.role END,
      reviewed_at = now()
    WHERE user_id = v_uid;
  END IF;

  -- Assign the invited sites (for non-admins; admins automatically see every site).
  IF v_invite.role <> 'admin' AND COALESCE(array_length(v_invite.project_ids, 1), 0) > 0 THEN
    -- Remove the auto-attached guest demo project if the admin did not include it.
    DELETE FROM public.project_members
    WHERE user_id = v_uid
      AND project_id IN (SELECT id FROM public.projects WHERE is_guest_default = true)
      AND NOT (project_id = ANY(v_invite.project_ids));

    FOREACH v_pid IN ARRAY v_invite.project_ids LOOP
      INSERT INTO public.project_members (project_id, user_id)
      VALUES (v_pid, v_uid)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;

  UPDATE public.user_invites
  SET used_by = v_uid, used_at = now()
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'role', v_invite.role,
    'project_ids', v_invite.project_ids,
    'already_claimed', false
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.siteop_claim_invite(TEXT) TO authenticated;
