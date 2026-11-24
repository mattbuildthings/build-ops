-- WebAuthn Passkeys (Fingerprint / Face ID / Windows Hello) login support.
-- CRITICAL RULE: Additive-only. Creates two new tables only; alters or drops nothing.
--
-- `user_passkeys` stores ONLY public keys and credential metadata (biometrics
-- never leave the user's device). Users can view and revoke their own devices;
-- inserts and sign_count updates are performed server-side by `/api/passkey`
-- using SUPABASE_SERVICE_ROLE_KEY after cryptographic verification.
--
-- `passkey_challenges` stores single-use 5-minute WebAuthn challenges and is
-- server-only (RLS enabled with no client policies).

CREATE TABLE IF NOT EXISTS public.user_passkeys (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  credential_id   TEXT NOT NULL UNIQUE,
  public_key_spki TEXT NOT NULL,
  alg             INT NOT NULL DEFAULT -7,
  sign_count      BIGINT NOT NULL DEFAULT 0,
  device_name     TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_passkeys_user_idx
  ON public.user_passkeys (user_id, created_at DESC);

ALTER TABLE public.user_passkeys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "siteop_passkeys_own_select" ON public.user_passkeys;
CREATE POLICY "siteop_passkeys_own_select" ON public.user_passkeys
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "siteop_passkeys_own_delete" ON public.user_passkeys;
CREATE POLICY "siteop_passkeys_own_delete" ON public.user_passkeys
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.passkey_challenges (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge  TEXT NOT NULL UNIQUE,
  user_id    UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '5 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS passkey_challenges_expires_idx
  ON public.passkey_challenges (expires_at);

ALTER TABLE public.passkey_challenges ENABLE ROW LEVEL SECURITY;

-- Device-bound 4-digit quick PIN (scrypt-hashed, rate-limited server-side).
CREATE TABLE IF NOT EXISTS public.user_pin_devices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_token_hash TEXT NOT NULL UNIQUE,
  pin_salt          TEXT NOT NULL,
  pin_hash          TEXT NOT NULL,
  device_name       TEXT NOT NULL DEFAULT '',
  failed_attempts   INT NOT NULL DEFAULT 0,
  locked_until      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_pin_devices_user_idx
  ON public.user_pin_devices (user_id, created_at DESC);

ALTER TABLE public.user_pin_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "siteop_pin_devices_own_select" ON public.user_pin_devices;
CREATE POLICY "siteop_pin_devices_own_select" ON public.user_pin_devices
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "siteop_pin_devices_own_delete" ON public.user_pin_devices;
CREATE POLICY "siteop_pin_devices_own_delete" ON public.user_pin_devices
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());
