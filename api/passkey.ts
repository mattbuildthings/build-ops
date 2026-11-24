import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { readAccessToken, requireUser } from '../src/lib/serverSupabase.js';
import {
  fromBase64Url,
  generateChallenge,
  hashDeviceToken,
  hashPin,
  parseAuthData,
  verifyAssertionSignature,
  verifyClientData,
  verifyPin,
  verifyRpIdHash
} from '../src/lib/webauthnServer.js';

/**
 * Single serverless endpoint for WebAuthn Passkey (Fingerprint / Face ID)
 * registration and passwordless login.
 *
 * Requires `SUPABASE_SERVICE_ROLE_KEY` (server-only env var on Vercel) to
 * store verified public keys, consume single-use challenges, and mint a
 * real Supabase session via `auth.admin.generateLink`.
 */

function getAdminClient() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function resolveOriginAndRpId(req: VercelRequest): { rpId: string; origin: string } {
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  const rpId = hostHeader.split(':')[0];
  const proto = String(req.headers['x-forwarded-proto'] || (rpId === 'localhost' ? 'http' : 'https'))
    .split(',')[0]
    .trim();
  return { rpId, origin: `${proto}://${hostHeader}` };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const admin = getAdminClient();
  if (!admin) {
    return res.status(503).json({
      error: 'Passkey login is not configured yet (missing SUPABASE_SERVICE_ROLE_KEY on server).',
      code: 'passkey_not_configured'
    });
  }

  const { action } = (req.body || {}) as { action?: string };
  const { rpId, origin } = resolveOriginAndRpId(req);

  try {
    // Opportunistically purge expired challenges.
    void admin.from('passkey_challenges').delete().lt('expires_at', new Date().toISOString());

    if (action === 'register-options') {
      const auth = await requireUser(readAccessToken(req));
      if (!auth) {
        return res.status(401).json({ error: 'Sign-in required' });
      }

      const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(auth.userId);
      if (userErr || !userRes?.user) {
        return res.status(401).json({ error: 'User not found' });
      }

      const { data: existing } = await admin
        .from('user_passkeys')
        .select('credential_id')
        .eq('user_id', auth.userId);

      const challenge = generateChallenge();
      const { data: chRow, error: chErr } = await admin
        .from('passkey_challenges')
        .insert({ challenge, user_id: auth.userId, kind: 'register' })
        .select('id')
        .single();

      if (chErr || !chRow) {
        return res.status(500).json({ error: 'Could not create passkey challenge. Did you run the user_passkeys SQL migration?' });
      }

      const email = userRes.user.email || auth.userId;
      const displayName =
        (userRes.user.user_metadata?.display_name as string | undefined) || email.split('@')[0];

      return res.status(200).json({
        challengeId: chRow.id,
        challenge,
        rpId,
        rpName: 'Build Ops',
        user: {
          id: Buffer.from(auth.userId, 'utf8').toString('base64url'),
          name: email,
          displayName
        },
        excludeCredentialIds: (existing || []).map((r: any) => r.credential_id)
      });
    }

    if (action === 'register-verify') {
      const auth = await requireUser(readAccessToken(req));
      if (!auth) {
        return res.status(401).json({ error: 'Sign-in required' });
      }

      const {
        challengeId,
        credentialId,
        clientDataJSON,
        authenticatorData,
        publicKeySpki,
        alg,
        deviceName
      } = req.body || {};

      if (!challengeId || !credentialId || !clientDataJSON || !authenticatorData || !publicKeySpki) {
        return res.status(400).json({ error: 'Missing passkey registration fields' });
      }

      const { data: chRow, error: chErr } = await admin
        .from('passkey_challenges')
        .select('*')
        .eq('id', challengeId)
        .eq('user_id', auth.userId)
        .eq('kind', 'register')
        .maybeSingle();

      if (chErr || !chRow || new Date(chRow.expires_at).getTime() <= Date.now()) {
        return res.status(400).json({ error: 'Passkey challenge expired. Please try again.' });
      }

      // Consume challenge immediately (single-use).
      await admin.from('passkey_challenges').delete().eq('id', challengeId);

      verifyClientData(clientDataJSON, 'webauthn.create', chRow.challenge, origin);
      const parsedAuth = parseAuthData(fromBase64Url(authenticatorData));
      verifyRpIdHash(parsedAuth.rpIdHash, rpId);
      if (!parsedAuth.userPresent) {
        return res.status(400).json({ error: 'Biometric verification was not completed.' });
      }

      const numericAlg = Number(alg ?? -7);
      if (numericAlg !== -7 && numericAlg !== -257) {
        return res.status(400).json({ error: `Unsupported passkey algorithm (${numericAlg})` });
      }

      // Confirm the submitted SPKI public key is valid DER before storing it.
      crypto.createPublicKey({
        key: fromBase64Url(publicKeySpki),
        format: 'der',
        type: 'spki'
      });

      const { error: insertErr } = await admin.from('user_passkeys').insert({
        user_id: auth.userId,
        credential_id: credentialId,
        public_key_spki: publicKeySpki,
        alg: numericAlg,
        sign_count: parsedAuth.signCount,
        device_name: typeof deviceName === 'string' ? deviceName.slice(0, 80) : ''
      });

      if (insertErr) {
        return res.status(400).json({ error: insertErr.message || 'Could not save passkey' });
      }

      return res.status(200).json({ ok: true });
    }

    if (action === 'login-options') {
      const challenge = generateChallenge();
      const { data: chRow, error: chErr } = await admin
        .from('passkey_challenges')
        .insert({ challenge, kind: 'login' })
        .select('id')
        .single();

      if (chErr || !chRow) {
        return res.status(500).json({ error: 'Could not start passkey sign-in.' });
      }

      return res.status(200).json({
        challengeId: chRow.id,
        challenge,
        rpId
      });
    }

    if (action === 'login-verify') {
      const { challengeId, credentialId, clientDataJSON, authenticatorData, signature } = req.body || {};

      if (!challengeId || !credentialId || !clientDataJSON || !authenticatorData || !signature) {
        return res.status(400).json({ error: 'Missing passkey login fields' });
      }

      const { data: chRow, error: chErr } = await admin
        .from('passkey_challenges')
        .select('*')
        .eq('id', challengeId)
        .eq('kind', 'login')
        .maybeSingle();

      if (chErr || !chRow || new Date(chRow.expires_at).getTime() <= Date.now()) {
        return res.status(400).json({ error: 'Passkey challenge expired. Please try again.' });
      }

      await admin.from('passkey_challenges').delete().eq('id', challengeId);

      const { data: passkey, error: pkErr } = await admin
        .from('user_passkeys')
        .select('*')
        .eq('credential_id', credentialId)
        .maybeSingle();

      if (pkErr || !passkey) {
        return res.status(401).json({ error: 'This passkey is not registered on Build Ops.' });
      }

      const clientDataBuf = verifyClientData(clientDataJSON, 'webauthn.get', chRow.challenge, origin);
      const { signCount } = verifyAssertionSignature({
        publicKeySpkiB64: passkey.public_key_spki,
        alg: passkey.alg,
        authenticatorDataB64: authenticatorData,
        clientDataBuf,
        signatureB64: signature,
        expectedRpId: rpId
      });

      // Update usage metadata.
      await admin
        .from('user_passkeys')
        .update({
          sign_count: Math.max(Number(passkey.sign_count) || 0, signCount),
          last_used_at: new Date().toISOString()
        })
        .eq('id', passkey.id);

      const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(passkey.user_id);
      const email = userRes?.user?.email;
      if (userErr || !email) {
        return res.status(401).json({ error: 'Account associated with this passkey no longer exists.' });
      }

      const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email
      });

      const tokenHash = linkData?.properties?.hashed_token;
      if (linkErr || !tokenHash) {
        return res.status(500).json({ error: linkErr?.message || 'Could not issue sign-in session.' });
      }

      return res.status(200).json({ tokenHash, email });
    }

    if (action === 'pin-set') {
      const auth = await requireUser(readAccessToken(req));
      if (!auth) {
        return res.status(401).json({ error: 'Sign-in required' });
      }

      const { pin, deviceName, replaceDeviceToken } = req.body || {};
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: 'PIN must be exactly 4 digits.' });
      }

      // If this device already had a PIN registered, replace it cleanly.
      if (typeof replaceDeviceToken === 'string' && replaceDeviceToken.length >= 16) {
        await admin
          .from('user_pin_devices')
          .delete()
          .eq('user_id', auth.userId)
          .eq('device_token_hash', hashDeviceToken(replaceDeviceToken));
      }

      const deviceToken = crypto.randomBytes(32).toString('base64url');
      const { salt, hash } = hashPin(pin);

      const { error: insertErr } = await admin.from('user_pin_devices').insert({
        user_id: auth.userId,
        device_token_hash: hashDeviceToken(deviceToken),
        pin_salt: salt,
        pin_hash: hash,
        device_name: typeof deviceName === 'string' ? deviceName.slice(0, 80) : ''
      });

      if (insertErr) {
        return res.status(500).json({ error: insertErr.message || 'Could not save 4-digit PIN.' });
      }

      return res.status(200).json({ deviceToken });
    }

    if (action === 'pin-login') {
      const { deviceToken, pin } = req.body || {};
      if (typeof deviceToken !== 'string' || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ error: 'Invalid PIN request.' });
      }

      const tokenHashKey = hashDeviceToken(deviceToken);
      const { data: row, error: rowErr } = await admin
        .from('user_pin_devices')
        .select('*')
        .eq('device_token_hash', tokenHashKey)
        .maybeSingle();

      if (rowErr || !row) {
        return res.status(401).json({ error: 'PIN is not active on this device. Sign in with password to set it up.' });
      }

      const nowMs = Date.now();
      if (row.locked_until && new Date(row.locked_until).getTime() > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - nowMs) / 60_000));
        return res.status(429).json({
          error: `Too many wrong PIN attempts. Try again in ${minsLeft} min or sign in with password.`
        });
      }

      const ok = verifyPin(pin, row.pin_salt, row.pin_hash);
      if (!ok) {
        const nextFails = (Number(row.failed_attempts) || 0) + 1;
        const maxAttempts = 5;
        const lockUntil =
          nextFails >= maxAttempts ? new Date(nowMs + 15 * 60_000).toISOString() : null;
        await admin
          .from('user_pin_devices')
          .update({
            failed_attempts: lockUntil ? 0 : nextFails,
            locked_until: lockUntil
          })
          .eq('id', row.id);

        if (lockUntil) {
          return res.status(429).json({
            error: 'Too many wrong PIN attempts. Locked for 15 minutes — sign in with password instead.'
          });
        }
        return res.status(401).json({
          error: `Incorrect PIN (${maxAttempts - nextFails} attempts left).`
        });
      }

      await admin
        .from('user_pin_devices')
        .update({
          failed_attempts: 0,
          locked_until: null,
          last_used_at: new Date().toISOString()
        })
        .eq('id', row.id);

      const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
      const email = userRes?.user?.email;
      if (userErr || !email) {
        return res.status(401).json({ error: 'Account no longer exists.' });
      }

      const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email
      });

      const tokenHash = linkData?.properties?.hashed_token;
      if (linkErr || !tokenHash) {
        return res.status(500).json({ error: linkErr?.message || 'Could not issue sign-in session.' });
      }

      return res.status(200).json({ tokenHash, email });
    }

    return res.status(400).json({ error: 'Unknown passkey action' });
  } catch (err: any) {
    console.error('[passkey] error:', err);
    return res.status(400).json({ error: err?.message || 'Passkey verification failed' });
  }
}
