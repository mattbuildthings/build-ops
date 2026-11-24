import { supabase } from './supabase';

export interface UserPasskey {
  id: string;
  device_name: string;
  created_at: string;
  last_used_at: string | null;
}

function bufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function guessDeviceName(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Device';
}

/** True when this browser/device can use built-in biometrics (Fingerprint / Face ID / Windows Hello). */
export async function isPlatformPasskeySupported(): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return false;
    }
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

async function callPasskeyApi(body: Record<string, unknown>, includeAuth = false): Promise<any> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (includeAuth) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Sign-in required');
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch('/api/passkey', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Passkey request failed (${res.status})`);
  }
  return json;
}

export async function listMyPasskeys(): Promise<UserPasskey[]> {
  const { data, error } = await supabase
    .from('user_passkeys')
    .select('id, device_name, created_at, last_used_at')
    .order('created_at', { ascending: false });
  if (error) {
    console.warn('Could not load passkeys:', error);
    return [];
  }
  return (data || []) as UserPasskey[];
}

export async function deleteMyPasskey(id: string): Promise<void> {
  const { error } = await supabase.from('user_passkeys').delete().eq('id', id);
  if (error) throw error;
}

/** Registers this device's Fingerprint / Face ID as a discoverable passkey for the signed-in user. */
export async function registerPasskey(customDeviceName?: string): Promise<void> {
  const opts = await callPasskeyApi({ action: 'register-options' }, true);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
      rp: { id: opts.rpId, name: opts.rpName || 'Build Ops' },
      user: {
        id: base64UrlToUint8Array(opts.user.id) as BufferSource,
        name: opts.user.name,
        displayName: opts.user.displayName
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },   // ES256 (standard on iOS, Android, macOS, Windows)
        { type: 'public-key', alg: -257 }  // RS256 fallback
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'required',
        requireResidentKey: true,
        userVerification: 'required'
      },
      excludeCredentials: (opts.excludeCredentialIds || []).map((id: string) => ({
        type: 'public-key' as const,
        id: base64UrlToUint8Array(id) as BufferSource
      })),
      timeout: 60_000,
      attestation: 'none'
    }
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric registration was cancelled.');
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const spki = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const authData =
    typeof response.getAuthenticatorData === 'function' ? response.getAuthenticatorData() : null;
  const alg =
    typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : -7;

  if (!spki || !authData) {
    throw new Error('This browser does not expose WebAuthn Level 2 public keys.');
  }

  await callPasskeyApi(
    {
      action: 'register-verify',
      challengeId: opts.challengeId,
      credentialId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(authData),
      publicKeySpki: bufferToBase64Url(spki),
      alg,
      deviceName: customDeviceName?.trim() || guessDeviceName()
    },
    true
  );
}

/** Signs in with Fingerprint / Face ID and exchanges the verified token for a real Supabase session. */
export async function signInWithPasskey(): Promise<void> {
  const opts = await callPasskeyApi({ action: 'login-options' }, false);

  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
      rpId: opts.rpId,
      userVerification: 'required',
      timeout: 60_000
    }
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric sign-in was cancelled.');
  }

  const response = credential.response as AuthenticatorAssertionResponse;
  const verified = await callPasskeyApi(
    {
      action: 'login-verify',
      challengeId: opts.challengeId,
      credentialId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature)
    },
    false
  );

  const { error } = await supabase.auth.verifyOtp({
    token_hash: verified.tokenHash,
    type: 'magiclink'
  });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Device-bound 4-digit Quick PIN (fallback for dirty/wet hands on site)
// ---------------------------------------------------------------------------

const PIN_DEVICE_TOKEN_KEY = 'siteop_pin_device_token_v1';

export interface UserPinDevice {
  id: string;
  device_name: string;
  created_at: string;
  last_used_at: string | null;
}

export function getLocalPinDeviceToken(): string | null {
  try {
    return localStorage.getItem(PIN_DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function hasLocalQuickPin(): boolean {
  return Boolean(getLocalPinDeviceToken());
}

export function clearLocalQuickPin(): void {
  try {
    localStorage.removeItem(PIN_DEVICE_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export async function listMyPinDevices(): Promise<UserPinDevice[]> {
  const { data, error } = await supabase
    .from('user_pin_devices')
    .select('id, device_name, created_at, last_used_at')
    .order('created_at', { ascending: false });
  if (error) {
    console.warn('Could not load PIN devices:', error);
    return [];
  }
  return (data || []) as UserPinDevice[];
}

export async function deleteMyPinDevice(id: string): Promise<void> {
  const { error } = await supabase.from('user_pin_devices').delete().eq('id', id);
  if (error) throw error;
}

export async function setQuickPin(pin: string, customDeviceName?: string): Promise<void> {
  const existingToken = getLocalPinDeviceToken();
  const res = await callPasskeyApi(
    {
      action: 'pin-set',
      pin,
      deviceName: customDeviceName?.trim() || guessDeviceName(),
      replaceDeviceToken: existingToken || undefined
    },
    true
  );
  if (!res?.deviceToken) {
    throw new Error('Could not activate 4-digit PIN on this device.');
  }
  try {
    localStorage.setItem(PIN_DEVICE_TOKEN_KEY, res.deviceToken);
  } catch {
    throw new Error('Browser storage is blocked — cannot save PIN on this device.');
  }
}

export async function signInWithQuickPin(pin: string): Promise<void> {
  const deviceToken = getLocalPinDeviceToken();
  if (!deviceToken) {
    throw new Error('No 4-digit PIN configured on this device.');
  }
  const verified = await callPasskeyApi(
    {
      action: 'pin-login',
      deviceToken,
      pin
    },
    false
  );
  const { error } = await supabase.auth.verifyOtp({
    token_hash: verified.tokenHash,
    type: 'magiclink'
  });
  if (error) throw error;
}
